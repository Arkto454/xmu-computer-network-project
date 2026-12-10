const { createScaffold } = require('../../utils/scaffold')
const { session } = require('../../utils/session')
const { auth } = require('../../services/auth')
const profileAvatar = require('../../utils/profile-avatar')
const { loginNavigation } = require('../../utils/login-navigation')
const { routes } = require('../../utils/navigation')

Page(createScaffold({
  data: { profile: { id: '', nickname: '', nicknameInitial: '校', contact: '' }, avatarUrl: '', loading: false, loadError: false, avatarSaving: false, message: '' },
  clearAccountData() {
    this._sequence = (this._sequence || 0) + 1
    this.setData({ profile: { id: '', nickname: '', nicknameInitial: '校', contact: '' }, avatarUrl: '', loading: false, loadError: false, avatarSaving: false, message: '' })
  },
  load() {
    this._dead = false; this._visible = true; this._sequence = 0; this._shownOnce = false
    this._unsubscribe = session.subscribe(() => Promise.resolve().then(() => {
      if (!this._dead && this._visible) this.loadProfile()
    }))
    return this.loadProfile()
  },
  unload() { this._dead = true; this._visible = false; this._sequence++; if (this._unsubscribe) this._unsubscribe() },
  methods: {
    onShow() {
      this._visible = true
      if (!this._shownOnce) { this._shownOnce = true; return }
      return this.loadProfile()
    },
    onHide() { this._visible = false; this._sequence++; this.setData({ loading: false, avatarSaving: false }) },
    current(sequence, captured) { return !this._dead && this._visible && sequence === this._sequence && session.isCurrent(captured) },
    loadProfile() {
      if (this._dead || !this._visible || this.data.loading) return Promise.resolve()
      const captured = session.snapshot(), sequence = ++this._sequence
      if (!captured.authenticated) {
        this.setData({ profile: { id: '', nickname: '', nicknameInitial: '校', contact: '' }, avatarUrl: '', loading: false, loadError: false, message: '' })
        return Promise.resolve()
      }
      this.setData({ loading: true, loadError: false, message: '', avatarUrl: profileAvatar.read(captured.userId) })
      return auth.getProfile(captured).then(value => {
        if (!this.current(sequence, captured)) return
        const nicknameRaw = String(value.nickname || '').trim()
        const nickname = !nicknameRaw || nicknameRaw === '微信用户' ? '校园同学' : nicknameRaw
        this.setData({ profile: { id: String(value.id || captured.userId), nickname, nicknameInitial: Array.from(nickname)[0] || '校', contact: String(value.contact || value.phone || '') },
          avatarUrl: profileAvatar.read(captured.userId), loading: false, loadError: false })
      }).catch(() => {
        if (this.current(sequence, captured)) this.setData({ loading: false, loadError: true, message: '暂时无法读取账号资料，请重试。' })
      })
    },
    retry() { return this.loadProfile() },
    chooseAvatar(event) {
      const captured = session.snapshot(), temporaryPath = event && event.detail && event.detail.avatarUrl
      if (!captured.authenticated || this.data.avatarSaving || !temporaryPath || this._dead || !this._visible) return
      const sequence = this._sequence
      this.setData({ avatarSaving: true, message: '' })
      profileAvatar.save(captured.userId, temporaryPath).then(path => {
        if (this.current(sequence, captured)) this.setData({ avatarUrl: path, avatarSaving: false, message: '头像已更新，仅保存在这台设备。' })
      }).catch(error => {
        if (this.current(sequence, captured)) this.setData({ avatarSaving: false, message: error && error.message || '头像暂未保存成功，请重试。' })
      })
    },
    goLogin() { loginNavigation.open({ page: 'profileEdit' }) },
    back() { if (!this.data.avatarSaving) wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: routes.profile }) }) }
  }
}))
