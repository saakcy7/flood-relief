// One interface over two PostgreSQL engines:
//   DATABASE_URL set   -> managed PostgreSQL (production)
//   DATABASE_URL unset -> PGlite, PostgreSQL embedded in Node (development, tests)
const fs = require('node:fs');
const path = require('node:path');
const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

async function openDb({ url = process.env.DATABASE_URL, dataDir } = {}) {
  if (url) {
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: url });
    pool.on('error', (e) => console.error('database connection error:', e.message));
    await pool.query(schema);
    return {
      query: async (sql, params) => (await pool.query(sql, params)).rows,
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const out = await fn(async (sql, params) => (await client.query(sql, params)).rows);
          await client.query('COMMIT');
          return out;
        } catch (e) {
          await client.query('ROLLBACK');
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  const { PGlite } = require('@electric-sql/pglite');
  const db = new PGlite(dataDir);
  await db.exec(schema);
  return {
    query: async (sql, params) => (await db.query(sql, params)).rows,
    tx: (fn) => db.transaction((t) => fn(async (sql, params) => (await t.query(sql, params)).rows)),
    close: () => db.close(),
  };
}
module.exports = { openDb };
