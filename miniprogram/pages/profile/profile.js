const { request, ensureLogin, STATUS } = require('../../utils/api');

Page({
  data: { user: null, favorites: [], records: [], technicians: [] },
  async onShow() {
    try {
      await ensureLogin();
    } catch (e) {
      return;
    }
    const [me, orders, technicians] = await Promise.all([
      request('/api/me'),
      request('/api/appointments'),
      request('/api/technicians'),
    ]);
    const favoriteIds = me.favorites.map((item) => item.id);
    this.setData({
      user: me.user,
      favorites: me.favorites,
      records: orders.items.slice(0, 5).map((item) => ({ ...item, statusText: STATUS[item.status] })),
      technicians: technicians.items.map((item) => ({
        ...item,
        favored: favoriteIds.indexOf(item.id) >= 0,
      })),
    });
  },
  async savePhone(e) {
    try {
      const data = await request('/api/me/phone', { method: 'PUT', data: { phone: e.detail.value.phone } });
      this.setData({ user: data.user });
      wx.showToast({ title: '已保存' });
    } catch (err) {
      wx.showToast({ title: err.error || '保存失败', icon: 'none' });
    }
  },
  async toggleFav(e) {
    const id = Number(e.currentTarget.dataset.id);
    const exists = this.data.favorites.some((item) => item.id === id);
    if (exists) await request(`/api/me/favorites/${id}`, { method: 'DELETE' });
    else await request('/api/me/favorites', { method: 'POST', data: { technician_id: id } });
    this.onShow();
  },
  goOrders() {
    wx.switchTab({ url: '/pages/orders/orders' });
  },
});
