const fs = require('fs');
const path = require('path');
const pg = require('pg');

const databaseUrl = process.env.DATABASE_URL?.trim() ?? '';
const published = (process.env.CURSOR_APP_ID?.trim() ?? '') !== '';
const cache = globalThis;

function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

async function query(text, params = []) {
  if (databaseUrl !== '') {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    return (await cache.dbPool.query(text, params)).rows;
  }
  const building =
    process.env.npm_lifecycle_event === 'build' || process.env.NEXT_PHASE === 'phase-production-build';
  if (published && !building) {
    throw new Error('DATABASE_URL is not set: declare the database in cursor-app.json and publish again');
  }
  cache.dbLocal ??= startLocal().catch((error) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return (await (await cache.dbLocal).query(text, params)).rows;
}

async function startLocal() {
  const { PGlite } = await import('@electric-sql/pglite');
  const dataDir = process.env.NODE_ENV === 'production' ? undefined : path.join(process.cwd(), '.pglite');
  const db = new PGlite(dataDir);
  try {
    await db.exec('create table if not exists schema_migrations (name text primary key)');
    const done = new Set((await db.query('select name from schema_migrations')).rows.map((r) => r.name));
    const dir = path.join(process.cwd(), 'migrations');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort() : [];
    for (const file of files.filter((f) => !done.has(f))) {
      const migration = fs.readFileSync(path.join(dir, file), 'utf8');
      await db.transaction(async (tx) => {
        await tx.exec(migration);
        await tx.query('insert into schema_migrations (name) values ($1)', [file]);
      });
    }
    return db;
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}

const db = {
  prepare(sql) {
    const converted = toPg(sql);
    return {
      async get(...params) {
        const rows = await query(converted, params);
        return rows[0];
      },
      async all(...params) {
        return query(converted, params);
      },
      async run(...params) {
        let text = converted;
        if (/^\s*INSERT/i.test(sql) && !/RETURNING/i.test(sql)) text += ' RETURNING *';
        const rows = await query(text, params);
        return { lastInsertRowid: rows[0] && rows[0].id, row: rows[0], changes: rows.length };
      },
    };
  },
};

function nowIso() {
  return new Date().toISOString();
}

async function getStore() {
  return db.prepare('SELECT * FROM stores ORDER BY id LIMIT 1').get();
}

async function ready() {
  await query('select 1');
}

module.exports = { db, nowIso, getStore, ready, query };
