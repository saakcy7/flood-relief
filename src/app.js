const path = require('node:path');
const express = require('express');
const { hashPassword, checkPassword, sha, newToken } = require('./auth');
const { HttpError, fail, text, int, lines, phone } = require('./validate');

const SESSION_HOURS = 12;

function createApp(db, { secureCookies = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    // Requiring JSON blocks cross-site form posts.
    if (req.method !== 'GET' && !req.is('application/json')) return res.status(415).json({ error: 'Send JSON' });
    next();
  });
  app.use(express.json({ limit: '50kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const cookie = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: secureCookies, path: '/' };

  // ---------- login ----------
  const failures = new Map(); // username+ip -> {count, until}
  app.post('/api/login', async (req, res) => {
    const username = text(req.body?.username, 'Username').toLowerCase();
    const password = text(req.body?.password, 'Password', 200) && req.body.password;
    const key = `${username}|${req.ip}`;
    let f = failures.get(key);
    if (f && f.until < Date.now()) f = undefined;
    if (f && f.count >= 5) fail('Too many failed attempts. Try again in 15 minutes.', 429);
    const [user] = await db.query('SELECT * FROM users WHERE username=$1', [username]);
    if (!user || !(await checkPassword(password, user.password_hash))) {
      failures.set(key, { count: (f?.count || 0) + 1, until: Date.now() + 15 * 60_000 });
      fail('Wrong username or password', 401);
    }
    failures.delete(key);
    const token = newToken();
    await db.query('DELETE FROM sessions WHERE expires_at < now()');
    await db.query(`INSERT INTO sessions VALUES ($1,$2, now() + interval '${SESSION_HOURS} hours')`, [sha(token), user.id]);
    res.cookie('sid', token, { ...cookieOptions, maxAge: SESSION_HOURS * 3_600_000 });
    res.json({ id: user.id, name: user.full_name, role: user.role });
  });

  app.use('/api', async (req, res, next) => {
    const token = cookie(req);
    const [user] = token
      ? await db.query(`SELECT u.id, u.full_name AS name, u.role FROM sessions s JOIN users u ON u.id=s.user_id
                        WHERE s.token_hash=$1 AND s.expires_at > now()`, [sha(token)])
      : [];
    if (!user) return res.status(401).json({ error: 'Please log in' });
    req.user = user;
    next();
  });
  app.get('/api/me', (req, res) => res.json(req.user));
  app.post('/api/logout', async (req, res) => {
    await db.query('DELETE FROM sessions WHERE token_hash=$1', [sha(cookie(req))]);
    res.clearCookie('sid', cookieOptions).json({ ok: true });
  });

  const coordinator = (req, res, next) =>
    req.user.role === 'coordinator' ? next() : res.status(403).json({ error: 'Coordinators only' });

  // ---------- reference data ----------
  app.get('/api/lookups', coordinator, async (req, res) => {
    res.json({
      items: await db.query('SELECT * FROM items ORDER BY name'),
      warehouses: await db.query('SELECT * FROM warehouses ORDER BY name'),
      volunteers: await db.query(`SELECT id, full_name AS name FROM users WHERE role='volunteer' ORDER BY full_name`),
    });
  });
  app.post('/api/items', coordinator, async (req, res) => {
    const [row] = await db.query('INSERT INTO items (name, unit) VALUES ($1,$2) RETURNING *',
      [text(req.body.name, 'Item name'), text(req.body.unit, 'Unit', 20)]);
    res.status(201).json(row);
  });
  app.post('/api/warehouses', coordinator, async (req, res) => {
    const [row] = await db.query('INSERT INTO warehouses (name, district) VALUES ($1,$2) RETURNING *',
      [text(req.body.name, 'Warehouse name'), text(req.body.district, 'District')]);
    res.status(201).json(row);
  });
  app.post('/api/volunteers', coordinator, async (req, res) => {
    const username = text(req.body.username, 'Username', 40).toLowerCase();
    const { password } = req.body;
    if (typeof password !== 'string' || password.length < 8) fail('Password needs at least 8 characters');
    const [row] = await db.query(
      `INSERT INTO users (username, full_name, password_hash, role) VALUES ($1,$2,$3,'volunteer') RETURNING id, full_name AS name`,
      [username, text(req.body.name, 'Name'), await hashPassword(password)]);
    res.status(201).json(row);
  });

  // ---------- households ----------
  const setNeeds = async (q, id, needs) => {
    await q('DELETE FROM needs WHERE household_id=$1', [id]);
    for (const n of needs) await q('INSERT INTO needs VALUES ($1,$2,$3)', [id, n.itemId, n.quantity]);
  };

  app.get('/api/households', coordinator, async (req, res) => {
    const households = await db.query('SELECT * FROM households ORDER BY id DESC');
    const needs = await db.query(`
      SELECT n.household_id, n.item_id, i.name, i.unit, n.quantity,
        COALESCE(SUM(di.quantity) FILTER (WHERE d.status='delivered'),0)::int AS delivered,
        COALESCE(SUM(di.quantity) FILTER (WHERE d.status='assigned'),0)::int AS assigned
      FROM needs n JOIN items i ON i.id=n.item_id
      LEFT JOIN deliveries d ON d.household_id=n.household_id AND d.status<>'cancelled'
      LEFT JOIN delivery_items di ON di.delivery_id=d.id AND di.item_id=n.item_id
      GROUP BY n.household_id, n.item_id, i.name, i.unit, n.quantity ORDER BY i.name`);
    res.json(households.map((h) => ({ ...h, needs: needs.filter((n) => n.household_id === h.id) })));
  });

  app.post('/api/households', coordinator, async (req, res) => {
    const b = req.body;
    const name = text(b.headName, 'Household head');
    const nameKey = name.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
    const tel = phone(b.phone);
    const district = text(b.district, 'District').toLowerCase().replace(/^\p{L}/u, (c) => c.toUpperCase());
    const ward = int(b.ward, 'Ward', 1, 40);
    const members = int(b.members, 'Members', 1, 100);
    const needs = lines(b.needs);
    const row = await db.tx(async (q) => {
      // Serialise registrations for one ward so two clicks cannot both pass the check.
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [`${district}|${ward}`]);
      if (tel) {
        const [same] = await q('SELECT id, head_name FROM households WHERE phone=$1', [tel]);
        if (same) fail(`Phone already registered to household #${same.id} (${same.head_name})`, 409);
      }
      const [similar] = await q('SELECT id FROM households WHERE district=$1 AND ward=$2 AND name_key=$3', [district, ward, nameKey]);
      if (similar && b.confirmNotDuplicate !== true) {
        throw new HttpError(409, `Possible duplicate of household #${similar.id}: same name in the same ward`, { canConfirm: true });
      }
      const [h] = await q(`INSERT INTO households (head_name, name_key, phone, district, ward, members)
                           VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [name, nameKey, tel, district, ward, members]);
      await setNeeds(q, h.id, needs);
      return h;
    });
    res.status(201).json(row);
  });

  // Optimistic locking: the caller sends the version it read.
  app.put('/api/households/:id/needs', coordinator, async (req, res) => {
    const id = int(req.params.id, 'Household', 1, 2e9);
    const version = int(req.body.version, 'Version', 1, 2e9);
    const needs = lines(req.body.needs, 0);
    await db.tx(async (q) => {
      const updated = await q('UPDATE households SET version=version+1 WHERE id=$1 AND version=$2 RETURNING id', [id, version]);
      if (!updated.length) fail('Someone else changed this household. Reload and try again.', 409);
      await setNeeds(q, id, needs);
    });
    res.json({ ok: true });
  });

  // ---------- stock ----------
  app.get('/api/stock', coordinator, async (req, res) => {
    res.json(await db.query(`SELECT w.name AS warehouse, i.name AS item, i.unit, s.quantity
      FROM stock s JOIN warehouses w ON w.id=s.warehouse_id JOIN items i ON i.id=s.item_id ORDER BY w.name, i.name`));
  });
  app.post('/api/stock/receipts', coordinator, async (req, res) => {
    const warehouseId = int(req.body.warehouseId, 'Warehouse');
    const itemId = int(req.body.itemId, 'Item');
    const quantity = int(req.body.quantity, 'Quantity');
    await db.tx(async (q) => {
      await q(`INSERT INTO stock VALUES ($1,$2,$3) ON CONFLICT (warehouse_id, item_id)
               DO UPDATE SET quantity = stock.quantity + EXCLUDED.quantity`, [warehouseId, itemId, quantity]);
      await q(`INSERT INTO ledger (kind, warehouse_id, item_id, quantity, user_id) VALUES ('receipt',$1,$2,$3,$4)`,
        [warehouseId, itemId, quantity, req.user.id]);
    });
    res.status(201).json({ ok: true });
  });
  app.get('/api/ledger', coordinator, async (req, res) => {
    res.json(await db.query(`SELECT l.id, l.at, l.kind, l.quantity, l.delivery_id, w.name AS warehouse,
        i.name AS item, i.unit, u.full_name AS by
      FROM ledger l JOIN warehouses w ON w.id=l.warehouse_id JOIN items i ON i.id=l.item_id JOIN users u ON u.id=l.user_id
      ORDER BY l.id DESC LIMIT 200`));
  });

  // ---------- deliveries ----------
  app.post('/api/deliveries', coordinator, async (req, res) => {
    const householdId = int(req.body.householdId, 'Household');
    const warehouseId = int(req.body.warehouseId, 'Warehouse');
    const volunteerId = int(req.body.volunteerId, 'Volunteer');
    const items = lines(req.body.items);
    const id = await db.tx(async (q) => {
      // Lock the household so two coordinators cannot both send the same aid.
      const [h] = await q('SELECT id FROM households WHERE id=$1 FOR UPDATE', [householdId]);
      if (!h) fail('Household not found', 404);
      const [v] = await q(`SELECT id FROM users WHERE id=$1 AND role='volunteer'`, [volunteerId]);
      if (!v) fail('Volunteer not found', 404);
      const [d] = await q('INSERT INTO deliveries (household_id, warehouse_id, volunteer_id) VALUES ($1,$2,$3) RETURNING id',
        [householdId, warehouseId, volunteerId]);
      for (const { itemId, quantity } of items) {
        const [need] = await q(`SELECT n.quantity - COALESCE((SELECT SUM(di.quantity) FROM delivery_items di
              JOIN deliveries x ON x.id=di.delivery_id
              WHERE x.household_id=n.household_id AND di.item_id=n.item_id AND x.status<>'cancelled'),0)::int AS open, i.name
            FROM needs n JOIN items i ON i.id=n.item_id WHERE n.household_id=$1 AND n.item_id=$2`, [householdId, itemId]);
        if (!need) fail('The household has not asked for one of these items', 409);
        if (quantity > need.open) fail(`Duplicate aid blocked: only ${Math.max(need.open, 0)} ${need.name} still needed`, 409);
        const taken = await q(`UPDATE stock SET quantity=quantity-$3 WHERE warehouse_id=$1 AND item_id=$2 AND quantity>=$3 RETURNING quantity`,
          [warehouseId, itemId, quantity]);
        if (!taken.length) fail(`Not enough ${need.name} in this warehouse`, 409);
        await q('INSERT INTO delivery_items VALUES ($1,$2,$3)', [d.id, itemId, quantity]);
        await q(`INSERT INTO ledger (kind, warehouse_id, item_id, quantity, delivery_id, user_id) VALUES ('dispatch',$1,$2,$3,$4,$5)`,
          [warehouseId, itemId, quantity, d.id, req.user.id]);
      }
      return d.id;
    });
    res.status(201).json({ id });
  });

  // Coordinators see everything; volunteers see only their own open and finished jobs.
  app.get('/api/deliveries', async (req, res) => {
    const mine = req.user.role === 'volunteer';
    const rows = await db.query(`SELECT d.id, d.status, d.assigned_at, d.closed_at, h.head_name, h.phone, h.district, h.ward,
        w.name AS warehouse, u.full_name AS volunteer,
        (SELECT json_agg(json_build_object('name', i.name, 'unit', i.unit, 'quantity', di.quantity) ORDER BY i.name)
           FROM delivery_items di JOIN items i ON i.id=di.item_id WHERE di.delivery_id=d.id) AS items
      FROM deliveries d JOIN households h ON h.id=d.household_id JOIN warehouses w ON w.id=d.warehouse_id
      JOIN users u ON u.id=d.volunteer_id ${mine ? `WHERE d.volunteer_id=$1 AND d.status<>'cancelled'` : ''}
      ORDER BY d.id DESC`, mine ? [req.user.id] : []);
    // A volunteer needs the phone number only while the delivery is open.
    res.json(mine ? rows.map((r) => (r.status === 'assigned' ? r : { ...r, phone: null })) : rows);
  });

  async function close(req, status, kind) {
    const id = int(req.params.id, 'Delivery', 1, 2e9);
    await db.tx(async (q) => {
      const [d] = await q('SELECT * FROM deliveries WHERE id=$1 FOR UPDATE', [id]);
      if (!d || (req.user.role === 'volunteer' && d.volunteer_id !== req.user.id)) fail('Delivery not found', 404);
      if (d.status !== 'assigned') fail(`This delivery is already ${d.status}`, 409);
      await q('UPDATE deliveries SET status=$2, closed_at=now() WHERE id=$1', [id, status]);
      const items = await q('SELECT * FROM delivery_items WHERE delivery_id=$1 ORDER BY item_id', [id]);
      for (const it of items) {
        if (kind === 'return') await q('UPDATE stock SET quantity=quantity+$3 WHERE warehouse_id=$1 AND item_id=$2',
          [d.warehouse_id, it.item_id, it.quantity]);
        await q('INSERT INTO ledger (kind, warehouse_id, item_id, quantity, delivery_id, user_id) VALUES ($1,$2,$3,$4,$5,$6)',
          [kind, d.warehouse_id, it.item_id, it.quantity, id, req.user.id]);
      }
    });
  }
  app.post('/api/deliveries/:id/confirm', async (req, res) => { await close(req, 'delivered', 'delivered'); res.json({ ok: true }); });
  app.post('/api/deliveries/:id/cancel', coordinator, async (req, res) => { await close(req, 'cancelled', 'return'); res.json({ ok: true }); });

  // ---------- dashboard ----------
  app.get('/api/dashboard', coordinator, async (req, res) => {
    const unmet = await db.query(`
      WITH sent AS (
        SELECT d.household_id, di.item_id,
          COALESCE(SUM(di.quantity) FILTER (WHERE d.status='delivered'),0) AS delivered,
          COALESCE(SUM(di.quantity) FILTER (WHERE d.status='assigned'),0) AS assigned
        FROM deliveries d JOIN delivery_items di ON di.delivery_id=d.id GROUP BY 1,2)
      SELECT h.district, i.name AS item, i.unit, SUM(n.quantity)::int AS needed,
        COALESCE(SUM(s.delivered),0)::int AS delivered, COALESCE(SUM(s.assigned),0)::int AS assigned,
        SUM(GREATEST(n.quantity - COALESCE(s.delivered,0),0))::int AS unmet,
        COUNT(*) FILTER (WHERE n.quantity > COALESCE(s.delivered,0))::int AS households_waiting
      FROM needs n JOIN households h ON h.id=n.household_id JOIN items i ON i.id=n.item_id
      LEFT JOIN sent s ON s.household_id=n.household_id AND s.item_id=n.item_id
      WHERE n.quantity>0 GROUP BY h.district, i.name, i.unit ORDER BY unmet DESC, h.district, i.name`);
    const [totals] = await db.query(`SELECT (SELECT COUNT(*) FROM households)::int AS households,
      (SELECT COUNT(*) FROM deliveries WHERE status='assigned')::int AS open,
      (SELECT COUNT(*) FROM deliveries WHERE status='delivered')::int AS delivered`);
    res.json({ totals, unmet });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
    if (err.code === '23505') return res.status(409).json({ error: 'That name is already in use' });
    if (err.code === '23503') return res.status(400).json({ error: 'Unknown item or warehouse' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  });
  return app;
}
module.exports = { createApp };
