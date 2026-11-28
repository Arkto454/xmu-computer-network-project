const { session } = require('../utils/session')
const { getEnvironment } = require('../config/env')
const EVENTS = ['TASK_PUBLISHED', 'TASK_CLAIMED', 'CLAIM_RESOLVED', 'TASK_CANCELLED', 'TASK_EXPIRED', 'PICKED_UP',
  'DELIVERY_REQUESTED', 'DELIVERY_CODE_CHANGED', 'CONFIRMATION_UPDATED', 'TASK_COMPLETED', 'CANCELLATION_UPDATED', 'TASK_CLOSED']
function createTaskNotices(options) {
  const config = options || {}, store = config.session || session, environment = config.environment || getEnvironment
  const later = config.setTimeout || setTimeout, cancel = config.clearTimeout || clearTimeout
  let platform = null, started = false, visible = true, online = true, connection = null, retry = null, attempts = 0
  let removeSession = null, networkListener = null, active = null
  const records = new Map(), seen = new Set()
  function endpoint() {
    const env = environment(), base = env.wsBaseUrl
    if (env.mode !== 'real' || typeof base !== 'string' || !/^wss?:\/\/[^/?#]+\/?$/.test(base) ||
      base.replace(/\/$/, '') !== env.httpBaseUrl.replace(/^http/, 'ws').replace(/\/$/, '')) return ''
    return base.replace(/\/$/, '') + '/ws/student/tasks'
  }
  function eligible() { const captured = store.snapshot(); return started && visible && online && !!endpoint() && captured.mode === 'real' && captured.authenticated }
  function current(entry) { return connection === entry && eligible() && store.isCurrent(entry.captured) }
  function clearTimers(entry) {
    if (!entry) return
    for (const key of ['deadline', 'heartbeat']) { if (entry[key]) cancel(entry[key]); entry[key] = null }
  }
  function disconnect() {
    if (retry) cancel(retry)
    retry = null
    const entry = connection; connection = null; clearTimers(entry)
    if (entry && entry.socket) { try { entry.socket.close({ code: 1000, reason: 'client lifecycle', fail() {} }) } catch (_) {} }
  }
  function scheduleRetry(entry) {
    if (connection !== entry) return
    disconnect()
    if (!eligible() || attempts >= 6) return
    const delay = Math.min(30000, 1000 * Math.pow(2, attempts++))
    retry = later(() => { retry = null; connect() }, delay)
  }
  function refresh(record, captured) {
    if (!record || record !== active || records.get(record.page) !== record || !visible || !online || !store.isCurrent(captured) || !captured.authenticated) return
    if (record.running) { record.dirty = true; return }
    if (record.timer) return
    record.timer = later(() => {
      record.timer = null
      if (record !== active || records.get(record.page) !== record || !visible || !online || !store.isCurrent(captured)) return
      record.running = true
      Promise.resolve().then(() => {
        if (record === active && visible && store.isCurrent(captured)) return record.refresh.call(record.page)
      }).catch(() => { /* 页面负责显示查询失败；通知不直接裁定业务结果。 */ }).finally(() => {
        record.running = false
        if (record.dirty) { record.dirty = false; refresh(record, captured) }
      })
    }, 200)
  }
  function clearQueued() {
    for (const record of records.values()) { if (record.timer) cancel(record.timer); record.timer = null; record.dirty = false }
  }
  function heartbeat(entry) {
    entry.heartbeat = later(() => {
      entry.heartbeat = null
      if (!current(entry)) return
      if (entry.awaitingPong) { scheduleRetry(entry); return }
      entry.awaitingPong = true
      try { entry.socket.send({ data: JSON.stringify({ type: 'PING' }), fail: () => scheduleRetry(entry) }) }
      catch (_) { scheduleRetry(entry); return }
      if (current(entry)) heartbeat(entry)
    }, 30000)
  }
  function message(entry, event) {
    if (!current(entry) || !event || typeof event.data !== 'string' || event.data.length > 2048) return
    let value
    try { value = JSON.parse(event.data) } catch (_) { return }
    if (!value || typeof value !== 'object') return
    if (value.type === 'READY') {
      if (entry.ready) return
      entry.ready = true; attempts = 0
      cancel(entry.deadline); entry.deadline = null
      heartbeat(entry); refresh(active, entry.captured); return
    }
    if (!entry.ready) return
    if (value.type === 'PONG') { entry.awaitingPong = false; return }
    if (!EVENTS.includes(value.eventType) || typeof value.eventId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.eventId) ||
      !Number.isSafeInteger(value.taskId) || value.taskId < 1 || typeof value.occurredAt !== 'string' ||
      !/^\d{4}-\d\d-\d\dT.*Z$/.test(value.occurredAt) || !Number.isFinite(Date.parse(value.occurredAt)) || seen.has(value.eventId)) return
    seen.add(value.eventId)
    if (seen.size > 256) seen.delete(seen.values().next().value)
    if (!active || active.page.data && active.page.data.taskId && active.page.data.taskId !== String(value.taskId)) return
    // 事件只触发当前页合并查询；包括CLAIM_RESOLVED在内都不提交业务写操作。
    refresh(active, entry.captured)
  }
  function connect() {
    if (!eligible() || connection || retry || !platform) return
    const captured = store.snapshot(), entry = { captured, socket: null, ready: false, awaitingPong: false }
    connection = entry
    entry.deadline = later(() => scheduleRetry(entry), 10000)
    try {
      entry.socket = platform.connectSocket({ url: endpoint(), header: { Authorization: 'Bearer ' + store.getToken(captured) },
        timeout: 10000, success() {}, fail: () => scheduleRetry(entry) })
      if (connection !== entry) { if (entry.socket) entry.socket.close({ code: 1000, fail() {} }); return }
      entry.socket.onOpen(() => { /* 等待后端READY，握手成功不等同可用。 */ })
      entry.socket.onMessage(event => message(entry, event))
      entry.socket.onError(() => scheduleRetry(entry))
      entry.socket.onClose(event => {
        if (!current(entry)) return
        if (event && event.code === 4401) { disconnect(); store.invalidate(captured); return }
        scheduleRetry(entry)
      })
    } catch (_) { scheduleRetry(entry) }
  }
  function resume() { attempts = 0; connect() }
  return {
    start(api) {
      if (started || !endpoint()) return
      started = true; platform = api
      removeSession = store.subscribe(() => { disconnect(); clearQueued(); seen.clear(); resume() })
      networkListener = event => {
        if (!event || typeof event.isConnected !== 'boolean') return
        const before = online; online = event.isConnected
        if (!online) { disconnect(); clearQueued() } else if (!before) resume()
      }
      try { platform.onNetworkStatusChange(networkListener) } catch (_) {}
      connect()
    },
    stop() {
      started = false; disconnect(); clearQueued(); seen.clear()
      if (removeSession) removeSession()
      if (platform && networkListener) { try { platform.offNetworkStatusChange(networkListener) } catch (_) {} }
      removeSession = null; networkListener = null; platform = null
    },
    foreground(value) { visible = value === true; if (visible) resume(); else { disconnect(); clearQueued() } },
    watch(page, callback) {
      const record = { page, refresh: callback, timer: null, running: false, dirty: false }; records.set(page, record)
      return () => { if (record.timer) cancel(record.timer); records.delete(page); if (active === record) active = null }
    },
    show(page) { active = records.get(page) || null },
    hide(page) { const record = records.get(page); if (record && record.timer) { cancel(record.timer); record.timer = null }; if (active === record) active = null }
  }
}
const taskNotices = createTaskNotices()
module.exports = { createTaskNotices, taskNotices }
