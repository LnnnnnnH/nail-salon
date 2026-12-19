const { request, ensureLogin, STATUS } = require('../../utils/api');

Page({
  data: { items: [] },
  async onShow() {
    try {
      await ensureLogin();
    } catch (e) {
      return;
    }
    const data = await request('/api/appointments');
    this.setData({
      items: data.items.map((item) => ({ ...item, statusText: STATUS[item.status] || item.status })),
    });
  },
  goDetail(e) {
    wx.navigateTo({ url: `/pages/order-detail/order-detail?id=${e.currentTarget.dataset.id}` });
  },
});
