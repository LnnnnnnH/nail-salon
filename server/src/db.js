const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.NAIL_DB || path.join(DATA_DIR, 'nail.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON');
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

function nowIso() {
  return new Date().toISOString();
}

function getStore() {
  return db.prepare('SELECT * FROM stores ORDER BY id LIMIT 1').get();
}

module.exports = { db, DB_PATH, nowIso, getStore };
