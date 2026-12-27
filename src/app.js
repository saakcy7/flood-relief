const app = document.getElementById('app');
const msg = document.getElementById('msg');
let user = null, tab = 'Dashboard', timer;

// All text goes through textContent / text nodes, so stored data is never run as HTML.
function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.flat(Infinity).filter((k) => k != null));
  return node;
}
// Line icons drawn as SVG.
const ICONS = {
  Dashboard: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  Households: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6',
  Stock: 'M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10',
  Deliveries: 'M3 6h11v10H3zM14 9h4l3 3v4h-7M7 19a1.6 1.6 0 100-.1M17 19a1.6 1.6 0 100-.1',
  Setup: 'M4 7h10M18 7h2M14 5v4M4 17h2M10 17h10M6 15v4',
  Check: 'M4 12l5 5L20 6',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]); svg.append(path);
  return svg;
}
const SUBTITLES = {
  Dashboard: 'What is still needed, district by district',
  Households: 'Register affected families and their needs',
  Stock: 'Warehouse balances and every movement',
  Deliveries: 'Assign volunteers and follow progress',
  Setup: 'Items, warehouses and volunteer accounts',
};
function say(text, error) {
  msg.textContent = text; msg.className = error ? 'error' : ''; msg.hidden = false;
  clearTimeout(timer); timer = setTimeout(() => (msg.hidden = true), 6000);
}
async function api(url, body, method = body ? 'POST' : 'GET') {
  const res = await fetch('/api' + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    .catch(() => { throw new Error('No connection. Check your internet and try again.'); });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/login') { user = null; render(); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), data);
  return data;
}
const run = (fn) => async (e) => {
  e?.preventDefault();
  const button = e?.submitter || e?.currentTarget;
  if (button) button.disabled = true;
  try { await fn(e); } catch (err) { say(err.message, true); }
  if (button) button.disabled = false;
};
const field = (label, name, attrs = {}) => el('label', {}, label, el('input', { name, required: true, ...attrs }));
const select = (label, name, options) => el('label', {}, label,
  el('select', { name, required: true }, options.map(([value, text]) => el('option', { value }, text))));
const form = (button, fields, onsubmit) => el('form', { onsubmit: run(async (e) => {
  const f = e.target;
  await onsubmit(Object.fromEntries(new FormData(f)), f);
}) }, fields, el('button', {}, button));
const table = (heads, rows) => rows.length
  ? el('div', { className: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, heads.map((h) => el('th', {}, h)))),
      el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, c)))))))
  : el('p', {}, 'Nothing here yet.');
const box = (title, ...kids) => el('section', {}, el('h2', {}, title), ...kids);
const when = (t) => (t ? new Date(t).toLocaleString() : '');
const badge = (status) => el('span', { className: `badge ${status}` }, status);
const itemText = (items) => items.map((i) => `${i.quantity} ${i.unit} ${i.name}`).join(', ');
const action = (label, fn, className = '') => el('button', { type: 'button', className, onclick: run(fn) }, label);

// Quantity boxes, one per item; blank boxes are skipped.
const qtyFields = (items, max = {}) => items.map((i) =>
  field(`${i.name} (${i.unit})`, `q${i.id ?? i.item_id}`, { type: 'number', min: 1, required: false, ...(max[i.id ?? i.item_id] ? { value: max[i.id ?? i.item_id] } : {}) }));
const readQty = (values) => Object.entries(values).filter(([k, v]) => /^q\d+$/.test(k) && v !== '')
  .map(([k, v]) => ({ itemId: Number(k.slice(1)), quantity: Number(v) }));

const views = {
  async Dashboard() {
    const { totals, unmet } = await api('/dashboard');
    return [
      el('div', { className: 'cards' }, [['Households', totals.households, 'Households'], ['On the way', totals.open, 'Deliveries'], ['Delivered', totals.delivered, 'Check']]
        .map(([k, v, i]) => el('section', {}, icon(i), el('div', {}, el('b', {}, String(v)), k)))),
      box('Unmet needs by district', table(['District', 'Item', 'Progress', 'Needed', 'Delivered', 'On the way', 'Unmet', 'Households waiting'],
        unmet.map((r) => [r.district, `${r.item} (${r.unit})`,
          el('div', { className: 'progress' }, el('progress', { max: r.needed, value: r.delivered }), `${Math.floor((100 * r.delivered) / r.needed)}%`), r.needed, r.delivered, r.assigned, el('b', {}, String(r.unmet)), r.households_waiting]))),
    ];
  },
  async Households() {
    const [{ items }, list] = await Promise.all([api('/lookups'), api('/households')]);
    const register = form('Register household', [
      field('Household head', 'headName'), field('Phone (optional)', 'phone', { required: false, type: 'tel' }),
      field('District', 'district'), field('Ward', 'ward', { type: 'number', min: 1, max: 40 }),
      field('Family members', 'members', { type: 'number', min: 1 }), qtyFields(items),
    ], async (v) => {
      const body = { ...v, needs: readQty(v) };
      try { await api('/households', body); }
      catch (err) {
        if (!err.canConfirm || !confirm(`${err.message}.\n\nRegister anyway as a different family?`)) throw err;
        await api('/households', { ...body, confirmNotDuplicate: true });
      }
      say('Household registered'); render();
    });
    const editor = el('div');
    const edit = (h) => {
      editor.replaceChildren(box(`Edit needs: ${h.head_name}`, form('Save needs',
        items.map((i) => field(`${i.name} (${i.unit})`, `q${i.id}`,
          { type: 'number', min: 0, required: false, value: h.needs.find((n) => n.item_id === i.id)?.quantity ?? '' })),
        async (v) => {
          await api(`/households/${h.id}/needs`, { version: h.version, needs: readQty(v) }, 'PUT');
          say('Needs updated'); render();
        })));
      editor.scrollIntoView({ behavior: 'smooth' });
    };
    return [box('New household', items.length ? register : el('p', {}, 'Add items under Setup first.')), editor,
      box('Registered households', table(['#', 'Head', 'Place', 'Members', 'Needs (delivered / needed)', ''],
        list.map((h) => [h.id, h.head_name, `${h.district}, ward ${h.ward}`, h.members,
          h.needs.map((n) => el('div', {}, `${n.name}: ${n.delivered} / ${n.quantity} ${n.unit}${n.assigned ? ` (${n.assigned} on the way)` : ''}`)),
          action('Edit needs', async () => edit(h), 'plain')])))];
  },
  async Stock() {
    const [{ items, warehouses }, stock, ledger] = await Promise.all([api('/lookups'), api('/stock'), api('/ledger')]);
    return [
      box('Record stock received', form('Add stock', [
        select('Warehouse', 'warehouseId', warehouses.map((w) => [w.id, w.name])),
        select('Item', 'itemId', items.map((i) => [i.id, `${i.name} (${i.unit})`])),
        field('Quantity', 'quantity', { type: 'number', min: 1 }),
      ], async (v) => { await api('/stock/receipts', v); say('Stock recorded'); render(); })),
      box('Current stock', table(['Warehouse', 'Item', 'Quantity'], stock.map((s) => [s.warehouse, s.item, `${s.quantity} ${s.unit}`]))),
      box('Ledger (latest 200)', table(['Time', 'Event', 'Item', 'Quantity', 'Warehouse', 'Delivery', 'By'],
        ledger.map((l) => [when(l.at), l.kind, l.item, `${l.quantity} ${l.unit}`, l.warehouse, l.delivery_id ? `#${l.delivery_id}` : '', l.by]))),
    ];
  },
  async Deliveries() {
    const [{ warehouses, volunteers }, households, list] = await Promise.all([api('/lookups'), api('/households'), api('/deliveries')]);
    const open = households.map((h) => ({ ...h, open: h.needs.filter((n) => n.quantity > n.delivered + n.assigned) })).filter((h) => h.open.length);
    const quantities = el('div', { style: 'display:contents' });
    const picker = select('Household', 'householdId', open.map((h) => [h.id, `#${h.id} ${h.head_name} (${h.district})`]));
    const fill = () => {
      const h = open.find((x) => String(x.id) === picker.querySelector('select').value);
      quantities.replaceChildren(...qtyFields(h?.open ?? [], Object.fromEntries((h?.open ?? []).map((n) => [n.item_id, n.quantity - n.delivered - n.assigned]))));
    };
    picker.onchange = fill; fill();
    const ready = open.length && warehouses.length && volunteers.length;
    return [
      box('Assign a delivery', ready ? form('Assign', [picker,
        select('From warehouse', 'warehouseId', warehouses.map((w) => [w.id, w.name])),
        select('Volunteer', 'volunteerId', volunteers.map((v) => [v.id, v.name])), quantities,
      ], async (v) => { await api('/deliveries', { ...v, items: readQty(v) }); say('Delivery assigned'); render(); })
        : el('p', {}, 'You need a household with open needs, a warehouse and a volunteer.')),
      box('All deliveries', table(['#', 'Household', 'Items', 'From', 'Volunteer', 'Status', ''],
        list.map((d) => [d.id, `${d.head_name}, ${d.district}-${d.ward}`, itemText(d.items), d.warehouse, d.volunteer,
          el('div', {}, badge(d.status), el('div', {}, when(d.closed_at))),
          d.status === 'assigned' ? action('Cancel', async () => {
            if (!confirm(`Cancel delivery #${d.id} and return the stock?`)) return;
            await api(`/deliveries/${d.id}/cancel`, {}); say('Cancelled; stock returned'); render();
          }, 'plain') : null]))),
    ];
  },
  async Setup() {
    const add = (title, url, fields) => box(title, form('Add', fields, async (v) => { await api(url, v); say('Added'); render(); }));
    return [
      add('New relief item', '/items', [field('Name', 'name'), field('Unit', 'unit')]),
      add('New warehouse', '/warehouses', [field('Name', 'name'), field('District', 'district')]),
      add('New volunteer account', '/volunteers', [field('Full name', 'name'), field('Username', 'username', { autocomplete: 'off' }),
        field('Password (8+ characters)', 'password', { type: 'password', minLength: 8, autocomplete: 'new-password' })]),
    ];
  },
};

async function volunteerView() {
  const list = await api('/deliveries');
  const card = (d) => box(`Delivery #${d.id}: ${d.head_name}`,
    el('p', {}, `${d.district}, ward ${d.ward}`, d.phone ? el('span', {}, ' · ', el('a', { href: `tel:${d.phone}` }, d.phone)) : null),
    el('p', {}, badge(d.status)), el('p', {}, itemText(d.items)), el('p', {}, `Collect from ${d.warehouse}`),
    d.status === 'assigned' ? action('Confirm delivered', async () => {
      if (!confirm(`Confirm that delivery #${d.id} reached ${d.head_name}?`)) return;
      await api(`/deliveries/${d.id}/confirm`, {}); say('Delivery confirmed'); render();
    }) : el('p', {}, `Delivered ${when(d.closed_at)}`));
  const todo = list.filter((d) => d.status === 'assigned');
  return [el('nav', {}, action('Refresh', async () => render(), 'plain')),
    todo.length ? todo.map(card) : box('To deliver', el('p', {}, 'No deliveries waiting.')),
    list.filter((d) => d.status === 'delivered').map(card)];
}

function loginView() {
  return box('Log in', form('Log in', [field('Username', 'username', { autocomplete: 'username' }),
    field('Password', 'password', { type: 'password', autocomplete: 'current-password' })],
    async (v) => { user = await api('/login', v); msg.hidden = true; render(); }));
}

let latest = 0;
async function render() {
  const ticket = ++latest;
  const who = document.getElementById('who');
  who.hidden = !user;
  document.body.className = user ? user.role : 'guest';
  if (!user) return app.replaceChildren(el('div', { className: 'login' },
    el('div', { className: 'hero' }, el('h2', {}, 'Right aid. Right family. Right time.'),
      el('p', {}, 'One live record of needs, stock and deliveries for flood relief teams.'),
      el('ul', {}, ['No duplicate aid', 'Every movement recorded', 'Works on any phone'].map((t) => el('li', {}, icon('Check'), t)))),
    loginView()));
  who.querySelector('span').textContent = `${user.name} (${user.role})`;
  try {
    const body = user.role === 'volunteer' ? await volunteerView() : [
      el('nav', {}, Object.keys(views).map((name) => {
        const b = el('button', { type: 'button', onclick: () => { tab = name; render(); } }, icon(name), name);
        if (name === tab) b.setAttribute('aria-current', 'page');
        return b;
      })), el('div', { className: 'title' }, el('h2', {}, tab), el('p', {}, SUBTITLES[tab])), await views[tab]()];
    if (ticket === latest && user) app.replaceChildren(...body.flat());
  } catch (err) { say(err.message, true); }
}
document.getElementById('logout').onclick = run(async () => { await api('/logout', {}); user = null; tab = 'Dashboard'; render(); });
api('/me').then((u) => (user = u)).catch(() => {}).finally(render);