// 本机0.10联调；手机与电脑须在同一局域网，改地址后重新编译。
const MODE = 'real'
const ENDPOINTS = Object.freeze({ httpBaseUrl: 'http://192.168.10.6:18081', wsBaseUrl: 'ws://192.168.10.6:18081' })

function getEnvironment() {
  if (MODE !== 'mock' && MODE !== 'real') throw new Error('未知数据模式')
  return {
    mode: MODE, isMock: MODE === 'mock',
    modeLabel: MODE === 'mock' ? 'Mock 样例 · 尚未连接后端' : '真实服务 · 登录、发布与任务查询',
    httpBaseUrl: ENDPOINTS.httpBaseUrl, wsBaseUrl: ENDPOINTS.wsBaseUrl
  }
}

module.exports = { getEnvironment }
