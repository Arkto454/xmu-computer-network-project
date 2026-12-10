const PREFIX = 'campus-errand.accepted-task-state.v1:'

function keyFor(userId) { return PREFIX + String(userId || '') }

function hasAccepted(userId) {
  if (!userId) return false
  try { return wx.getStorageSync(keyFor(userId)) === true } catch (_) { return false }
}

function markAccepted(userId) {
  if (!userId) return false
  try { wx.setStorageSync(keyFor(userId), true); return true } catch (_) { return false }
}

module.exports = { hasAccepted, markAccepted }
