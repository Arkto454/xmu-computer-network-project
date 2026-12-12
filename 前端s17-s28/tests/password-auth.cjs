const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { harness, flush, respond, root } = require('../新版确认与关闭兼容-20261129/页面检查辅助.cjs')
const credentials = { username: 'Student_A', password: 'Course123!' }
const registration = { ...credentials, nickname: '小李', confirmPassword: credentials.password }
const registered = { id: 17, username: 'student_a', nickname: '小李' }
const loginResult = (id = 17) => ({ accessToken: 'TEST-ONLY-PASSWORD-TOKEN-' + id, tokenType: 'Bearer',
  expiresAt: new Date(Date.now() + 3600000).toISOString(), student: { id, nickname: '小李', contact: null } })
const formEvent = mode => ({ currentTarget: { dataset: { mode } } })
const checks = []
async function check(name, operation) {
  await operation()
  checks.push(name)
  console.log('PASS', name)
}
function loginPage(h) {
  const navigation = h.load(path.join(root, 'utils/login-navigation')).loginNavigation
  navigation.open({ page: 'publish' })
  h.setStack([{ route: 'pages/index/index' }, { route: 'pages/login/index' }])
  return h.page('login')
}
;(async () => {
  await check('账密登录通过JSON提交，返回现有会话结构，不调用微信登录或保存密码', async () => {
    const storage = new Map(), h = harness(true, storage)
    const work = h.auth.login(credentials)
    await flush()
    assert.equal(h.logins.length, 0)
    assert.equal(h.requests.length, 1)
    const request = h.requests[0]
    assert(request.url.endsWith('/api/student/auth/login'))
    assert.equal(request.method, 'POST')
    assert.deepEqual(JSON.parse(JSON.stringify(request.data)), credentials)
    assert(!request.header.Authorization)
    respond(request, 200, loginResult())
    const identity = await work
    assert.equal(identity.userId, '17')
    assert.equal(identity.mode, 'real')
    assert.equal(storage.size, 0)
    assert(!h.session.snapshot().authenticated)
    h.dispose()
  })
  await check('注册请求和201回执匹配，成功后保持未登录', async () => {
    const h = harness(), work = h.auth.register(registration)
    await flush()
    const request = h.requests[0]
    assert(request.url.endsWith('/api/student/auth/register'))
    assert.deepEqual(JSON.parse(JSON.stringify(request.data)), registration)
    respond(request, 201, registered)
    const result = await work
    assert.equal(result.username, 'student_a')
    assert(!h.session.snapshot().authenticated)
    assert.equal(h.requests.length, 1)
    h.dispose()
  })
  await check('非法账号、昵称、两次密码和UTF8字节限制在发送前检查', async () => {
    const h = harness()
    for (const change of [{ username: 'ab' }, { username: 'bad name' }, { nickname: ' ' },
      { password: 'short', confirmPassword: 'short' }, { confirmPassword: 'Different123!' },
      { password: '密'.repeat(25), confirmPassword: '密'.repeat(25) },
      { password: '\ud800'.repeat(8), confirmPassword: '\ud800'.repeat(8) }]) {
      await assert.rejects(h.auth.register({ ...registration, ...change }), error => error.kind === 'validation')
    }
    assert.equal(h.requests.length, 0)
    const longPassword = '密'.repeat(24)
    const work = h.auth.register({ ...registration, password: longPassword, confirmPassword: longPassword })
    await flush()
    assert.equal(h.requests.length, 1)
    respond(h.requests[0], 201, registered)
    await work
    h.dispose()
  })
  await check('密码首尾空格原样提交，账号和昵称按表单规则去除首尾空格', async () => {
    const h = harness(), password = ' Course123! '
    const work = h.auth.register({ ...registration, username: ' Student_A ', nickname: ' 小李 ', password, confirmPassword: password })
    await flush()
    assert.equal(h.requests[0].data.password, password)
    assert.equal(h.requests[0].data.username, 'Student_A')
    assert.equal(h.requests[0].data.nickname, '小李')
    respond(h.requests[0], 201, registered)
    await work
    h.dispose()
  })
  await check('错误密码和重复账号显示明确提示，不建立登录会话', async () => {
    const h = harness()
    let work = h.auth.login(credentials)
    const loginFailure = assert.rejects(work, error => error.message.includes('账号或密码错误'))
    await flush()
    respond(h.requests.at(-1), 401, null, 'LOGIN_FAILED')
    await loginFailure
    work = h.auth.register(registration)
    const duplicate = assert.rejects(work, error => error.message.includes('账号已存在'))
    await flush()
    respond(h.requests.at(-1), 409, null, 'USERNAME_TAKEN')
    await duplicate
    assert(!h.session.snapshot().authenticated)
    h.dispose()
  })
  await check('错误成功状态、注册回执和过期登录凭据不会被接受', async () => {
    for (const [status, data] of [[200, registered], [201, { ...registered, username: 'other' }], [201, { ...registered, id: 0 }]]) {
      const h = harness(), work = h.auth.register(registration)
      const failure = assert.rejects(work, error => error.outcome === 'unknown')
      await flush()
      respond(h.requests[0], status, data)
      await failure
      h.dispose()
    }
    const h = harness(), work = h.auth.login(credentials), failure = assert.rejects(work)
    await flush()
    respond(h.requests[0], 200, { ...loginResult(), expiresAt: '2000-01-01T00:00:00Z' })
    await failure
    assert(!h.session.snapshot().authenticated)
    h.dispose()
  })
  await check('注册后切回登录表单并清密码，不自动登录或返回原页面', async () => {
    const h = harness(), page = loginPage(h)
    page.switchForm(formEvent('register'))
    page.setData(registration)
    const work = page.register()
    await flush()
    respond(h.requests[0], 201, registered)
    await work
    assert.equal(page.data.formMode, 'login')
    assert.equal(page.data.username, 'student_a')
    assert.equal(page.data.password, '')
    assert.equal(page.data.confirmPassword, '')
    assert(page.data.message.includes('注册成功'))
    assert(!h.session.snapshot().authenticated)
    assert.equal(h.requests.length, 1)
    assert(!h.effects.some(effect => effect.kind === 'redirectTo'))
    h.dispose()
  })
  await check('登录连点只发一次，成功返回原发布页且不自动发布任务', async () => {
    const h = harness(), page = loginPage(h)
    page.setData(credentials)
    const work = page.login()
    page.login()
    await flush()
    assert.equal(h.requests.length, 1)
    respond(h.requests[0], 200, loginResult())
    await work
    assert.equal(h.session.snapshot().userId, '17')
    assert.equal(page.data.password, '')
    assert(h.effects.some(effect => effect.kind === 'redirectTo' && effect.url === '/pages/publish/index'))
    assert.equal(h.requests.length, 1)
    h.dispose()
  })
  await check('登录失败保留账号供修改，不触发导航', async () => {
    const h = harness(), page = loginPage(h)
    page.setData(credentials)
    const work = page.login()
    await flush()
    respond(h.requests[0], 401, null, 'LOGIN_FAILED')
    await work
    assert.equal(page.data.username, credentials.username)
    assert(page.data.message.includes('账号或密码错误'))
    assert(!page.data.busy)
    assert(!h.session.snapshot().authenticated)
    assert(!h.effects.some(effect => effect.kind === 'redirectTo'))
    h.dispose()
  })
  await check('注册超时提示去登录确认，仅在用户点击时切换且不会自动重发', async () => {
    const h = harness(), page = loginPage(h)
    page.switchForm(formEvent('register'))
    page.setData(registration)
    const work = page.register()
    await flush()
    h.requests[0].fail({ errMsg: 'request:fail timeout' })
    await work
    assert(page.data.registrationUnknown)
    assert(page.data.message.includes('注册结果待确认'))
    assert.equal(h.requests.length, 1)
    page.switchForm(formEvent('login'))
    assert.equal(page.data.formMode, 'login')
    assert.equal(page.data.username, credentials.username)
    assert.equal(page.data.password, '')
    assert.equal(h.requests.length, 1)
    h.dispose()
  })
  await check('离页或切换账号后丢弃迟到登录回执，离页清除密码', async () => {
    for (const action of ['hide', 'switch']) {
      const h = harness(), page = loginPage(h)
      page.setData(credentials)
      const work = page.login()
      await flush()
      if (action === 'hide') page.onHide()
      else h.identity(99)
      respond(h.requests[0], 200, loginResult())
      await work
      assert.equal(page.data.password, '')
      assert.equal(h.session.snapshot().authenticated, action === 'switch')
      if (action === 'switch') assert.equal(h.session.snapshot().userId, '99')
      assert(!h.effects.some(effect => effect.kind === 'redirectTo'))
      h.dispose()
    }
  })
  await check('注册连点只发一次，隐藏后收到回执不改变页面模式或身份', async () => {
    const h = harness(), page = loginPage(h)
    page.switchForm(formEvent('register'))
    page.setData(registration)
    const work = page.register()
    page.register()
    await flush()
    assert.equal(h.requests.length, 1)
    page.onHide()
    respond(h.requests[0], 201, registered)
    await work
    assert.equal(page.data.formMode, 'register')
    assert.equal(page.data.password, '')
    assert(!h.session.snapshot().authenticated)
    h.dispose()
  })
  await check('个人中心读取并绑定注册昵称，退出后清除旧昵称', async () => {
    const h = harness()
    h.identity(17)
    const page = h.page('profile')
    await flush()
    respond(h.requests[0], 200, { id: 17, nickname: '注册昵称', contact: null })
    await flush()
    assert.equal(page.data.displayName, '注册昵称')
    const template = fs.readFileSync(path.join(root, 'pages/profile/index.wxml'), 'utf8')
    assert(template.includes('{{displayName'))
    h.session.logout()
    await flush()
    assert.equal(page.data.displayName, '')
    h.dispose()
  })
  await check('已有模拟账号登录保持可用', async () => {
    const h = harness(false)
    const identity = await h.auth.login('mock-a', 'normal')
    assert.equal(identity.userId, 'mock-a')
    assert.equal(h.requests.length, 0)
    h.dispose()
  })
  console.log(JSON.stringify({ passed: checks.length, controlled: true }))
})().catch(error => { console.error(error); process.exitCode = 1 })
