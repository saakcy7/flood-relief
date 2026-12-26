const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');

let s, coord, vol1, vol2;
before(async () => {
  s = await start();
  [coord, vol1, vol2] = await Promise.all([s.as('coord'), s.as('vol1'), s.as('vol2')]);
  await coord.post('/items', { name: 'Rice', unit: 'kg' });
  await coord.post('/warehouses', { name: 'Depot', district: 'Dhanusha' });
  await coord.post('/stock/receipts', { warehouseId: 1, itemId: 1, quantity: 100 });
});
after(() => s.stop());

const household = (over = {}) => ({ headName: 'Test Family', district: 'Dhanusha', ward: 3, members: 5, needs: [{ itemId: 1, quantity: 30 }], ...over });
const deliver = (householdId, quantity) => ({ householdId, warehouseId: 1, volunteerId: 2, items: [{ itemId: 1, quantity }] });
const stockNow = async () => (await coord.get('/stock')).body[0].quantity;
const add = async (over) => (await coord.post('/households', household(over))).body.id;

test('wrong password, unknown user and missing session are rejected', async () => {
  const c = s.client();
  assert.equal((await c.login('coord', 'wrong-password')).status, 401);
  assert.equal((await c.login('nobody', 'wrong-password')).status, 401);
  assert.equal((await c.get('/dashboard')).status, 401);
});

test('repeated failed logins are slowed down', async () => {
  const c = s.client();
  for (let i = 0; i < 5; i++) await c.login('vol2', 'bad-guess');
  assert.equal((await c.login('vol2')).status, 429);
});

test('volunteers cannot use coordinator functions', async () => {
  for (const p of ['/dashboard', '/households', '/stock', '/ledger', '/lookups']) assert.equal((await vol1.get(p)).status, 403, p);
  assert.equal((await vol1.post('/households', household())).status, 403);
});

test('non-JSON posts are refused', async () => {
  const res = await fetch(s.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1' });
  assert.equal(res.status, 415);
});

test('duplicate household entries are caught', async () => {
  assert.equal((await coord.post('/households', household({ phone: '9800000001' }))).status, 201);
  const samePhone = await coord.post('/households', household({ headName: 'Other', phone: '+977 980-000-0001' }));
  assert.equal(samePhone.status, 409);
  const sameName = await coord.post('/households', household({ headName: '  test   FAMILY ', district: 'dhanusha' }));
  assert.equal(sameName.status, 409);
  assert.equal(sameName.body.canConfirm, true);
  assert.equal((await coord.post('/households', household({ confirmNotDuplicate: true }))).status, 201);
});

test('Nepali names that differ only by vowel signs are different households', async () => {
  assert.equal((await coord.post('/households', household({ headName: 'राम', ward: 9 }))).status, 201);
  assert.equal((await coord.post('/households', household({ headName: 'रमा', ward: 9 }))).status, 201);
});

test('bad input is rejected', async () => {
  for (const bad of [{ members: 0 }, { ward: -1 }, { needs: [] }, { needs: [{ itemId: 1, quantity: -5 }] },
    { needs: [{ itemId: 1, quantity: 1.5 }] }, { headName: '' }, { needs: [{ itemId: 99, quantity: 1 }] }]) {
    assert.equal((await coord.post('/households', household({ headName: 'Bad', ...bad }))).status, 400, JSON.stringify(bad));
  }
});

test('stock never goes negative and a failed assignment changes nothing', async () => {
  const id = await add({ headName: 'Big Need', needs: [{ itemId: 1, quantity: 500 }] });
  const before = await stockNow();
  const deliveries = (await coord.get('/deliveries')).body.length;
  assert.equal((await coord.post('/deliveries', deliver(id, before + 1))).status, 409);
  assert.equal(await stockNow(), before);
  assert.equal((await coord.get('/deliveries')).body.length, deliveries);
});

test('concurrent assignments cannot send the same aid twice', async () => {
  const id = await add({ headName: 'Race Family' });
  const before = await stockNow();
  const results = await Promise.all(Array.from({ length: 8 }, () => coord.post('/deliveries', deliver(id, 30))));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(await stockNow(), before - 30);
});

test('delivery flow updates ledger, household and dashboard; only the assignee may confirm, once', async () => {
  const id = await add({ headName: 'Flow Family', district: 'Sarlahi', needs: [{ itemId: 1, quantity: 10 }] });
  const d = (await coord.post('/deliveries', deliver(id, 10))).body.id;
  assert.equal((await vol2.post(`/deliveries/${d}/confirm`)).status, 404);
  const results = await Promise.all([vol1.post(`/deliveries/${d}/confirm`), vol1.post(`/deliveries/${d}/confirm`)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const h = (await coord.get('/households')).body.find((x) => x.id === id);
  assert.equal(h.needs[0].delivered, 10);
  const row = (await coord.get('/dashboard')).body.unmet.find((r) => r.district === 'Sarlahi');
  assert.equal(row.unmet, 0);
  const events = (await coord.get('/ledger')).body.filter((l) => l.delivery_id === d).map((l) => l.kind).sort();
  assert.deepEqual(events, ['delivered', 'dispatch']);
});

test('cancelling returns the stock', async () => {
  const id = await add({ headName: 'Cancel Family', needs: [{ itemId: 1, quantity: 5 }] });
  const before = await stockNow();
  const d = (await coord.post('/deliveries', deliver(id, 5))).body.id;
  assert.equal((await coord.post(`/deliveries/${d}/cancel`)).status, 200);
  assert.equal(await stockNow(), before);
  assert.equal((await coord.post(`/deliveries/${d}/cancel`)).status, 409);
});

test('a stale edit of household needs is refused', async () => {
  const id = await add({ headName: 'Edit Family' });
  const edit = (quantity) => coord.put(`/households/${id}/needs`, { version: 1, needs: [{ itemId: 1, quantity }] });
  assert.equal((await edit(10)).status, 200);
  assert.equal((await edit(20)).status, 409);
});
