const { request, imageUrl } = require('../../utils/api');

Page({
  data: { categories: [], services: [], current: 0 },
  onShow() { this.load(); },
  async load() {
    const cats = await request('/api/categories');
    const current = cats.items[0] ? cats.items[0].id : 0;
    this.setData({ categories: cats.items, current });
    if (current) this.loadServices(current);
  },
  async loadServices(categoryId) {
    const data = await request(`/api/services?category_id=${categoryId}`);
    this.setData({
      services: data.items.map((item) => ({ ...item, cover_image: imageUrl(item.cover_image) })),
    });
  },
  pick(e) {
    const id = Number(e.currentTarget.dataset.id);
    this.setData({ current: id });
    this.loadServices(id);
  },
  goService(e) {
    wx.navigateTo({ url: `/pages/service/service?id=${e.currentTarget.dataset.id}` });
  },
});
