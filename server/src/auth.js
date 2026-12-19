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
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await db.prepare(
    'INSERT INTO sessions (token, role, subject_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(token, role, subjectId, nowIso(), expires);
  return token;
}

async function deleteSession(req) {
  const token = readToken(req);
  if (!token) return;
  await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function readToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return '';
}

async function getSession(req) {
  const token = readToken(req);
  if (!token) return null;
  const session = await db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!session) return null;
  if (session.expires_at && session.expires_at < nowIso()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return session;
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
  deleteSession,
  requireAdmin,
  requireCustomer,
};
