const { ServiceError } = require('./errors')
const { createSessionRequest } = require('./session-request')
const { decodeResponse } = require('./real-auth')
const { validId } = require('../utils/pending-claims')
const { normalizeMoney, exceedsMoney } = require('../utils/money')
function validScannedPayload(value, taskId) {
  return validId(taskId) && typeof value === 'string' && value.length <= 100 &&
    value.startsWith('CED1.' + taskId + '.') && /^[A-Za-z0-9_-]{43}$/.test(value.slice(('CED1.' + taskId + '.').length))
}
function protocol(write) { return new ServiceError('protocol', '交付核对响应无法识别，请重新查询任务。', { outcome: write ? 'unknown' : 'rejected' }) }
function instant(value, write) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT.*Z$/.test(value) || !Number.isFinite(Date.parse(value))) throw protocol(write)
  return Date.parse(value)
}
function money(value, write) {
  const result = typeof value === 'number' && Number.isFinite(value) ? normalizeMoney(String(value)) : null
  if (!result || exceedsMoney(result, '99999999.99')) throw protocol(write)
  return result
}
const OUTCOMES = ['PENDING', 'COMPLETED', 'TASK_CLOSED', 'DELIVERY_PAUSED', 'CODE_EXPIRED']
function progress(value, write) {
  if (!value || !OUTCOMES.includes(value.outcome)) throw protocol(write)
  return { outcome: value.outcome, closesAt: value.closesAt == null && value.outcome === 'COMPLETED' ? null : instant(value.closesAt, write) }
}
function completion(value, taskId, write, query) {
  if (query && value === null) return null
  const v = value
  if (!v || !Number.isSafeInteger(v.taskId) || String(v.taskId) !== taskId) throw protocol(write)
  // 兼容0.7立即完成；0.8起非完成结果必须有明确outcome和窗口时间。
  const outcome = v.outcome == null && !query && v.taskStatus === 'COMPLETED' ? 'COMPLETED' : v.outcome
  if (!OUTCOMES.includes(outcome)) throw protocol(write)
  if (outcome === 'COMPLETED') {
    if (v.taskStatus !== 'COMPLETED' || !v.settlement) throw protocol(write)
    const completedAt = instant(v.completedAt, write), settledAt = instant(v.settlement.settledAt, write)
    if (completedAt !== settledAt) throw protocol(write)
    return { taskId, outcome, status: '已完成', completedAt, settlement: { amountText: money(v.settlement.amount, write), settledAt } }
  }
  const states = { PENDING_CONFIRMATION: '待确认', CLOSED: '已关闭', CANCELLED: '已取消', EXPIRED: '已过期' }
  const validState = outcome === 'PENDING' ? v.taskStatus === 'PENDING_CONFIRMATION' : outcome === 'TASK_CLOSED' ? v.taskStatus === 'CLOSED' : !!states[v.taskStatus]
  if (!validState || v.settlement != null || v.completedAt != null) throw protocol(write)
  return { taskId, ...progress(v, write), status: states[v.taskStatus] }
}
function createDeliveryConfirmationService(options) {
  const config = options || {}, store = config.session, request = createSessionRequest({ ...config, decodeResponse })
  const messages = {
    TASK_ACTOR_FORBIDDEN: '仅本任务发布者可核对并确认交付。', TASK_NOT_FOUND: '任务不存在或暂不可访问。',
    TASK_STATE_CONFLICT: '任务进度已变化，请查询最新详情。', DELIVERY_PAUSED: '取消申请正在审核，交付已暂停。',
    TASK_CLOSED: '任务已关闭，不能再确认交付。',
    DELIVERY_CODE_INVALID: '请扫描当前任务的交付码。', DELIVERY_CODE_EXPIRED: '交付码已过期、更新或停用，请让接单者展示当前有效码。',
    INVALID_REQUEST: '扫码内容未通过校验，请扫描当前任务交付码。'
  }
  function operation(taskId, userId, payload, action) {
    try {
      const captured = store && store.snapshot()
      if (!store || store.mode !== 'real' || !captured.authenticated) throw new ServiceError('auth', '请先使用微信登录。')
      if (captured.userId !== userId || !validId(taskId) || action !== 'confirmation' && !validScannedPayload(payload, taskId)) throw new ServiceError('validation', '请扫描当前任务的交付码。')
    } catch (error) { return Promise.reject(error) }
    const write = action === 'confirm'
    const query = action === 'confirmation'
    return request({ path: '/api/student/tasks/' + taskId + '/delivery/' + action, method: query ? 'GET' : 'POST', auth: true,
      ...(query ? {} : { header: { 'content-type': 'application/json' }, data: { payload } }) }).then(result => {
      if (!(write ? [200,202] : [200]).includes(result.httpStatus) || result.businessCode !== 'OK') throw protocol(write)
      const v = result.data
      if (query) return completion(v, taskId, false, true)
      if (!v || !Number.isSafeInteger(v.taskId) || String(v.taskId) !== taskId) throw protocol(write)
      if (!write) {
        if (!['PENDING_CONFIRMATION', 'COMPLETED'].includes(v.taskStatus) || typeof v.title !== 'string' || !v.title.trim() || v.title.length > 100) throw protocol(false)
        return { taskId, title: v.title, rewardText: money(v.rewardAmount, false), status: v.taskStatus === 'COMPLETED' ? '已完成' : '待确认',
          expiresAt: v.taskStatus === 'COMPLETED' ? null : instant(v.expiresAt, false) }
      }
      const value = completion(v, taskId, true, false)
      if ((result.httpStatus === 202) !== (value.outcome === 'PENDING')) throw protocol(true)
      return value
    }).catch(error => {
      const message = messages[error && error.businessCode] || (error && error.kind === 'auth' ? '登录已失效，请重新登录。' :
        write && error && error.outcome === 'unknown' ? '确认结果待查询，请勿连续提交。' : '交付核对未完成，请查询任务后重试。')
      throw new ServiceError(error && error.kind || 'protocol', message, error)
    })
  }
  return { verify: (id, user, value) => operation(id, user, value, 'verify'), confirm: (id, user, value) => operation(id, user, value, 'confirm'), query: (id, user) => operation(id, user, null, 'confirmation') }
}
module.exports = { createDeliveryConfirmationService, validScannedPayload, progress }
