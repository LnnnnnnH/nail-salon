const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const { db, nowIso, getStore, ready } = require('./db');
const { seed } = require('./seed');
const {
  verifyPassword,
  createSession,
  deleteSession,
  hashPassword,
  requireAdmin,
  requireCustomer,
} = require('./auth');
const {
  inspectStart,
  technicianFreeStarts,
  availability,
  getDayHours,
  currentStoreId,
  isDate,
  isTime,
} = require('./booking');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
const loginAttempts = new Map();

function clientKey(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'local');
}

function tooManyLogins(req) {
  const key = clientKey(req);
  const now = Date.now();
  const row = loginAttempts.get(key) || { count: 0, reset: now + 15 * 60 * 1000 };
  if (now > row.reset) {
    row.count = 0;
    row.reset = now + 15 * 60 * 1000;
  }
  loginAttempts.set(key, row);
  return row.count >= 8;
}

function recordLoginFailure(req) {
  const key = clientKey(req);
  const row = loginAttempts.get(key) || { count: 0, reset: Date.now() + 15 * 60 * 1000 };
  row.count += 1;
  loginAttempts.set(key, row);
}

function clearLoginFailures(req) {
  loginAttempts.delete(clientKey(req));
}

app.use('/static', express.static(path.join(__dirname, '..', 'public', 'static')));
app.use('/uploads', express.static(UPLOAD_DIR));
app.use('/admin', express.static(path.join(__dirname, '..', 'public', 'admin')));

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 5 * 1024 * 1024 },
});

async function storeId() {
  return currentStoreId();
}

async function withImages(service) {
  const images = await db
    .prepare('SELECT id, image_url, sort_order FROM service_images WHERE service_id = ? ORDER BY sort_order, id')
    .all(service.id);
  return {
    ...service,
    price: service.price_cents / 100,
    images,
  };
}

async function appointmentView(row) {
  const user = await db.prepare('SELECT id, nickname, phone FROM users WHERE id = ?').get(row.user_id);
  const technician = await db.prepare('SELECT id, name, avatar FROM technicians WHERE id = ?').get(row.technician_id);
  const service = await db.prepare('SELECT id, name, duration_minutes FROM services WHERE id = ?').get(row.service_id);
  return {
    ...row,
    price: row.price_cents / 100,
    user,
    technician,
    service,
  };
}

function parseEnabled(value, fallback = 1) {
  if (value === undefined || value === null || value === '') return fallback;
  return Number(value) ? 1 : 0;
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/api/store', wrap(async (req, res) => {
  const store = await getStore();
  const settings = await db.prepare('SELECT slot_minutes, capacity_per_slot FROM business_settings WHERE store_id = ?').get(store.id);
  res.json({ store, settings });
}));

app.get('/api/banners', wrap(async (req, res) => {
  const rows = await db
    .prepare('SELECT * FROM banners WHERE store_id = ? AND enabled = 1 ORDER BY sort_order, id')
    .all(await storeId());
  res.json({ items: rows });
}));

app.get('/api/categories', wrap(async (req, res) => {
  const rows = await db
    .prepare('SELECT * FROM service_categories WHERE store_id = ? AND enabled = 1 ORDER BY sort_order, id')
    .all(await storeId());
  res.json({ items: rows });
}));

app.get('/api/services', wrap(async (req, res) => {
  const params = [await storeId()];
  let sql = 'SELECT * FROM services WHERE store_id = $1 AND enabled = 1';
  if (req.query.category_id) {
    params.push(Number(req.query.category_id));
    sql += ` AND category_id = $${params.length}`;
  }
  if (req.query.hot === '1') sql += ' AND is_hot = 1';
  sql += ' ORDER BY sort_order, id';
  const rows = await require('./db').query(sql, params);
  const items = [];
  for (const row of rows) items.push(await withImages(row));
  res.json({ items });
}));

app.get('/api/services/:id', wrap(async (req, res) => {
  const row = await db
    .prepare('SELECT * FROM services WHERE id = ? AND store_id = ? AND enabled = 1')
    .get(Number(req.params.id), await storeId());
  if (!row) return res.status(404).json({ error: '服务不存在' });
  const category = await db.prepare('SELECT * FROM service_categories WHERE id = ?').get(row.category_id);
  res.json({ item: { ...(await withImages(row)), category } });
}));

app.get('/api/technicians', wrap(async (req, res) => {
  const rows = await db
    .prepare('SELECT * FROM technicians WHERE store_id = ? AND enabled = 1 ORDER BY sort_order, id')
    .all(await storeId());
  res.json({ items: rows });
}));

app.get('/api/calendar', wrap(async (req, res) => {
  const days = Math.min(Number(req.query.days || 14), 31);
  const items = [];
  const today = new Date();
  const sid = await storeId();
  for (let i = 0; i < days; i += 1) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const hours = await getDayHours(sid, date);
    items.push({ date, closed: hours.closed, reason: hours.reason || '' });
  }
  res.json({ items });
}));

app.get('/api/availability', wrap(async (req, res) => {
  const technicianId = req.query.technician_id;
  if (!technicianId) {
    return res.status(400).json({ error: '请选择美甲师', code: 'technician_required' });
  }
  const sid = await storeId();
  const service = await db
    .prepare('SELECT * FROM services WHERE id = ? AND store_id = ? AND enabled = 1')
    .get(Number(req.query.service_id), sid);
  if (!service) return res.status(404).json({ error: '服务不存在' });
  if (!isDate(req.query.date)) return res.status(400).json({ error: '请选择有效日期' });
  const result = await availability({
    storeId: sid,
    date: req.query.date,
    service,
    technicianId: Number(technicianId),
  });
  if (result.error) return res.status(400).json(result);
  res.json(result);
}));

function mockLoginAllowed() {
  return !(process.env.CURSOR_APP_ID || '').trim();
}

app.post('/api/auth/mock-login', wrap(async (req, res) => {
  if (!mockLoginAllowed()) {
    return res.status(403).json({ error: '当前环境未开放模拟登录' });
  }
  if (tooManyLogins(req)) return res.status(429).json({ error: '尝试次数过多，请稍后再试' });
  const nickname = String(req.body.nickname || '模拟顾客').trim().slice(0, 40) || '模拟顾客';
  const phone = String(req.body.phone || '').trim();
  if (phone && !/^1\d{10}$/.test(phone)) return res.status(400).json({ error: '请填写11位手机号' });
  const openid = String(req.body.openid || `mock-${phone || nickname}`).trim().slice(0, 80);
  let user = await db.prepare('SELECT * FROM users WHERE openid = ?').get(openid);
  if (!user) {
    await db.prepare(
      'INSERT INTO users (openid, nickname, phone, avatar, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(openid, nickname, phone, '', nowIso());
    user = await db.prepare('SELECT * FROM users WHERE openid = ?').get(openid);
  } else if (phone && !user.phone) {
    await db.prepare('UPDATE users SET phone = ?, nickname = ? WHERE id = ?').run(phone, nickname, user.id);
    user = await db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }
  const token = await createSession('customer', user.id);
  clearLoginFailures(req);
  res.json({
    token,
    user,
    simulated: true,
    note: '当前为模拟登录，未接入微信 AppID、手机号授权和订阅消息。',
  });
}));

app.get('/api/me', requireCustomer, wrap(async (req, res) => {
  const favorites = await db
    .prepare(
      `SELECT t.* FROM favorite_technicians f
       JOIN technicians t ON t.id = f.technician_id
       WHERE f.user_id = ? ORDER BY t.sort_order, t.id`
    )
    .all(req.user.id);
  res.json({ user: req.user, favorites, simulated_login: true });
}));

app.put('/api/me/phone', requireCustomer, wrap(async (req, res) => {
  const phone = String(req.body.phone || '').trim();
  if (!/^1\d{10}$/.test(phone)) return res.status(400).json({ error: '请填写11位手机号' });
  await db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(phone, req.user.id);
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user });
}));

app.post('/api/me/favorites', requireCustomer, wrap(async (req, res) => {
  const technicianId = Number(req.body.technician_id);
  const technician = await db
    .prepare('SELECT * FROM technicians WHERE id = ? AND store_id = ? AND enabled = 1')
    .get(technicianId, await storeId());
  if (!technician) return res.status(404).json({ error: '美甲师不存在' });
  await db.prepare(
    'INSERT INTO favorite_technicians (user_id, technician_id) VALUES (?, ?) ON CONFLICT DO NOTHING'
  ).run(req.user.id, technicianId);
  res.json({ ok: true });
}));

app.delete('/api/me/favorites/:id', requireCustomer, wrap(async (req, res) => {
  await db.prepare('DELETE FROM favorite_technicians WHERE user_id = ? AND technician_id = ?').run(
    req.user.id,
    Number(req.params.id)
  );
  res.json({ ok: true });
}));

app.post('/api/appointments', requireCustomer, wrap(async (req, res) => {
  const technicianId = req.body.technician_id;
  if (!technicianId) {
    return res.status(400).json({ error: '请选择美甲师', code: 'technician_required' });
  }
  const sid = await storeId();
  const service = await db
    .prepare('SELECT * FROM services WHERE id = ? AND store_id = ? AND enabled = 1')
    .get(Number(req.body.service_id), sid);
  if (!service) return res.status(404).json({ error: '服务不存在' });
  const date = String(req.body.date || '');
  const startTime = String(req.body.start_time || '');
  if (!isDate(date) || !isTime(startTime)) return res.status(400).json({ error: '请选择有效的预约日期和时间' });

  const check = await inspectStart({
    storeId: sid,
    date,
    startTime,
    durationMinutes: service.duration_minutes,
    technicianId: Number(technicianId),
  });
  if (!check.ok) {
    const payload = { error: check.error, code: check.code };
    if (check.code === 'technician_busy') {
      payload.technician_free_starts = await technicianFreeStarts({
        storeId: sid,
        date,
        durationMinutes: service.duration_minutes,
        technicianId: Number(technicianId),
      });
    }
    return res.status(409).json(payload);
  }

  const created = nowIso();
  const result = await db
    .prepare(
      `INSERT INTO appointments
        (store_id, user_id, technician_id, service_id, date, start_time, end_time, duration_minutes, price_cents, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    )
    .run(
      sid,
      req.user.id,
      Number(technicianId),
      service.id,
      date,
      startTime,
      check.end_time,
      service.duration_minutes,
      service.price_cents,
      created,
      created
    );
  const row = await db.prepare('SELECT * FROM appointments WHERE id = ?').get(result.lastInsertRowid);
  res.json({ item: await appointmentView(row), pay_in_store: true });
}));

app.get('/api/appointments', requireCustomer, wrap(async (req, res) => {
  const rows = await db
    .prepare('SELECT * FROM appointments WHERE user_id = ? ORDER BY date DESC, start_time DESC, id DESC')
    .all(req.user.id);
  const items = [];
  for (const row of rows) items.push(await appointmentView(row));
  res.json({ items });
}));

app.get('/api/appointments/:id', requireCustomer, wrap(async (req, res) => {
  const row = await db
    .prepare('SELECT * FROM appointments WHERE id = ? AND user_id = ?')
    .get(Number(req.params.id), req.user.id);
  if (!row) return res.status(404).json({ error: '预约不存在' });
  res.json({ item: await appointmentView(row) });
}));

app.post('/api/appointments/:id/cancel', requireCustomer, wrap(async (req, res) => {
  const row = await db
    .prepare('SELECT * FROM appointments WHERE id = ? AND user_id = ?')
    .get(Number(req.params.id), req.user.id);
  if (!row) return res.status(404).json({ error: '预约不存在' });
  if (!['pending', 'confirmed'].includes(row.status)) {
    return res.status(400).json({ error: '当前状态不能取消' });
  }
  await db.prepare(
    `UPDATE appointments SET status = 'cancelled', cancelled_by = 'customer', cancel_reason = ?, updated_at = ? WHERE id = ?`
  ).run(String(req.body.reason || '顾客取消'), nowIso(), row.id);
  const updated = await db.prepare('SELECT * FROM appointments WHERE id = ?').get(row.id);
  res.json({ item: await appointmentView(updated) });
}));

app.get('/api/admin/setup-status', wrap(async (req, res) => {
  const admin = await db.prepare('SELECT id FROM admin_users LIMIT 1').get();
  res.json({ needs_setup: !admin });
}));

app.post('/api/admin/setup', wrap(async (req, res) => {
  const existing = await db.prepare('SELECT id FROM admin_users LIMIT 1').get();
  if (existing) return res.status(400).json({ error: '管理员已设置' });
  const username = String(req.body.username || 'admin').trim() || 'admin';
  const password = String(req.body.password || '');
  if (password.length < 8) return res.status(400).json({ error: '密码至少 8 位' });
  await db.prepare('INSERT INTO admin_users (username, password_hash) VALUES (?, ?)').run(
    username,
    hashPassword(password)
  );
  const admin = await db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username);
  const token = await createSession('admin', admin.id);
  res.json({ token, username: admin.username });
}));

app.post('/api/admin/login', wrap(async (req, res) => {
  if (tooManyLogins(req)) return res.status(429).json({ error: '尝试次数过多，请稍后再试' });
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const admin = await db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username);
  if (!admin || !verifyPassword(password, admin.password_hash)) {
    recordLoginFailure(req);
    return res.status(401).json({ error: '账号或密码错误' });
  }
  clearLoginFailures(req);
  const token = await createSession('admin', admin.id);
  res.json({ token, username: admin.username });
}));

app.post('/api/admin/logout', requireAdmin, wrap(async (req, res) => {
  await deleteSession(req);
  res.json({ ok: true });
}));

app.get('/api/admin/me', requireAdmin, wrap(async (req, res) => {
  const admin = await db.prepare('SELECT id, username FROM admin_users WHERE id = ?').get(req.adminId);
  res.json({ admin });
}));

app.post('/api/admin/upload', requireAdmin, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: '请选择图片' });
  const ext = path.extname(req.file.originalname || '').toLowerCase() || '.png';
  const filename = `${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`;
  fs.renameSync(req.file.path, path.join(UPLOAD_DIR, filename));
  res.json({ url: `/uploads/${filename}` });
});

function crudList(table, order = 'sort_order, id') {
  return wrap(async (req, res) => {
    const rows = await db.prepare(`SELECT * FROM ${table} WHERE store_id = ? ORDER BY ${order}`).all(await storeId());
    res.json({ items: rows });
  });
}

app.get('/api/admin/banners', requireAdmin, crudList('banners'));
app.post('/api/admin/banners', requireAdmin, wrap(async (req, res) => {
  const created = nowIso();
  const result = await db
    .prepare(
      'INSERT INTO banners (store_id, image_url, title, sort_order, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(
      await storeId(),
      String(req.body.image_url || ''),
      String(req.body.title || ''),
      Number(req.body.sort_order || 0),
      parseEnabled(req.body.enabled, 1),
      created
    );
  res.json({ item: await db.prepare('SELECT * FROM banners WHERE id = ?').get(result.lastInsertRowid) });
}));
app.put('/api/admin/banners/:id', requireAdmin, wrap(async (req, res) => {
  const row = await db.prepare('SELECT * FROM banners WHERE id = ? AND store_id = ?').get(Number(req.params.id), await storeId());
  if (!row) return res.status(404).json({ error: '轮播图不存在' });
  await db.prepare('UPDATE banners SET image_url = ?, title = ?, sort_order = ?, enabled = ? WHERE id = ?').run(
    String(req.body.image_url ?? row.image_url),
    String(req.body.title ?? row.title),
    Number(req.body.sort_order ?? row.sort_order),
    parseEnabled(req.body.enabled, row.enabled),
    row.id
  );
  res.json({ item: await db.prepare('SELECT * FROM banners WHERE id = ?').get(row.id) });
}));
app.delete('/api/admin/banners/:id', requireAdmin, wrap(async (req, res) => {
  await db.prepare('DELETE FROM banners WHERE id = ? AND store_id = ?').run(Number(req.params.id), await storeId());
  res.json({ ok: true });
}));

app.get('/api/admin/categories', requireAdmin, crudList('service_categories'));
app.post('/api/admin/categories', requireAdmin, wrap(async (req, res) => {
  const result = await db
    .prepare('INSERT INTO service_categories (store_id, name, sort_order, enabled) VALUES (?, ?, ?, ?)')
    .run(await storeId(), String(req.body.name || ''), Number(req.body.sort_order || 0), parseEnabled(req.body.enabled, 1));
  res.json({ item: await db.prepare('SELECT * FROM service_categories WHERE id = ?').get(result.lastInsertRowid) });
}));
app.put('/api/admin/categories/:id', requireAdmin, wrap(async (req, res) => {
  const row = await db
    .prepare('SELECT * FROM service_categories WHERE id = ? AND store_id = ?')
    .get(Number(req.params.id), await storeId());
  if (!row) return res.status(404).json({ error: '分类不存在' });
  await db.prepare('UPDATE service_categories SET name = ?, sort_order = ?, enabled = ? WHERE id = ?').run(
    String(req.body.name ?? row.name),
    Number(req.body.sort_order ?? row.sort_order),
    parseEnabled(req.body.enabled, row.enabled),
    row.id
  );
  res.json({ item: await db.prepare('SELECT * FROM service_categories WHERE id = ?').get(row.id) });
}));
app.delete('/api/admin/categories/:id', requireAdmin, wrap(async (req, res) => {
  const used = await db.prepare('SELECT id FROM services WHERE category_id = ? LIMIT 1').get(Number(req.params.id));
  if (used) return res.status(400).json({ error: '该分类下还有服务项目，不能删除' });
  await db.prepare('DELETE FROM service_categories WHERE id = ? AND store_id = ?').run(Number(req.params.id), await storeId());
  res.json({ ok: true });
}));

app.get('/api/admin/services', requireAdmin, wrap(async (req, res) => {
  const rows = await db
    .prepare('SELECT * FROM services WHERE store_id = ? ORDER BY sort_order, id')
    .all(await storeId());
  const items = [];
  for (const row of rows) items.push(await withImages(row));
  res.json({ items });
}));
app.post('/api/admin/services', requireAdmin, wrap(async (req, res) => {
  const result = await db
    .prepare(
      `INSERT INTO services
        (store_id, category_id, name, description, price_cents, duration_minutes, cover_image, is_hot, enabled, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      await storeId(),
      Number(req.body.category_id),
      String(req.body.name || ''),
      String(req.body.description || ''),
      Math.round(Number(req.body.price || 0) * 100),
      Number(req.body.duration_minutes || 30),
      String(req.body.cover_image || ''),
      parseEnabled(req.body.is_hot, 0),
      parseEnabled(req.body.enabled, 1),
      Number(req.body.sort_order || 0)
    );
  const id = result.lastInsertRowid;
  const images = Array.isArray(req.body.images) ? req.body.images : [];
  for (let index = 0; index < images.length; index += 1) {
    await db.prepare('INSERT INTO service_images (service_id, image_url, sort_order) VALUES (?, ?, ?)').run(id, String(images[index]), index + 1);
  }
  res.json({ item: await withImages(await db.prepare('SELECT * FROM services WHERE id = ?').get(id)) });
}));
app.put('/api/admin/services/:id', requireAdmin, wrap(async (req, res) => {
  const row = await db.prepare('SELECT * FROM services WHERE id = ? AND store_id = ?').get(Number(req.params.id), await storeId());
  if (!row) return res.status(404).json({ error: '服务不存在' });
  await db.prepare(
    `UPDATE services SET category_id = ?, name = ?, description = ?, price_cents = ?, duration_minutes = ?,
     cover_image = ?, is_hot = ?, enabled = ?, sort_order = ? WHERE id = ?`
  ).run(
    Number(req.body.category_id ?? row.category_id),
    String(req.body.name ?? row.name),
    String(req.body.description ?? row.description),
    req.body.price === undefined ? row.price_cents : Math.round(Number(req.body.price) * 100),
    Number(req.body.duration_minutes ?? row.duration_minutes),
    String(req.body.cover_image ?? row.cover_image),
    parseEnabled(req.body.is_hot, row.is_hot),
    parseEnabled(req.body.enabled, row.enabled),
    Number(req.body.sort_order ?? row.sort_order),
    row.id
  );
  if (Array.isArray(req.body.images)) {
    await db.prepare('DELETE FROM service_images WHERE service_id = ?').run(row.id);
    for (let index = 0; index < req.body.images.length; index += 1) {
      await db.prepare('INSERT INTO service_images (service_id, image_url, sort_order) VALUES (?, ?, ?)').run(row.id, String(req.body.images[index]), index + 1);
    }
  }
  res.json({ item: await withImages(await db.prepare('SELECT * FROM services WHERE id = ?').get(row.id)) });
}));
app.delete('/api/admin/services/:id', requireAdmin, wrap(async (req, res) => {
  const used = await db.prepare('SELECT id FROM appointments WHERE service_id = ? LIMIT 1').get(Number(req.params.id));
  if (used) {
    await db.prepare('UPDATE services SET enabled = 0 WHERE id = ? AND store_id = ?').run(Number(req.params.id), await storeId());
    return res.json({ ok: true, disabled: true });
  }
  await db.prepare('DELETE FROM service_images WHERE service_id = ?').run(Number(req.params.id));
  await db.prepare('DELETE FROM services WHERE id = ? AND store_id = ?').run(Number(req.params.id), await storeId());
  res.json({ ok: true });
}));

app.get('/api/admin/technicians', requireAdmin, crudList('technicians'));
app.post('/api/admin/technicians', requireAdmin, wrap(async (req, res) => {
  const result = await db
    .prepare(
      'INSERT INTO technicians (store_id, name, avatar, bio, enabled, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(
      await storeId(),
      String(req.body.name || ''),
      String(req.body.avatar || ''),
      String(req.body.bio || ''),
      parseEnabled(req.body.enabled, 1),
      Number(req.body.sort_order || 0)
    );
  res.json({ item: await db.prepare('SELECT * FROM technicians WHERE id = ?').get(result.lastInsertRowid) });
}));
app.put('/api/admin/technicians/:id', requireAdmin, wrap(async (req, res) => {
  const row = await db.prepare('SELECT * FROM technicians WHERE id = ? AND store_id = ?').get(Number(req.params.id), await storeId());
  if (!row) return res.status(404).json({ error: '美甲师不存在' });
  await db.prepare('UPDATE technicians SET name = ?, avatar = ?, bio = ?, enabled = ?, sort_order = ? WHERE id = ?').run(
    String(req.body.name ?? row.name),
    String(req.body.avatar ?? row.avatar),
    String(req.body.bio ?? row.bio),
    parseEnabled(req.body.enabled, row.enabled),
    Number(req.body.sort_order ?? row.sort_order),
    row.id
  );
  res.json({ item: await db.prepare('SELECT * FROM technicians WHERE id = ?').get(row.id) });
}));
app.delete('/api/admin/technicians/:id', requireAdmin, wrap(async (req, res) => {
  const used = await db.prepare('SELECT id FROM appointments WHERE technician_id = ? LIMIT 1').get(Number(req.params.id));
  if (used) {
    await db.prepare('UPDATE technicians SET enabled = 0 WHERE id = ? AND store_id = ?').run(Number(req.params.id), await storeId());
    return res.json({ ok: true, disabled: true });
  }
  await db.prepare('DELETE FROM favorite_technicians WHERE technician_id = ?').run(Number(req.params.id));
  await db.prepare('DELETE FROM technicians WHERE id = ? AND store_id = ?').run(Number(req.params.id), await storeId());
  res.json({ ok: true });
}));

app.get('/api/admin/settings', requireAdmin, wrap(async (req, res) => {
  const sid = await storeId();
  const settings = await db.prepare('SELECT * FROM business_settings WHERE store_id = ?').get(sid);
  const hours = await db
    .prepare('SELECT * FROM business_hours WHERE store_id = ? ORDER BY weekday')
    .all(sid);
  const holidays = await db.prepare('SELECT * FROM holidays WHERE store_id = ? ORDER BY date').all(sid);
  res.json({ settings, hours, holidays });
}));

app.put('/api/admin/settings', requireAdmin, wrap(async (req, res) => {
  const slotMinutes = Number(req.body.slot_minutes);
  const capacity = Number(req.body.capacity_per_slot);
  if (![15, 30, 60].includes(slotMinutes)) return res.status(400).json({ error: '时段长度只能是 15、30 或 60 分钟' });
  if (!Number.isInteger(capacity) || capacity < 1) return res.status(400).json({ error: '每个时段可接待人数至少为 1' });
  const sid = await storeId();
  await db.prepare('UPDATE business_settings SET slot_minutes = ?, capacity_per_slot = ? WHERE store_id = ?').run(
    slotMinutes,
    capacity,
    sid
  );
  if (Array.isArray(req.body.hours)) {
    for (const item of req.body.hours) {
      await db.prepare(
        `INSERT INTO business_hours (store_id, weekday, open_time, close_time, is_closed)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(store_id, weekday) DO UPDATE SET open_time = excluded.open_time, close_time = excluded.close_time, is_closed = excluded.is_closed`
      ).run(
        sid,
        Number(item.weekday),
        String(item.open_time || '10:00'),
        String(item.close_time || '20:00'),
        parseEnabled(item.is_closed, 0)
      );
    }
  }
  res.json({ ok: true });
}));

app.post('/api/admin/holidays', requireAdmin, wrap(async (req, res) => {
  const date = String(req.body.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: '请填写休息日期' });
  try {
    const result = await db
      .prepare('INSERT INTO holidays (store_id, date, reason) VALUES (?, ?, ?)')
      .run(await storeId(), date, String(req.body.reason || '休息'));
    res.json({ item: await db.prepare('SELECT * FROM holidays WHERE id = ?').get(result.lastInsertRowid) });
  } catch (err) {
    res.status(400).json({ error: '该日期已设为休息' });
  }
}));

app.delete('/api/admin/holidays/:id', requireAdmin, wrap(async (req, res) => {
  await db.prepare('DELETE FROM holidays WHERE id = ? AND store_id = ?').run(Number(req.params.id), await storeId());
  res.json({ ok: true });
}));

app.get('/api/admin/appointments', requireAdmin, wrap(async (req, res) => {
  const params = [await storeId()];
  let sql = 'SELECT * FROM appointments WHERE store_id = $1';
  if (req.query.date) {
    params.push(String(req.query.date));
    sql += ` AND date = $${params.length}`;
  }
  if (req.query.status) {
    params.push(String(req.query.status));
    sql += ` AND status = $${params.length}`;
  }
  sql += ' ORDER BY date DESC, start_time DESC, id DESC';
  const rows = await require('./db').query(sql, params);
  const items = [];
  for (const row of rows) items.push(await appointmentView(row));
  res.json({ items });
}));

async function loadAdminAppointment(req, res) {
  const row = await db
    .prepare('SELECT * FROM appointments WHERE id = ? AND store_id = ?')
    .get(Number(req.params.id), await storeId());
  if (!row) {
    res.status(404).json({ error: '预约不存在' });
    return null;
  }
  return row;
}

app.post('/api/admin/appointments/:id/confirm', requireAdmin, wrap(async (req, res) => {
  const row = await loadAdminAppointment(req, res);
  if (!row) return;
  if (row.status !== 'pending') return res.status(400).json({ error: '只有待确认预约可以确认' });
  await db.prepare(`UPDATE appointments SET status = 'confirmed', updated_at = ? WHERE id = ?`).run(nowIso(), row.id);
  res.json({ item: await appointmentView(await db.prepare('SELECT * FROM appointments WHERE id = ?').get(row.id)) });
}));

app.post('/api/admin/appointments/:id/complete', requireAdmin, wrap(async (req, res) => {
  const row = await loadAdminAppointment(req, res);
  if (!row) return;
  if (!['pending', 'confirmed'].includes(row.status)) return res.status(400).json({ error: '当前状态不能标记完成' });
  await db.prepare(`UPDATE appointments SET status = 'completed', updated_at = ? WHERE id = ?`).run(nowIso(), row.id);
  res.json({ item: await appointmentView(await db.prepare('SELECT * FROM appointments WHERE id = ?').get(row.id)) });
}));

app.post('/api/admin/appointments/:id/no-show', requireAdmin, wrap(async (req, res) => {
  const row = await loadAdminAppointment(req, res);
  if (!row) return;
  if (!['pending', 'confirmed'].includes(row.status)) return res.status(400).json({ error: '当前状态不能标记爽约' });
  await db.prepare(`UPDATE appointments SET status = 'no_show', updated_at = ? WHERE id = ?`).run(nowIso(), row.id);
  res.json({ item: await appointmentView(await db.prepare('SELECT * FROM appointments WHERE id = ?').get(row.id)) });
}));

app.post('/api/admin/appointments/:id/cancel', requireAdmin, wrap(async (req, res) => {
  const row = await loadAdminAppointment(req, res);
  if (!row) return;
  if (!['pending', 'confirmed'].includes(row.status)) return res.status(400).json({ error: '当前状态不能取消' });
  await db.prepare(
    `UPDATE appointments SET status = 'cancelled', cancelled_by = 'staff', cancel_reason = ?, updated_at = ? WHERE id = ?`
  ).run(String(req.body.reason || '店员取消'), nowIso(), row.id);
  res.json({ item: await appointmentView(await db.prepare('SELECT * FROM appointments WHERE id = ?').get(row.id)) });
}));

app.post('/api/admin/appointments/:id/reschedule', requireAdmin, wrap(async (req, res) => {
  const row = await loadAdminAppointment(req, res);
  if (!row) return;
  if (!['pending', 'confirmed'].includes(row.status)) return res.status(400).json({ error: '当前状态不能改期' });
  const date = String(req.body.date || row.date);
  const startTime = String(req.body.start_time || '');
  const technicianId = Number(req.body.technician_id || row.technician_id);
  if (!isDate(date) || !isTime(startTime)) return res.status(400).json({ error: '请选择有效的预约日期和时间' });
  const service = await db.prepare('SELECT * FROM services WHERE id = ?').get(row.service_id);
  const sid = await storeId();
  const check = await inspectStart({
    storeId: sid,
    date,
    startTime,
    durationMinutes: service.duration_minutes,
    technicianId,
    excludeAppointmentId: row.id,
  });
  if (!check.ok) {
    const payload = { error: check.error, code: check.code };
    if (check.code === 'technician_busy') {
      payload.technician_free_starts = await technicianFreeStarts({
        storeId: sid,
        date,
        durationMinutes: service.duration_minutes,
        technicianId,
        excludeAppointmentId: row.id,
      });
    }
    return res.status(409).json(payload);
  }
  await db.prepare(
    `UPDATE appointments SET date = ?, start_time = ?, end_time = ?, technician_id = ?, updated_at = ? WHERE id = ?`
  ).run(date, startTime, check.end_time, technicianId, nowIso(), row.id);
  res.json({ item: await appointmentView(await db.prepare('SELECT * FROM appointments WHERE id = ?').get(row.id)) });
}));

app.get('/api/admin/stats', requireAdmin, wrap(async (req, res) => {
  const sid = await storeId();
  const daily = await db
    .prepare(
      `SELECT date, COUNT(*) AS total,
              SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
              SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
       FROM appointments WHERE store_id = ?
       GROUP BY date ORDER BY date DESC LIMIT 30`
    )
    .all(sid);
  const popular = await db
    .prepare(
      `SELECT s.id, s.name, COUNT(*) AS total
       FROM appointments a JOIN services s ON s.id = a.service_id
       WHERE a.store_id = ? AND a.status != 'cancelled'
       GROUP BY s.id, s.name
       ORDER BY total DESC, s.id
       LIMIT 10`
    )
    .all(sid);
  res.json({
    daily: daily.map((row) => ({
      ...row,
      total: Number(row.total),
      cancelled: Number(row.cancelled),
      completed: Number(row.completed),
    })),
    popular: popular.map((row) => ({ ...row, total: Number(row.total) })),
  });
}));

app.get('/', (req, res) => {
  res.redirect('/admin/');
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: '服务器错误' });
});

async function start() {
  await ready();
  await seed();
  app.listen(PORT, () => {
    console.log(`nail-salon listening on http://127.0.0.1:${PORT}`);
    console.log(`admin: http://127.0.0.1:${PORT}/admin/`);
  });
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
