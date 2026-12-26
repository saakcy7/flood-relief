const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 32);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}
async function checkPassword(password, stored) {
  const [salt, key] = stored.split(':');
  const given = await scrypt(password, Buffer.from(salt, 'hex'), 32);
  return crypto.timingSafeEqual(given, Buffer.from(key, 'hex'));
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
module.exports = { hashPassword, checkPassword, sha, newToken: () => crypto.randomBytes(32).toString('hex') };
