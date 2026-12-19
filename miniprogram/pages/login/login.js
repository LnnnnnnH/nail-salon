const { request } = require('../../utils/api');

Page({
  data: { nickname: '模拟顾客', phone: '13800138000' },
  onNick(e) { this.setData({ nickname: e.detail.value }); },
  onPhone(e) { this.setData({ phone: e.detail.value }); },
  async mockLogin() {
    try {
      const data = await request('/api/auth/mock-login', {
        method: 'POST',
        data: {
          nickname: this.data.nickname,
          phone: this.data.phone,
          openid: `mock-${this.data.phone || this.data.nickname}`,
        },
      });
      wx.setStorageSync('token', data.token);
      wx.showToast({ title: '模拟登录成功' });
      setTimeout(() => wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/index/index' }) }), 400);
    } catch (err) {
      wx.showToast({ title: err.error || '当前不能模拟登录', icon: 'none' });
    }
  },
});
