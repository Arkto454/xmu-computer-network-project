const { ServiceError } = require('./errors')
const { createRequestClient } = require('./request')
const { createSessionRequest } = require('./session-request')
function decodeResponse(response) {
  const body = response && response.data
  if (!body || typeof body.code !== 'string' || typeof body.message !== 'string' || !Object.prototype.hasOwnProperty.call(body, 'data')) return null
  return { ok: body.code === 'OK', data: body.data, code: body.code, kind: body.code === 'UNAUTHORIZED' ? 'auth' : 'business' }
}
function studentProfile(value) {
  if (!value || !Number.isSafeInteger(value.id) || value.id < 1 ||
    !(value.nickname === null || typeof value.nickname === 'string') ||
    !(value.contact === null || typeof value.contact === 'string')) throw new ServiceError('protocol', '学生资料格式无法识别，请联系后端同学检查。')
  return { id: String(value.id), nickname: value.nickname || '', contact: value.contact || '' }
}
function friendlyError(error) {
  const messages = {
    INVALID_REQUEST: '输入未通过校验，请检查账号、昵称和密码。',
    USERNAME_TAKEN: '账号已存在，请更换账号或使用原账号登录。',
    PASSWORD_MISMATCH: '两次输入的密码不一致。',
    LOGIN_FAILED: '账号或密码错误，或账号不可用。',
    ACCOUNT_DISABLED: '账号已被禁用，请联系管理员。',
    UNAUTHORIZED: '登录已失效，请重新登录。'
  }
  if (error && Object.prototype.hasOwnProperty.call(messages, error.businessCode)) {
    return new ServiceError(error.kind, messages[error.businessCode], error)
  }
  if (error && ['timeout', 'network'].indexOf(error.kind) !== -1) {
    return new ServiceError(error.kind, '连接未完成，请检查网络后重试。', error)
  }
  return error instanceof ServiceError ? error : new ServiceError('protocol', '服务响应无法识别，请稍后重试。')
}
function passwordForm(value, register) {
  const form = value || {}, username = typeof form.username === 'string' ? form.username.trim() : ''
  const password = typeof form.password === 'string' ? form.password : ''
  if (!/^[A-Za-z0-9_]{3,32}$/.test(username)) throw new ServiceError('validation', '账号需为3—32位字母、数字或下划线。')
  if (!password.trim() || password.length > 64 || register && password.length < 8) {
    throw new ServiceError('validation', register ? '密码需为8—64个字符。' : '请输入密码，最多64个字符。')
  }
  let bytes
  try { bytes = encodeURIComponent(password).replace(/%[0-9A-F]{2}/gi, 'x').length }
  catch (_) { throw new ServiceError('validation', '密码包含无法识别的字符，请重新输入。') }
  if (bytes > 72) throw new ServiceError('validation', '密码UTF-8长度最多72字节，请缩短密码。')
  const result = { username, password }
  if (register) {
    const nickname = typeof form.nickname === 'string' ? form.nickname.trim() : ''
    if (!nickname || nickname.length > 64) throw new ServiceError('validation', '请输入昵称，最多64个字符。')
    if (typeof form.confirmPassword !== 'string' || form.confirmPassword !== password) throw new ServiceError('validation', '两次输入的密码不一致。')
    Object.assign(result, { nickname, confirmPassword: form.confirmPassword })
  }
  return result
}
function createRealAuthService(options) {
  const config = options || {}, store = config.session, now = config.now || (() => Date.now())
  const request = createRequestClient({ baseUrl: config.baseUrl, decodeResponse, send: config.send })
  const authenticatedRequest = createSessionRequest({ session: store, baseUrl: config.baseUrl, decodeResponse, send: config.send })
  let pending = false
  function ready() { if (!store || store.mode !== 'real') throw new ServiceError('configuration', '真实服务只能使用真实登录会话。') }
  function submit(form, register, permit) {
    let data, captured
    try { ready(); data = passwordForm(form, register); captured = store.snapshot() }
    catch (error) { return Promise.reject(error) }
    if (pending) return Promise.reject(new ServiceError('busy', '请求正在处理，请稍候。'))
    pending = true
    const allowed = () => store.isCurrent(captured) && (!permit || permit())
    return Promise.resolve().then(() => {
      if (!allowed()) throw new ServiceError('cancelled', '本次操作已取消。')
      return request({ path: register ? '/api/student/auth/register' : '/api/student/auth/login', method: 'POST',
        data, header: { 'content-type': 'application/json' } })
    }).then(result => {
      if (!allowed()) throw new ServiceError('cancelled', '本次操作已取消。')
      const value = result.data || {}
      const protocolError = () => new ServiceError('protocol', '账号服务响应无法识别，请稍后重试。', { outcome: 'unknown' })
      if (result.httpStatus !== (register ? 201 : 200) || result.businessCode !== 'OK') throw protocolError()
      if (register) {
        if (!Number.isSafeInteger(value.id) || value.id < 1 || value.username !== data.username.toLowerCase() || value.nickname !== data.nickname) throw protocolError()
        return { id: String(value.id), username: value.username, nickname: value.nickname }
      }
      const expiresAt = typeof value.expiresAt === 'string' ? Date.parse(value.expiresAt) : NaN
      const profile = studentProfile(value.student)
      if (value.tokenType !== 'Bearer' || typeof value.accessToken !== 'string' || !value.accessToken.trim() || /\s/.test(value.accessToken) ||
        !Number.isFinite(expiresAt) || expiresAt <= now()) throw protocolError()
      return { mode: 'real', userId: profile.id, token: value.accessToken, expiresAt }
    }).catch(error => {
      const failure = friendlyError(error)
      if (register && failure.outcome === 'unknown') {
        throw new ServiceError(failure.kind, '注册结果待确认，请切换到登录，使用刚才的账号和密码确认。', failure)
      }
      throw failure
    }).finally(() => { pending = false })
  }
  return {
    login(form, _scenario, permit) { return submit(form, false, permit) },
    register(form, permit) { return submit(form, true, permit) },
    getProfile(captured) {
      try {
        ready()
        if (!captured || captured.mode !== 'real' || !captured.authenticated || !store.isCurrent(captured)) throw new ServiceError('session', '身份已变化，请重新登录。')
      } catch (e) { return Promise.reject(e) }
      return authenticatedRequest({ path: '/api/student/me', auth: true }).then(result => {
        const profile = studentProfile(result.data)
        if (profile.id !== captured.userId) { store.invalidate(captured); throw new ServiceError('protocol', '返回身份与当前账号不一致，请重新登录。') }
        return profile
      }).catch(error => { throw friendlyError(error) })
    },
    saveProfile() { return Promise.reject(new ServiceError('configuration', '个人资料修改接口尚未提供，当前仅可读取。')) }
  }
}
module.exports = { createRealAuthService, decodeResponse, studentProfile }
