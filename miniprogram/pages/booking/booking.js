const { request, ensureLogin, imageUrl } = require('../../utils/api');

Page({
  data: {
    service: null,
    technicians: [],
    technicianId: 0,
    dates: [],
    date: '',
    slots: [],
    startTime: '',
    hint: '',
  },
  async onLoad(query) {
    this.serviceId = query.service_id;
  },
  async onShow() {
    if (this.data.service) return;
    try {
      await ensureLogin();
    } catch (e) {
      return;
    }
    const [service, technicians, calendar] = await Promise.all([
      request(`/api/services/${this.serviceId}`),
      request('/api/technicians'),
      request('/api/calendar?days=14'),
    ]);
    const dates = calendar.items.filter((d) => !d.closed);
    this.setData({
      service: { ...service.item, cover_image: imageUrl(service.item.cover_image) },
      technicians: technicians.items.map((t) => ({ ...t, avatar: imageUrl(t.avatar) })),
      dates,
      date: dates[0] ? dates[0].date : '',
    });
  },
  pickTech(e) {
    this.setData({ technicianId: Number(e.currentTarget.dataset.id), startTime: '', hint: '' });
    this.loadSlots();
  },
  pickDate(e) {
    this.setData({ date: e.currentTarget.dataset.date, startTime: '', hint: '' });
    this.loadSlots();
  },
  pickSlot(e) {
    const available = e.currentTarget.dataset.available;
    if (available === false || available === 'false') return;
    this.setData({ startTime: e.currentTarget.dataset.start });
  },
  async loadSlots() {
    if (!this.data.technicianId) {
      this.setData({ slots: [], hint: '请先选择一位美甲师' });
      return;
    }
    if (!this.data.date) return;
    try {
      const data = await request(
        `/api/availability?service_id=${this.serviceId}&technician_id=${this.data.technicianId}&date=${this.data.date}`
      );
      this.setData({
        slots: data.slots,
        hint: data.technician_free_starts.length
          ? `可约开始时间：${data.technician_free_starts.join('、')}`
          : '当天没有可预约时段',
      });
    } catch (err) {
      this.setData({ slots: [], hint: err.error || '无法加载时段' });
    }
  },
  async submit() {
    if (!this.data.technicianId) {
      wx.showToast({ title: '请选择美甲师', icon: 'none' });
      return;
    }
    if (!this.data.date || !this.data.startTime) {
      wx.showToast({ title: '请选择日期和时间', icon: 'none' });
      return;
    }
    try {
      const data = await request('/api/appointments', {
        method: 'POST',
        data: {
          service_id: Number(this.serviceId),
          technician_id: this.data.technicianId,
          date: this.data.date,
          start_time: this.data.startTime,
        },
      });
      wx.showToast({ title: '预约成功，到店付款' });
      wx.redirectTo({ url: `/pages/order-detail/order-detail?id=${data.item.id}` });
    } catch (err) {
      const extra = err.technician_free_starts
        ? `。空闲开始时间：${err.technician_free_starts.join('、') || '无'}`
        : '';
      wx.showModal({ title: '无法预约', content: (err.error || '预约失败') + extra, showCancel: false });
      this.loadSlots();
    }
  },
});
