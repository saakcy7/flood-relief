class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const fail = (message, status = 400) => { throw new HttpError(status, message); };

function text(v, label, max = 100) {
  if (typeof v !== 'string' || !v.trim()) fail(`${label} is required`);
  const s = v.trim().replace(/\s+/g, ' ');
  if (s.length > max) fail(`${label} is too long`);
  return s;
}
function int(v, label, min = 1, max = 1_000_000) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) fail(`${label} must be a whole number from ${min} to ${max}`);
  return n;
}
// [{itemId, quantity}] with no repeated items
function lines(v, min = 1) {
  if (!Array.isArray(v) || v.length === 0) fail('Add at least one item');
  const seen = new Set();
  return v.map((l) => {
    const itemId = int(l?.itemId, 'Item');
    if (seen.has(itemId)) fail('The same item is listed twice');
    seen.add(itemId);
    return { itemId, quantity: int(l.quantity, 'Quantity', min) };
  }).sort((a, b) => a.itemId - b.itemId); // fixed lock order avoids deadlocks
}
function phone(v) {
  if (v == null || String(v).trim() === '') return null;
  const digits = String(v).replace(/\D/g, '').replace(/^977(?=\d{10}$)/, '');
  if (digits.length < 7 || digits.length > 10) fail('Phone number must have 7 to 10 digits');
  return digits;
}
module.exports = { HttpError, fail, text, int, lines, phone };
