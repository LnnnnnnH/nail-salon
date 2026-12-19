const { request, STATUS } = require('../../utils/api');

Page({
  data: { item: null },
  onLoad(query) {
    this.id = query.id;
  },
  onShow() { this.load(); },
  async load() {
    const data = await request(`/api/appointments/${this.id}`);
    this.setData({
      item: { ...data.item, statusText: STATUS[data.item.status] || data.item.status },
    });
  },
  async cancel() {
    const that = this;
    wx.showModal({
      title: '取消预约',
      content: '确认取消这次预约吗？',
      success: async (res) => {
        if (!res.confirm) return;
        await request(`/api/appointments/${that.id}/cancel`, { method: 'POST', data: { reason: '顾客取消' } });
        that.load();
      },
    });
  },
});
