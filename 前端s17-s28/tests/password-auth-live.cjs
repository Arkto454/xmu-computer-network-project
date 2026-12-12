const assert = require('node:assert/strict')
const path = require('node:path')
const { harness, flush, root } = require('../新版确认与关闭兼容-20261129/页面检查辅助.cjs')
const baseUrl = process.argv[3]
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(baseUrl || '')) {
  throw new Error('请传入独立本机测试后端地址，并使用独立测试数据库。')
}
const h = harness()
let handled = 0
const password = 'Course123!'
const prefix = 'qa_' + Date.now().toString(36)
const checks = []
async function settle(work) {
  let done = false, result, failure
  Promise.resolve(work).then(value => { result = value; done = true }, error => { failure = error; done = true })
  for (let attempt = 0; attempt < 300; attempt++) {
    await flush()
    if (handled < h.requests.length) {
      const request = h.requests[handled++]
      const original = new URL(request.url)
      const url = new URL(original.pathname + original.search, baseUrl)
      const headers = { ...request.header }
      const settings = { method: request.method || 'GET', headers, signal: AbortSignal.timeout(5000) }
      if (settings.method === 'GET') {
        for (const [key, value] of Object.entries(request.data || {})) url.searchParams.set(key, value)
      } else settings.body = request.data == null ? undefined : JSON.stringify(request.data)
      const response = await fetch(url, settings)
      request.success({ statusCode: response.status, data: await response.json() })
      continue
    }
    if (done) { if (failure) throw failure; return result }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('前端测试等待响应超时')
}
function changeForm(page, mode) { page.switchForm({ currentTarget: { dataset: { mode } } }) }
async function registerAndLogin(username, nickname) {
  const navigation = h.load(path.join(root, 'utils/login-navigation')).loginNavigation
  navigation.open({ page: 'publish' })
  h.setStack([{ route: 'pages/index/index' }, { route: 'pages/login/index' }])
  const page = h.page('login')
  changeForm(page, 'register')
  page.setData({ username, nickname, password, confirmPassword: password })
  await settle(page.register())
  assert(page.data.message.includes('注册成功'))
  assert.equal(page.data.formMode, 'login')
  assert.equal(page.data.password, '')
  assert(!h.session.snapshot().authenticated)
  page.setData({ password })
  await settle(page.login())
  assert(h.session.snapshot().authenticated)
  const effect = h.effects.findLast(effect => effect.kind === 'redirectTo')
  if (effect && effect.success) effect.success()
  return page
}
;(async () => {
  await registerAndLogin(prefix + '_a', '联调同学A')
  checks.push('实际登录页注册与账密登录成功')
  const ownerId = h.session.snapshot().userId
  const profile = h.page('profile')
  await settle(Promise.resolve())
  assert.equal(profile.data.displayName, '联调同学A')
  checks.push('个人中心从真实后端读取注册昵称')
  const tasks = h.load(path.join(root, 'services/index')).tasks
  const published = await settle(tasks.publish({ title: '前端账密联调任务', typeCode: 'EXPRESS', pickupLocation: '测试公共点A',
    deliveryLocation: '测试公共点B', deadlineAt: new Date(Date.now() + 3600000).toISOString(), rewardText: '1.00',
    description: '', phone: '13800000000', wechatId: '', privateNote: 'TEST-ONLY' }))
  assert(published.id)
  const detail = await settle(tasks.getPublic(published.id))
  assert.equal(detail.relation, 'owner')
  checks.push('账密身份通过现有任务服务发布并查询本人任务')
  h.session.logout()
  await registerAndLogin(prefix + '_b', '联调同学B')
  assert.notEqual(h.session.snapshot().userId, ownerId)
  checks.push('第二个自行注册账号拥有独立身份')
  const publicDetail = await settle(tasks.getPublic(published.id))
  assert.equal(publicDetail.relation, 'guest')
  assert.equal(publicDetail.privateInfo, null)
  checks.push('其他账号查询不显示私密交接信息')
  await assert.rejects(settle(tasks.cancel(published.id, h.session.snapshot().userId)))
  checks.push('其他账号无法取消发布者任务')
  assert.equal(h.logins.length, 0)
  checks.push('整个账密流程无需调用微信登录接口')
  console.log(JSON.stringify({ passed: checks.length, checks, actualHttp: true, database: 'isolated-test-only' }, null, 2))
})().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => h.dispose())
