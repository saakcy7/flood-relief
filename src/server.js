const path = require('node:path');
const { openDb } = require('./db');
const { createApp } = require('./app');
const { hashPassword } = require('./auth');

(async () => {
  const db = await openDb({ dataDir: process.env.DATA_DIR || path.join(__dirname, '..', 'data') });
  const { ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;
  const [{ n }] = await db.query('SELECT COUNT(*)::int AS n FROM users');
  if (n === 0 && ADMIN_USERNAME && ADMIN_PASSWORD) {
    if (ADMIN_PASSWORD.length < 8) throw new Error('ADMIN_PASSWORD needs at least 8 characters');
    await db.query(`INSERT INTO users (username, full_name, password_hash, role) VALUES ($1,'Coordinator',$2,'coordinator')`,
      [ADMIN_USERNAME.toLowerCase(), await hashPassword(ADMIN_PASSWORD)]);
  } else if (n === 0) {
    console.log('No users yet. Run "npm run seed" for demo data, or set ADMIN_USERNAME and ADMIN_PASSWORD.');
  }
  const port = process.env.PORT || 3000;
  const app = createApp(db, { secureCookies: process.env.NODE_ENV === 'production' });
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
  const server = app.listen(port, () => console.log(`Relief system running on http://localhost:${port}`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => db.close().then(() => process.exit(0))));
})();
