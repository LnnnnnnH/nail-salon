App({
  globalData: {
    apiBase: 'http://127.0.0.1:3000',
    simulatedLogin: true,
  },
  onLaunch() {
    const token = wx.getStorageSync('token');
    if (token) this.globalData.token = token;
  },
});
