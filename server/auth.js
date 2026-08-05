// 鉴权：零依赖账号哈希 + HMAC-SHA256 令牌（沿用 amazon-workbench 的 HMAC 令牌思路）
const crypto = require('crypto');

function hmac(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}
function hashPassword(password, salt) {
  salt = salt || crypto.randomBytes(16).toString('base64url');
  const h = hmac(salt + '::pw', String(password));
  return salt + ':' + h;
}
function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, h] = stored.split(':');
  return hmac(salt + '::pw', String(password)) === h;
}
function signToken(payload, secret, ttlSeconds = 60 * 60 * 24 * 7) {
  const body = Object.assign({}, payload, { exp: Date.now() + ttlSeconds * 1000 });
  const data = Buffer.from(JSON.stringify(body)).toString('base64url');
  return data + '.' + hmac(secret, data);
}
function verifyToken(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  if (hmac(secret, data) !== sig) return null;
  try {
    const body = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (body.exp && Date.now() > body.exp) return null;
    return body;
  } catch (e) { return null; }
}
module.exports = { hashPassword, verifyPassword, signToken, verifyToken };
