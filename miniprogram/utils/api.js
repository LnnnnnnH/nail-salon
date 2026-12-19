const STATUS = {
  pending: '待确认',
  confirmed: '已确认',
  completed: '已完成',
  no_show: '爽约',
  cancelled: '已取消',
};

function apiBase() {
  return getApp().globalData.apiBase;
}

function request(path, options = {}) {
  const token = wx.getStorageSync('token');
  return new Promise((resolve, reject) => {
    wx.request({
      url: apiBase() + path,
      method: options.method || 'GET',
      data: options.data || {},
      header: {
        'content-type': 'application/json',
        Authorization: token ? `Bearer ${token}` : '',
      },
      success(res) {
        if (res.statusCode >= 400) {
          reject(res.data || { error: '请求失败' });
        } else {
          resolve(res.data);
        }
      },
      fail: reject,
    });
  });
}

function ensureLogin() {
  const token = wx.getStorageSync('token');
  if (token) return Promise.resolve(token);
  wx.navigateTo({ url: '/pages/login/login' });
  return Promise.reject({ error: '请先登录' });
}

function imageUrl(path) {
  if (!path) return '';
  if (path.startsWith('http')) return path;
  return apiBase() + path;
}

module.exports = { request, ensureLogin, imageUrl, STATUS };
