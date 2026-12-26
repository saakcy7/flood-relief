// Demo data for local use only. The demo passwords are public: never seed a live site.
const path = require('node:path');
const { openDb } = require('../src/db');
const { hashPassword } = require('../src/auth');

(async () => {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed in production');
  const db = await openDb({ dataDir: process.env.DATA_DIR || path.join(__dirname, '..', 'data') });
  const [{ n }] = await db.query('SELECT COUNT(*)::int AS n FROM users');
  if (n) { console.log('Database already has data; nothing to do.'); return db.close(); }
  const user = async (u, name, role, pw) => db.query(
    'INSERT INTO users (username, full_name, password_hash, role) VALUES ($1,$2,$3,$4)', [u, name, await hashPassword(pw), role]);
  await user('coordinator', 'Demo Coordinator', 'coordinator', 'demo-coord-123');
  await user('volunteer1', 'Demo Volunteer One', 'volunteer', 'demo-vol-123');
  await user('volunteer2', 'Demo Volunteer Two', 'volunteer', 'demo-vol-123');
  for (const [name, unit] of [['Rice', 'kg'], ['Drinking water', 'litres'], ['Tarpaulin', 'pieces'], ['Blanket', 'pieces']])
    await db.query('INSERT INTO items (name, unit) VALUES ($1,$2)', [name, unit]);
  await db.query(`INSERT INTO warehouses (name, district) VALUES ('Janakpur Depot','Dhanusha'), ('Gaur Depot','Rautahat')`);
  for (const [w, i, qty] of [[1,1,500],[1,2,800],[1,3,40],[2,1,200],[2,4,60]]) {
    await db.query('INSERT INTO stock VALUES ($1,$2,$3)', [w, i, qty]);
    await db.query(`INSERT INTO ledger (kind, warehouse_id, item_id, quantity, user_id) VALUES ('receipt',$1,$2,$3,1)`, [w, i, qty]);
  }
  const homes = [['Sample Household A','Dhanusha',3,5,[[1,25],[2,40],[3,1]]], ['Sample Household B','Dhanusha',4,7,[[1,35],[3,2]]],
    ['Sample Household C','Rautahat',2,4,[[1,20],[4,4]]], ['Sample Household D','Sarlahi',6,3,[[2,30],[4,3]]]];
  for (const [name, district, ward, members, needs] of homes) {
    const [h] = await db.query(`INSERT INTO households (head_name, name_key, district, ward, members) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [name, name.toLowerCase().replace(/ /g, ''), district, ward, members]);
    for (const [i, qty] of needs) await db.query('INSERT INTO needs VALUES ($1,$2,$3)', [h.id, i, qty]);
  }
  console.log('Seeded. Logins: coordinator / demo-coord-123, volunteer1 / demo-vol-123');
  await db.close();
})();
