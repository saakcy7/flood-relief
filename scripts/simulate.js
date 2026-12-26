// Simulated flood: compares duplicate-aid cases between an uncoordinated paper list and this system.
// The paper-list model is an ASSUMPTION for illustration, not field data.
const { start } = require('../test/helpers');

function random(seed) { return () => (seed = (seed * 48271) % 2147483647) / 2147483647; }

(async () => {
  const rnd = random(2026);
  const families = Array.from({ length: 200 }, (_, i) => ({ name: `Family ${i + 1}`, ward: 1 + (i % 9), phone: `98${String(10000000 + i)}` }));
  // 25% of families are reported a second time (another caller, another list).
  const reports = families.flatMap((f) => (rnd() < 0.25 ? [f, f] : [f]));

  // Baseline: each report on a paper list is served once, with no cross-check.
  const baseline = reports.length - families.length;

  const s = await start();
  const coord = await s.as('coord');
  await coord.post('/items', { name: 'Rice', unit: 'kg' });
  await coord.post('/warehouses', { name: 'Depot', district: 'Dhanusha' });
  await coord.post('/stock/receipts', { warehouseId: 1, itemId: 1, quantity: 100000 });
  let blocked = 0;
  for (const f of reports) {
    const r = await coord.post('/households', { headName: f.name, phone: f.phone, district: 'Dhanusha', ward: f.ward, members: 5, needs: [{ itemId: 1, quantity: 20 }] });
    if (r.status === 409) blocked++;
  }
  const list = (await coord.get('/households')).body;
  // Every household is assigned twice, as if two coordinators acted at once.
  const results = await Promise.all([...list, ...list].map((h) =>
    coord.post('/deliveries', { householdId: h.id, warehouseId: 1, volunteerId: 2, items: [{ itemId: 1, quantity: 20 }] })));
  const sent = results.filter((r) => r.status === 201).length;
  console.log(JSON.stringify({ families: families.length, reports: reports.length, duplicateAidOnPaperList: baseline,
    duplicateRegistrationsBlocked: blocked, households: list.length, assignmentAttempts: results.length,
    deliveriesCreated: sent, duplicateAidInSystem: sent - families.length }, null, 2));
  await s.stop();
})();
