const { db, nowIso, getStore } = require('./db');
const { hashPassword } = require('./auth');

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'NailSalon2026';

function seed() {
  if (getStore()) {
    const admin = db.prepare('SELECT id FROM admin_users WHERE username = ?').get(ADMIN_USERNAME);
    if (!admin) {
      db.prepare('INSERT INTO admin_users (username, password_hash) VALUES (?, ?)').run(
        ADMIN_USERNAME,
        hashPassword(ADMIN_PASSWORD)
      );
    }
    return { seeded: false };
  }

  const created = nowIso();
  db.prepare('INSERT INTO stores (id, name, created_at) VALUES (1, ?, ?)').run('指尖花园美甲', created);

  db.prepare(
    'INSERT INTO business_settings (store_id, slot_minutes, capacity_per_slot) VALUES (1, 30, 2)'
  ).run();

  const hours = db.prepare(
    'INSERT INTO business_hours (store_id, weekday, open_time, close_time, is_closed) VALUES (1, ?, ?, ?, 0)'
  );
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    hours.run(weekday, '10:00', '20:00');
  }

  const banner = db.prepare(
    'INSERT INTO banners (store_id, image_url, title, sort_order, enabled, created_at) VALUES (1, ?, ?, ?, 1, ?)'
  );
  banner.run('/static/banner1.png', '春季新款上新', 1, created);
  banner.run('/static/banner2.png', '到店即做精致美甲', 2, created);
  banner.run('/static/banner3.png', '护理套餐限时推荐', 3, created);

  const cat = db.prepare(
    'INSERT INTO service_categories (store_id, name, sort_order, enabled) VALUES (1, ?, ?, 1)'
  );
  cat.run('单色美甲', 1);
  cat.run('款式美甲', 2);
  cat.run('护理延长', 3);

  const svc = db.prepare(
    `INSERT INTO services
      (store_id, category_id, name, description, price_cents, duration_minutes, cover_image, is_hot, enabled, sort_order)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  svc.run(1, '经典单色', '纯色甲油胶，干净日常。', 12800, 60, '/static/svc-nude.png', 1, 1);
  svc.run(1, '显白红色', '正红单色，适合日常与约会。', 13800, 60, '/static/svc-red.png', 1, 2);
  svc.run(2, '法式美甲', '经典法式白边，含基础修型。', 16800, 90, '/static/svc-french.png', 1, 1);
  svc.run(2, '猫眼款式', '猫眼胶晕染，含简单饰品。', 19800, 90, '/static/svc-cat.png', 0, 2);
  svc.run(3, '手部护理', '修型、去死皮与护手霜护理。', 8800, 30, '/static/svc-care.png', 0, 1);
  svc.run(3, '延长甲', '甲片延长加单色，含卸甲评估。', 26800, 120, '/static/svc-extend.png', 1, 2);

  const img = db.prepare(
    'INSERT INTO service_images (service_id, image_url, sort_order) VALUES (?, ?, ?)'
  );
  img.run(1, '/static/work1.png', 1);
  img.run(1, '/static/work2.png', 2);
  img.run(3, '/static/work2.png', 1);
  img.run(3, '/static/work3.png', 2);
  img.run(4, '/static/work1.png', 1);
  img.run(6, '/static/work3.png', 1);

  const tech = db.prepare(
    'INSERT INTO technicians (store_id, name, avatar, bio, enabled, sort_order) VALUES (1, ?, ?, ?, 1, ?)'
  );
  tech.run('林晓', '/static/tech1.png', '擅长单色与法式，手法细致。', 1);
  tech.run('周宁', '/static/tech2.png', '擅长款式与猫眼，审美干净。', 2);
  tech.run('陈夏', '/static/tech3.png', '擅长护理与延长，沟通耐心。', 3);

  db.prepare('INSERT INTO admin_users (username, password_hash) VALUES (?, ?)').run(
    ADMIN_USERNAME,
    hashPassword(ADMIN_PASSWORD)
  );

  return { seeded: true };
}

if (require.main === module) {
  const result = seed();
  console.log(result.seeded ? 'seeded demo data' : 'database already has a store');
}

module.exports = { seed, ADMIN_USERNAME };
