const { request, imageUrl } = require('../../utils/api');

Page({
  data: { item: null },
  onLoad(query) {
    this.id = query.id;
    this.load();
  },
  async load() {
    const data = await request(`/api/services/${this.id}`);
    const item = data.item;
    item.cover_image = imageUrl(item.cover_image);
    item.images = (item.images || []).map((img) => ({ ...img, image_url: imageUrl(img.image_url) }));
    this.setData({ item });
  },
  book() {
    wx.navigateTo({ url: `/pages/booking/booking?service_id=${this.id}` });
  },
});
