const state = {
  token: localStorage.getItem('admin_token') || '',
  page: 'stats',
};

const STATUS = {
  pending: '待确认',
  confirmed: '已确认',
  completed: '已完成',
  no_show: '爽约',
  cancelled: '已取消',
};
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function $(id) { return document.getElementById(id); }

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function api(path, options = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, Object.assign({}, options, { headers }));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || '请求失败');
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

function showLogin() {
  $('login-view').classList.remove('hidden');
  $('app-view').classList.add('hidden');
}

function showApp() {
  $('login-view').classList.add('hidden');
  $('app-view').classList.remove('hidden');
}

function setPage(page) {
  state.page = page;
  document.querySelectorAll('#nav button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.page === page);
  });
  $('nav').classList.remove('open');
  render();
}

async function render() {
  const main = $('main');
  main.innerHTML = '<p class="muted">加载中…</p>';
  try {
    if (state.page === 'stats') await renderStats(main);
    if (state.page === 'appointments') await renderAppointments(main);
    if (state.page === 'banners') await renderBanners(main);
    if (state.page === 'categories') await renderCategories(main);
    if (state.page === 'services') await renderServices(main);
    if (state.page === 'technicians') await renderTechnicians(main);
    if (state.page === 'settings') await renderSettings(main);
  } catch (err) {
    if (err.status === 401) {
      state.token = '';
      localStorage.removeItem('admin_token');
      showLogin();
      return;
    }
    main.innerHTML = `<p class="error">${escapeHtml(err.message)}</p>`;
  }
}

async function renderStats(main) {
  const data = await api('/api/admin/stats');
  main.innerHTML = `
    <section class="card">
      <h2>每天预约量</h2>
      <table>
        <thead><tr><th>日期</th><th>预约量</th><th>完成</th><th>取消</th></tr></thead>
        <tbody>
          ${data.daily.map((row) => `<tr><td>${escapeHtml(row.date)}</td><td>${escapeHtml(row.total)}</td><td>${escapeHtml(row.completed)}</td><td>${escapeHtml(row.cancelled)}</td></tr>`).join('') || '<tr><td colspan="4">暂无数据</td></tr>'}
        </tbody>
      </table>
    </section>
    <section class="card">
      <h2>热门服务</h2>
      <table>
        <thead><tr><th>服务</th><th>预约次数</th></tr></thead>
        <tbody>
          ${data.popular.map((row) => `<tr><td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.total)}</td></tr>`).join('') || '<tr><td colspan="2">暂无数据</td></tr>'}
        </tbody>
      </table>
    </section>
  `;
}

async function renderAppointments(main) {
  const data = await api('/api/admin/appointments');
  main.innerHTML = `
    <section class="card">
      <h2>预约列表</h2>
      <div class="stack" id="appt-list">
        ${data.items.map(appointmentCard).join('') || '<p class="muted">暂无预约</p>'}
      </div>
    </section>
  `;
  main.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => handleAppointmentAction(btn.dataset.act, Number(btn.dataset.id)));
  });
}

function appointmentCard(item) {
  return `
    <article class="card item">
      <div class="row"><strong>#${escapeHtml(item.id)} ${escapeHtml(item.service.name)}</strong><span class="badge">${escapeHtml(STATUS[item.status] || item.status)}</span></div>
      <div>${escapeHtml(item.date)} ${escapeHtml(item.start_time)}-${escapeHtml(item.end_time)}</div>
      <div>美甲师：${escapeHtml(item.technician.name)}</div>
      <div>顾客：${escapeHtml(item.user.nickname || '')} ${escapeHtml(item.user.phone || '未留手机号')}</div>
      <div>到店付款 ¥${escapeHtml(item.price)}</div>
      <div class="actions">
        ${item.status === 'pending' ? `<button data-act="confirm" data-id="${item.id}">确认</button>` : ''}
        ${['pending', 'confirmed'].includes(item.status) ? `<button class="secondary" data-act="reschedule" data-id="${item.id}">改期</button>` : ''}
        ${['pending', 'confirmed'].includes(item.status) ? `<button class="secondary" data-act="complete" data-id="${item.id}">到店完成</button>` : ''}
        ${['pending', 'confirmed'].includes(item.status) ? `<button class="secondary" data-act="no-show" data-id="${item.id}">爽约</button>` : ''}
        ${['pending', 'confirmed'].includes(item.status) ? `<button class="danger" data-act="cancel" data-id="${item.id}">帮客人取消</button>` : ''}
      </div>
    </article>
  `;
}

async function handleAppointmentAction(act, id) {
  try {
    if (act === 'reschedule') {
      const date = prompt('新的日期 YYYY-MM-DD');
      if (!date) return;
      const start = prompt('新的开始时间 HH:MM');
      if (!start) return;
      await api(`/api/admin/appointments/${id}/reschedule`, {
        method: 'POST',
        body: JSON.stringify({ date, start_time: start }),
      });
    } else if (act === 'cancel') {
      if (!confirm('确认帮客人取消该预约？')) return;
      await api(`/api/admin/appointments/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: '店员取消' }) });
    } else {
      await api(`/api/admin/appointments/${id}/${act}`, { method: 'POST', body: '{}' });
    }
    await render();
  } catch (err) {
    const extra = err.data && err.data.technician_free_starts
      ? `\n该美甲师空闲开始时间：${err.data.technician_free_starts.join('、') || '无'}`
      : '';
    alert(err.message + extra);
  }
}

async function renderBanners(main) {
  const data = await api('/api/admin/banners');
  main.innerHTML = `
    <section class="card stack">
      <h2>新增轮播图</h2>
      <input id="banner-title" placeholder="标题" />
      <input id="banner-url" placeholder="图片地址，如 /static/banner1.png" />
      <input id="banner-file" type="file" accept="image/*" />
      <button id="banner-add">保存轮播图</button>
    </section>
    <section class="grid cards">
      ${data.items.map((item) => `
        <article class="card item">
          <img src="${escapeHtml(item.image_url)}" alt="" />
          <strong>${escapeHtml(item.title)}</strong>
          <div class="muted">排序 ${escapeHtml(item.sort_order)} · ${item.enabled ? '启用' : '停用'}</div>
          <div class="actions">
            <button class="secondary" data-edit="${escapeHtml(item.id)}">编辑</button>
            <button class="danger" data-del="${escapeHtml(item.id)}">删除</button>
          </div>
        </article>
      `).join('')}
    </section>
  `;
  $('banner-add').onclick = async () => {
    let imageUrl = $('banner-url').value.trim();
    const file = $('banner-file').files[0];
    if (file) imageUrl = await uploadFile(file);
    await api('/api/admin/banners', {
      method: 'POST',
      body: JSON.stringify({ title: $('banner-title').value.trim(), image_url: imageUrl, sort_order: data.items.length + 1 }),
    });
    render();
  };
  main.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('删除该轮播图？')) return;
      await api(`/api/admin/banners/${btn.dataset.del}`, { method: 'DELETE' });
      render();
    };
  });
  main.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.onclick = async () => {
      const item = data.items.find((row) => row.id === Number(btn.dataset.edit));
      const title = prompt('标题', item.title);
      if (title === null) return;
      const imageUrl = prompt('图片地址', item.image_url);
      if (imageUrl === null) return;
      await api(`/api/admin/banners/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ title, image_url: imageUrl, sort_order: item.sort_order, enabled: item.enabled }),
      });
      render();
    };
  });
}

async function renderCategories(main) {
  const data = await api('/api/admin/categories');
  main.innerHTML = `
    <section class="card stack">
      <h2>新增分类</h2>
      <input id="cat-name" placeholder="分类名称" />
      <button id="cat-add">保存分类</button>
    </section>
    <section class="card">
      ${data.items.map((item) => `
        <div class="row" style="justify-content:space-between;border-bottom:1px solid #eadde0;padding:8px 0;">
          <span>${escapeHtml(item.name)} · ${item.enabled ? '启用' : '停用'}</span>
          <span class="actions">
            <button class="secondary" data-edit="${escapeHtml(item.id)}">编辑</button>
            <button class="danger" data-del="${escapeHtml(item.id)}">删除</button>
          </span>
        </div>
      `).join('')}
    </section>
  `;
  $('cat-add').onclick = async () => {
    await api('/api/admin/categories', {
      method: 'POST',
      body: JSON.stringify({ name: $('cat-name').value.trim(), sort_order: data.items.length + 1 }),
    });
    render();
  };
  main.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/admin/categories/${btn.dataset.del}`, { method: 'DELETE' });
        render();
      } catch (err) { alert(err.message); }
    };
  });
  main.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.onclick = async () => {
      const item = data.items.find((row) => row.id === Number(btn.dataset.edit));
      const name = prompt('分类名称', item.name);
      if (!name) return;
      await api(`/api/admin/categories/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ name, sort_order: item.sort_order, enabled: item.enabled }),
      });
      render();
    };
  });
}

async function renderServices(main) {
  const [services, categories] = await Promise.all([
    api('/api/admin/services'),
    api('/api/admin/categories'),
  ]);
  main.innerHTML = `
    <section class="card stack">
      <h2>新增服务项目</h2>
      <select id="svc-cat">${categories.items.map((c) => `<option value="${c.id}">${c.name}</option>`).join('')}</select>
      <input id="svc-name" placeholder="名称" />
      <input id="svc-price" placeholder="价格，如 128" />
      <input id="svc-duration" placeholder="时长（分钟）" />
      <input id="svc-cover" placeholder="封面图地址" />
      <textarea id="svc-desc" placeholder="说明"></textarea>
      <label><input id="svc-hot" type="checkbox" /> 热门推荐</label>
      <button id="svc-add">保存服务</button>
    </section>
    <section class="grid cards">
      ${services.items.map((item) => `
        <article class="card item">
          <img src="${escapeHtml(item.cover_image)}" alt="" />
          <strong>${escapeHtml(item.name)}</strong>
          <div>¥${escapeHtml(item.price)} · ${escapeHtml(item.duration_minutes)} 分钟 · ${item.is_hot ? '热门' : '普通'}</div>
          <div class="muted">${item.enabled ? '启用' : '停用'}</div>
          <div class="actions">
            <button class="secondary" data-edit="${escapeHtml(item.id)}">编辑</button>
            <button class="danger" data-del="${escapeHtml(item.id)}">删除</button>
          </div>
        </article>
      `).join('')}
    </section>
  `;
  $('svc-add').onclick = async () => {
    await api('/api/admin/services', {
      method: 'POST',
      body: JSON.stringify({
        category_id: Number($('svc-cat').value),
        name: $('svc-name').value.trim(),
        price: Number($('svc-price').value),
        duration_minutes: Number($('svc-duration').value),
        cover_image: $('svc-cover').value.trim() || '/static/svc-nude.png',
        description: $('svc-desc').value.trim(),
        is_hot: $('svc-hot').checked ? 1 : 0,
        images: [],
      }),
    });
    render();
  };
  main.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('删除该服务？若已有预约将改为停用。')) return;
      await api(`/api/admin/services/${btn.dataset.del}`, { method: 'DELETE' });
      render();
    };
  });
  main.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.onclick = async () => {
      const item = services.items.find((row) => row.id === Number(btn.dataset.edit));
      const name = prompt('名称', item.name);
      if (!name) return;
      const price = prompt('价格', item.price);
      if (price === null) return;
      const duration = prompt('时长（分钟）', item.duration_minutes);
      if (duration === null) return;
      await api(`/api/admin/services/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          category_id: item.category_id,
          name,
          price: Number(price),
          duration_minutes: Number(duration),
          cover_image: item.cover_image,
          description: item.description,
          is_hot: item.is_hot,
          enabled: item.enabled,
          sort_order: item.sort_order,
        }),
      });
      render();
    };
  });
}

async function renderTechnicians(main) {
  const data = await api('/api/admin/technicians');
  main.innerHTML = `
    <section class="card stack">
      <h2>新增美甲师</h2>
      <input id="tech-name" placeholder="姓名" />
      <input id="tech-bio" placeholder="简介" />
      <input id="tech-avatar" placeholder="头像地址" />
      <button id="tech-add">保存美甲师</button>
    </section>
    <section class="grid cards">
      ${data.items.map((item) => `
        <article class="card item">
          <img src="${escapeHtml(item.avatar)}" alt="" />
          <strong>${escapeHtml(item.name)}</strong>
          <div class="muted">${escapeHtml(item.bio)}</div>
          <div>${item.enabled ? '启用' : '停用'}</div>
          <div class="actions">
            <button class="secondary" data-edit="${escapeHtml(item.id)}">编辑</button>
            <button class="danger" data-del="${escapeHtml(item.id)}">删除</button>
          </div>
        </article>
      `).join('')}
    </section>
  `;
  $('tech-add').onclick = async () => {
    await api('/api/admin/technicians', {
      method: 'POST',
      body: JSON.stringify({
        name: $('tech-name').value.trim(),
        bio: $('tech-bio').value.trim(),
        avatar: $('tech-avatar').value.trim() || '/static/tech1.png',
      }),
    });
    render();
  };
  main.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('删除该美甲师？若已有预约将改为停用。')) return;
      await api(`/api/admin/technicians/${btn.dataset.del}`, { method: 'DELETE' });
      render();
    };
  });
  main.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.onclick = async () => {
      const item = data.items.find((row) => row.id === Number(btn.dataset.edit));
      const name = prompt('姓名', item.name);
      if (!name) return;
      const bio = prompt('简介', item.bio);
      if (bio === null) return;
      await api(`/api/admin/technicians/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({ name, bio, avatar: item.avatar, enabled: item.enabled, sort_order: item.sort_order }),
      });
      render();
    };
  });
}

async function renderSettings(main) {
  const data = await api('/api/admin/settings');
  main.innerHTML = `
    <section class="card stack">
      <h2>营业设置</h2>
      <label>时段长度（分钟）
        <select id="slot-minutes">
          ${[15, 30, 60].map((n) => `<option value="${n}" ${n === data.settings.slot_minutes ? 'selected' : ''}>${n}</option>`).join('')}
        </select>
      </label>
      <label>每个时段可接待人数
        <input id="capacity" type="number" min="1" value="${data.settings.capacity_per_slot}" />
      </label>
      <div class="stack">
        ${data.hours.map((h) => `
          <div class="card">
            <strong>${WEEKDAYS[h.weekday]}</strong>
            <label>开始 <input data-open="${h.weekday}" value="${h.open_time}" /></label>
            <label>结束 <input data-close="${h.weekday}" value="${h.close_time}" /></label>
            <label><input data-closed="${h.weekday}" type="checkbox" ${h.is_closed ? 'checked' : ''} /> 当天休息</label>
          </div>
        `).join('')}
      </div>
      <button id="save-settings">保存营业设置</button>
    </section>
    <section class="card stack">
      <h2>节假日休息</h2>
      <input id="holiday-date" type="date" />
      <input id="holiday-reason" placeholder="原因，如春节" />
      <button id="add-holiday">添加休息日</button>
      ${data.holidays.map((h) => `
        <div class="row" style="justify-content:space-between;">
          <span>${h.date} ${h.reason}</span>
          <button class="danger" data-holiday="${h.id}">删除</button>
        </div>
      `).join('') || '<p class="muted">暂无节假日</p>'}
    </section>
  `;
  $('save-settings').onclick = async () => {
    const hours = data.hours.map((h) => ({
      weekday: h.weekday,
      open_time: document.querySelector(`[data-open="${h.weekday}"]`).value,
      close_time: document.querySelector(`[data-close="${h.weekday}"]`).value,
      is_closed: document.querySelector(`[data-closed="${h.weekday}"]`).checked ? 1 : 0,
    }));
    await api('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        slot_minutes: Number($('slot-minutes').value),
        capacity_per_slot: Number($('capacity').value),
        hours,
      }),
    });
    alert('已保存');
    render();
  };
  $('add-holiday').onclick = async () => {
    await api('/api/admin/holidays', {
      method: 'POST',
      body: JSON.stringify({ date: $('holiday-date').value, reason: $('holiday-reason').value.trim() || '休息' }),
    });
    render();
  };
  main.querySelectorAll('[data-holiday]').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/admin/holidays/${btn.dataset.holiday}`, { method: 'DELETE' });
      render();
    };
  });
}

async function uploadFile(file) {
  const body = new FormData();
  body.append('file', file);
  const res = await fetch('/api/admin/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${state.token}` },
    body,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '上传失败');
  return data.url;
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').textContent = '';
  const form = new FormData(e.target);
  try {
    const setupMode = e.target.dataset.mode === 'setup';
    const data = await api(setupMode ? '/api/admin/setup' : '/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username: form.get('username'), password: form.get('password') }),
    });
    state.token = data.token;
    localStorage.setItem('admin_token', data.token);
    showApp();
    setPage('stats');
  } catch (err) {
    $('login-error').textContent = err.message;
  }
});

$('logout-btn').onclick = async () => {
  try { await api('/api/admin/logout', { method: 'POST', body: '{}' }); } catch (err) {}
  state.token = '';
  localStorage.removeItem('admin_token');
  showLogin();
};
$('menu-btn').onclick = () => $('nav').classList.toggle('open');
document.querySelectorAll('#nav button').forEach((btn) => {
  btn.onclick = () => setPage(btn.dataset.page);
});

(async function boot() {
  try {
    const setup = await api('/api/admin/setup-status');
    if (setup.needs_setup) {
      showLogin();
      $('login-form').dataset.mode = 'setup';
      $('login-form').querySelector('button').textContent = '设置管理员密码';
      $('login-form').querySelector('.muted').textContent = '第一次使用，请设置管理员账号和密码';
      return;
    }
  } catch (err) {}
  if (!state.token) {
    showLogin();
    return;
  }
  try {
    await api('/api/admin/me');
    showApp();
    setPage('stats');
  } catch (err) {
    showLogin();
  }
})();
