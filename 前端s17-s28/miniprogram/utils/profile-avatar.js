const PREFIX = 'campus-profile-avatar:'

function keyFor(userId) {
  return PREFIX + String(userId || '')
}

function read(userId) {
  if (!userId) return ''
  try {
    const path = wx.getStorageSync(keyFor(userId))
    const root = wx.env && wx.env.USER_DATA_PATH
    return typeof path === 'string' && root && path.indexOf(root + '/') === 0 ? path : ''
  } catch (_) { return '' }
}

function remove(path) {
  if (!path || !wx.env || !wx.env.USER_DATA_PATH || path.indexOf(wx.env.USER_DATA_PATH) !== 0) return
  try { wx.getFileSystemManager().unlink({ filePath: path, fail() {} }) } catch (_) {}
}

function save(userId, temporaryPath) {
  const id = String(userId || '')
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof temporaryPath !== 'string' || !temporaryPath) {
    return Promise.reject(new Error('头像文件无法识别，请重新选择。'))
  }
  if (!wx.env || !wx.env.USER_DATA_PATH || typeof wx.getFileSystemManager !== 'function') {
    return Promise.reject(new Error('当前设备暂不支持保存头像。'))
  }
  const manager = wx.getFileSystemManager()
  const destination = wx.env.USER_DATA_PATH + '/avatar-' + id + '-' + Date.now() + '.jpg'
  const key = keyFor(id)
  return new Promise((resolve, reject) => manager.copyFile({
    srcPath: temporaryPath,
    destPath: destination,
    success() {
      try {
        const previous = wx.getStorageSync(key)
        wx.setStorageSync(key, destination)
        remove(previous)
        resolve(destination)
      } catch (_) {
        remove(destination)
        reject(new Error('头像暂未保存成功，请重试。'))
      }
    },
    fail() { reject(new Error('头像暂未保存成功，请重试。')) }
  }))
}

module.exports = { read, save }
