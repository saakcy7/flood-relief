const crypto = require('node:crypto');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth');

// Runs against in-memory PGlite, or a real (empty, disposable) server via TEST_DATABASE_URL.
async function start() {
  const url = process.env.TEST_DATABASE_URL || '';
  const db = await openDb({ url });
  if (url) await db.query('TRUNCATE ledger, delivery_items, deliveries, stock, needs, households, warehouses, items, sessions, users RESTART IDENTITY CASCADE');
  const password = crypto.randomBytes(12).toString('hex');
  const hash = await hashPassword(password);
  for (const [u, role] of [['coord', 'coordinator'], ['vol1', 'volunteer'], ['vol2', 'volunteer']])
    await db.query('INSERT INTO users (username, full_name, password_hash, role) VALUES ($1,$1,$2,$3)', [u, hash, role]);
  const server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  function client() {
    let cookie = '';
    const call = async (method, path, body) => {
      const res = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', cookie },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b), put: (p, b) => call('PUT', p, b),
      login: (username, pw = password) => call('POST', '/login', { username, password: pw }) };
  }
  const as = async (name) => { const c = client(); await c.login(name); return c; };
  return { db, client, as, base, stop: async () => { server.closeAllConnections(); server.close(); await db.close(); } };
}
module.exports = { start };
