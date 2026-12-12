# 学生注册与账号密码登录

更新日期 2026-12-12，后端版本 0.11.0-SNAPSHOT。学生自行注册，登录通过账号密码完成。前端通过普通 JSON 提交表单，密码入库复用 BCrypt。接口复用现有学生 Bearer 凭据与任务归属检查。

## 当前接口

| 接口 | 请求字段 | 成功结果 |
| --- | --- | --- |
| POST /api/student/auth/register | username、nickname、password、confirmPassword | HTTP 201，data 包含 id、username、nickname |
| POST /api/student/auth/login | username、password | HTTP 200，data 包含 accessToken、tokenType、expiresAt、student |
| GET /api/student/me | Authorization 请求头 | HTTP 200，data 包含 id、nickname、contact |

注册与登录无需携带凭据。注册成功后由前端引导登录。任务接口继续使用 `Authorization: Bearer <accessToken>`。

注册请求示例使用演示数据。

```json
{"username":"student_a","nickname":"小李","password":"Course123!","confirmPassword":"Course123!"}
```

登录请求示例使用演示数据。

```json
{"username":"student_a","password":"Course123!"}
```

规则如下。

- 账号为 3—32 位英文字母、数字或下划线。入库统一小写，大小写变体视为同一账号。登录时去掉账号首尾空白。
- 昵称为 1—64 字符，保存时去掉首尾空白。
- 注册密码为 8—64 字符，UTF-8 长度最多 72 字节，两次输入必须一致。密码首尾空格保留。
- 用户名唯一约束处理并发重复注册。重复账号返回 409 / USERNAME_TAKEN，密码不一致返回 400 / PASSWORD_MISMATCH，其他输入问题返回 400 / INVALID_REQUEST。
- 登录账号不存在、密码错误、账号已禁用，统一返回 401 / LOGIN_FAILED。缺少有效学生凭据访问受保护接口返回 401 / UNAUTHORIZED。
- 登录成功后的响应沿用原格式，学生资料包含 id、nickname、contact，密码及哈希仅保留在服务端。
- 凭据沿用默认一小时有效期，同账号重登替换旧凭据，服务重启后重新登录。学生与管理员使用各自的凭据存储。

## 数据兼容和启动

student_user 增加可空 username、password_hash，username 有唯一约束，原 app_id、wechat_openid 调整为可空。账密注册时微信身份留空，学生编号由数据库生成。

StudentSchemaInitializer 在 SQL 初始化完成后、学生身份服务初始化前检查列和唯一索引，按需升级旧表。升级保留已有学生编号、微信身份、资料及任务关联，重复启动可再次执行检查。部署数据库账号需要对该表执行 ALTER 和创建索引的权限。

旧微信账号继续通过原接口使用原学生编号。新注册账号获得新的学生编号，与已有微信账号分别保存，当前版本尚未提供两种身份之间的绑定入口。

账号密码注册登录可独立运行，不依赖 AppID、AppSecret 或微信临时 code。原 POST /api/student/auth/wechat 保留为兼容入口。

在 IDEA 中重新启动 CampusErrandApplication，工作目录设为 backend。使用构建包时运行 target/campus-errand-backend-0.11.0-SNAPSHOT.jar。

## 前端接入

前端已在原登录页接入注册、账号密码登录表单，成功后沿用现有会话和 /api/student/me 查询，并将个人中心昵称绑定到返回资料。接口示例见 requests.http。

## 验证范围

新增 StudentPasswordAuthIntegrationTest 与 StudentSchemaInitializerTest，覆盖注册、哈希存储、无微信登录、重复与并发注册、输入错误、密码字节上限、禁用、重复登录、身份隔离、发布与越权取消，以及旧表重复升级。2026-12-12 全量 Maven verify 成功，189 项中 179 项通过，10 项 Redis 专项因未提供独立环境而跳过，新增上述两类共 10 项测试。随后重编译最终启动包成功。

独立 MySQL 随机库与 18082 端口验证通过，覆盖旧表升级、原学生记录保留、BCrypt 哈希存储、注册和登录、身份查询、重复注册 409、错误密码 401，以及第二次启动和重启后账号登录。临时进程与数据库已清理。结果位于 target/password-auth-mysql-results.json。前端账密表单已接入，并通过页面控制逻辑与真实 HTTP 后端的独立 MySQL 联调。开发者工具实际渲染及手机验收待完成。

---

# 历史记录 2026-11-13 学生微信登录

下面保留原微信登录实施及当时版本的验证记录，当前账号密码接口按上文执行。

# 学生微信登录 后端与隔离测试

实现日期：2026-11-13。当前完成后端代码和隔离测试；尚无真实小程序配置，不能把模拟结果记为真实微信登录成功。

## 1 功能与流程

小程序取得 wx.login() 返回的临时 code → POST 给本后端 → 后端向微信换取身份 → 查找或创建学生 → 签发本系统凭据 → 携带凭据查询当前学生。

两个接口：

| 接口 | 作用 |
| --- | --- |
| POST /api/student/auth/wechat | 接收微信临时 code，返回学生公开资料和登录凭据 |
| GET /api/student/me | 按学生凭据查询当前学生公开资料 |

登录请求：

```json
{"code":"小程序通过wx.login取得的真实临时code"}
```

成功响应的 data 包含 accessToken、tokenType、expiresAt、student；student 仅包含 id、nickname、contact。首次登录默认昵称为微信用户，联系方式为空。昵称不由微信登录自动取得，本轮尚未实现资料编辑。

查询请求携带 Authorization: Bearer <accessToken>。学生凭据默认 1 小时有效；同一学生重登替换旧凭据，后端重启后失效。管理员与学生各使用独立凭据存储，即使内部编号相同，也不能互相访问。

## 2 文件和数据

| 文件或类 | 职责 |
| --- | --- |
| StudentController / StudentContracts | 接口入口与输入输出 |
| StudentAuthService | 登录、首次创建和当前身份查询 |
| WeChatGateway / HttpWeChatGateway | 微信服务调用边界，便于隔离测试 |
| WeChatConfig / WeChatProperties | 服务端配置与连接、读取超时 |
| StudentMapper / StudentAccount | 学生持久化 |
| StudentTokenStore | 学生独立登录状态 |
| common/InMemoryTokenStore | 管理员与学生复用算法，但使用不同实例 |
| schema-mysql.sql | MySQL 学生表及区分大小写的身份唯一约束 |
| src/test/resources/schema-test.sql | H2 对应结构，仅用于隔离测试 |

student_user 字段：id、app_id、wechat_openid、nickname、contact、enabled、created_at、updated_at。app_id 与 wechat_openid 共同唯一，比较区分大小写。同一微信身份并发首次登录通过唯一约束收敛为同一学生。

app_id 和 openid 来自后端配置与微信响应，不信任客户端提交的身份。AppSecret 仅留在服务端配置，微信 session_key 不保存、不作为本系统 Token，也不返回给客户端。

## 3 尚未配置时的行为

未设置 AppID、AppSecret 时，健康检查和管理员功能仍可运行。

对学生登录接口提交非空 code，返回 HTTP 503、code 为 WECHAT_NOT_CONFIGURED。这个结果表示缺少外部配置，不表示程序已经调用微信，更不表示输入的 code 已经验证。

| 情况 | HTTP / code |
| --- | --- |
| code 缺失、空白、格式不符或超长 | 400 / INVALID_REQUEST |
| 未配置微信 | 503 / WECHAT_NOT_CONFIGURED |
| 微信明确报告临时 code 无效或已使用 | 401 / WECHAT_LOGIN_FAILED |
| 微信忙、响应异常或连接失败 | 503 / WECHAT_UNAVAILABLE |
| 学生账号已禁用，尝试登录 | 403 / ACCOUNT_DISABLED |
| 无有效学生凭据，或账号当前不可用 | 401 / UNAUTHORIZED |

本轮只确定禁用学生不能登录和查询受保护接口；已有任务如何处理，仍按需求文档保留待定。

## 4 后续接入真实小程序

拿到配置后，在已被 Git 忽略的 application-local.properties 中填写：

```properties
app.wechat.app-id=填写实际小程序AppID
app.wechat.app-secret=填写实际小程序AppSecret
```

也可以配置 WECHAT_APP_ID、WECHAT_APP_SECRET 环境变量。配置与临时 code 需属于同一小程序，真实登录待取得配置后单独验证。

流程参考入口：[微信登录说明](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/login.html)、[code2Session](https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/user-login/code2Session.html)。当前工具未能读取官方网页，真实联调时需再次核对平台要求和响应。

## 5 隔离测试

- StudentAuthIntegrationTest：替换微信网关，真实执行 Controller、Service、MyBatis、H2 和凭据校验。
- HttpWeChatGatewayTest：拦截 HTTP 请求并模拟微信响应，检查请求与错误处理，不连接微信。
- 管理员原有 10 个测试保留，用于回归。
- 共 29 个测试通过，其中学生业务 9 个、微信 HTTP 适配 10 个、管理员 10 个。
- 包含同身份四请求并发首次登录、应用及大小写隔离、重复登录、禁用与跨身份凭据拒绝。

可以在 IDEA 中打开测试类，使用项目 JDK25 运行。隔离测试无须 AppID、AppSecret 或真实微信临时 code。

H2 验证不替代真实 MySQL 校验，也不替代小程序到微信服务的端到端测试。当前没有开放任意指定学生身份的开发登录接口，也未向业务数据库插入模拟学生账号。

真实 MySQL 验证已完成：新版本在独立临时端口成功启动，健康接口通过；未配置微信返回 503 / WECHAT_NOT_CONFIGURED；匿名学生查询返回 401。student_user 表已创建，校对规则为 utf8mb4_bin，学生记录为 0。临时验证进程已停止，原有 8080 服务未替换。记录位于 target/student-smoke-results.txt。

## 6 启动

构建后的新 JAR 是 0.2.0-SNAPSHOT。保持终端原有环境，明确使用现有 JDK：

```powershell
Set-Location 'D:\计网项目和实验\backend'
& 'C:\Program Files\Java\jdk-25.0.3\bin\java.exe' -jar '.\target\campus-errand-backend-0.2.0-SNAPSHOT.jar'
```

已运行的旧 JAR 不会自动加载新接口，启动新版本前应处理端口占用。本轮验证使用独立端口，不替换原 8080 服务。
