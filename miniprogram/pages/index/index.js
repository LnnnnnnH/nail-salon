const { request, imageUrl } = require('../../utils/api');

Page({
  data: { banners: [], hot: [] },
  onShow() {
    this.load();
  },
  async load() {
    const [banners, hot] = await Promise.all([
      request('/api/banners'),
      request('/api/services?hot=1'),
    ]);
    this.setData({
      banners: banners.items.map((item) => ({ ...item, image_url: imageUrl(item.image_url) })),
      hot: hot.items.map((item) => ({ ...item, cover_image: imageUrl(item.cover_image) })),
    });
  },
  goService(e) {
    wx.navigateTo({ url: `/pages/service/service?id=${e.currentTarget.dataset.id}` });
  },
  goCategory() {
    wx.switchTab({ url: '/pages/category/category' });
  },
});
