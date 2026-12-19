const crypto = require('crypto');
const { db, nowIso } = require('./db');

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const check = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, 'hex');
  if (expected.length !== check.length) return false;
  return crypto.timingSafeEqual(expected, check);
}

async function createSession(role, subjectId) {
  const token = crypto.randomBytes(24).toString('hex');
  await db.prepare(
    'INSERT INTO sessions (token, role, subject_id, created_at) VALUES (?, ?, ?, ?)'
  ).run(token, role, subjectId, nowIso());
  return token;
}

function readToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return '';
}

async function getSession(req) {
  const token = readToken(req);
  if (!token) return null;
  return (await db.prepare('SELECT * FROM sessions WHERE token = ?').get(token)) || null;
}

async function requireAdmin(req, res, next) {
  try {
    const session = await getSession(req);
    if (!session || session.role !== 'admin') {
      return res.status(401).json({ error: '请先登录管理后台' });
    }
    req.adminId = session.subject_id;
    next();
  } catch (err) {
    next(err);
  }
}

async function requireCustomer(req, res, next) {
  try {
    const session = await getSession(req);
    if (!session || session.role !== 'customer') {
      return res.status(401).json({ error: '请先登录' });
    }
    const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(session.subject_id);
    if (!user) return res.status(401).json({ error: '请先登录' });
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  requireAdmin,
  requireCustomer,
};
