const { createScaffold } = require('../../utils/scaffold')
const { session } = require('../../utils/session')
const { auth, accounts } = require('../../services/auth')
const profileAvatar = require('../../utils/profile-avatar')
Page(createScaffold({
  data: { displayName: '', accountLabel: '', avatarUrl: '', avatarInitial: '校', avatarSaving: false, profileError: false, profileLoading: false, profileVerified: false },
  clearAccountData() { this._sequence = (this._sequence || 0) + 1; this.setData({ displayName: '', accountLabel: '', avatarUrl: '', avatarInitial: '校', avatarSaving: false, profileError: false, profileLoading: false, profileVerified: false }) },
  load() {
    this._dead = false; this._visible = true; this._sequence = 0; this._shownOnce = false
    this._unsubscribe = session.subscribe(() => { Promise.resolve().then(() => { if (!this._dead && this._visible) this.reloadIdentity() }) })
    return this.reloadIdentity()
  },
  unload() { this._dead = true; this._sequence++; if (this._unsubscribe) this._unsubscribe() },
  methods: {
    onShow() { this._visible = true; if (!this._shownOnce) { this._shownOnce = true; return } return this.reloadIdentity() },
    onHide() { this._visible = false; this._sequence++; this.setData({ profileLoading: false, avatarSaving: false }) },
    reloadIdentity() {
      if (this._dead || !this._visible || this.data.profileLoading) return Promise.resolve()
      const sequence = ++this._sequence, captured = session.snapshot(), account = accounts.find(a => a.id === captured.userId)
      this.setData({ displayName: '', accountLabel: this.data.isMock && account && captured.authenticated ? account.label : '', avatarUrl: captured.authenticated ? profileAvatar.read(captured.userId) : '', profileError: false, profileLoading: false, profileVerified: false })
      if (!captured.authenticated) return Promise.resolve()
      this.setData({ profileLoading: true })
      return auth.getProfile(captured).then(value => {
        if (!this._dead && this._visible && sequence === this._sequence && session.isCurrent(captured)) {
          const candidate = String(value.nickname || '').trim()
          const name = !candidate || candidate === '微信用户' ? '校园同学' : candidate
          this.setData({ displayName: name, avatarUrl: profileAvatar.read(captured.userId), avatarInitial: Array.from(name)[0] || '校', profileLoading: false, profileVerified: true })
        }
      }).catch(() => { if (!this._dead && this._visible && sequence === this._sequence && session.isCurrent(captured)) this.setData({ profileError: true, profileLoading: false }) })
    },
    openProfile() { this.go({ currentTarget: { dataset: { page: 'profileEdit' } } }) },
    stopHeroTap() {},
    chooseAvatar(event) {
      const captured = session.snapshot(), temporaryPath = event && event.detail && event.detail.avatarUrl
      if (!captured.authenticated || this.data.avatarSaving || !temporaryPath || this._dead || !this._visible) return
      const sequence = this._sequence
      this.setData({ avatarSaving: true })
      profileAvatar.save(captured.userId, temporaryPath).then(path => {
        if (!this._dead && this._visible && sequence === this._sequence && session.isCurrent(captured)) this.setData({ avatarUrl: path, avatarSaving: false })
      }).catch(() => {
        if (!this._dead && this._visible && sequence === this._sequence && session.isCurrent(captured)) {
          this.setData({ avatarSaving: false })
          wx.showToast({ title: '头像更新失败，请重试', icon: 'none' })
        }
      })
    },
    logout() {
      if (!session.snapshot().authenticated || this._logoutPending) return
      this._logoutPending = true
      const captured = session.snapshot()
      wx.showModal({ title: this.data.isMock ? '退出模拟登录？' : '退出当前登录？', content: this.data.isMock ? '旧账号的页面内容和未保存输入会清除。已保存的模拟资料仅在本次运行内保留。' : '将清除本机当前登录和未保存输入。后端凭据仍可能有效，重新使用需要点击微信登录。', confirmText: '退出', success: result => { if (result.confirm && !this._dead && this._visible && session.isCurrent(captured)) session.logout() }, complete: () => { this._logoutPending = false } })
    }
  }
}))
