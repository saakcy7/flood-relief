CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('coordinator','volunteer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS items_name_key ON items (lower(name));
CREATE TABLE IF NOT EXISTS warehouses (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  district TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS warehouses_name_key ON warehouses (lower(name));
CREATE TABLE IF NOT EXISTS households (
  id SERIAL PRIMARY KEY,
  head_name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  phone TEXT UNIQUE,
  district TEXT NOT NULL,
  ward INTEGER NOT NULL CHECK (ward > 0),
  members INTEGER NOT NULL CHECK (members > 0),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS households_lookup ON households (district, ward, name_key);
CREATE TABLE IF NOT EXISTS needs (
  household_id INTEGER NOT NULL REFERENCES households(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (household_id, item_id)
);
-- Current balance. The CHECK makes negative stock impossible.
CREATE TABLE IF NOT EXISTS stock (
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (warehouse_id, item_id)
);
CREATE TABLE IF NOT EXISTS deliveries (
  id SERIAL PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  volunteer_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','delivered','cancelled')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS delivery_items (
  delivery_id INTEGER NOT NULL REFERENCES deliveries(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (delivery_id, item_id)
);
-- Append-only record of every stock movement and delivery event.
CREATE TABLE IF NOT EXISTS ledger (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('receipt','dispatch','delivered','return')),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  delivery_id INTEGER REFERENCES deliveries(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
