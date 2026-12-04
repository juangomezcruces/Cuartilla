// Optional single-password protection. Enabled when APP_PASSWORD is set.
import crypto from 'node:crypto';
import { config } from './config.js';

const COOKIE = 'cuartilla_session';
const MAX_AGE_S = 60 * 60 * 24 * 30;

const secret = () =>
  config.sessionSecret || crypto.createHash('sha256').update(`cuartilla:${config.password}`).digest('hex');

function sign(value) {
  return crypto.createHmac('sha256', secret()).update(value).digest('base64url');
}

function makeToken() {
  const expires = Math.floor(Date.now() / 1000) + MAX_AGE_S;
  const payload = `v1.${expires}`;
  return `${payload}.${sign(payload)}`;
}

function verifyToken(token) {
  if (!token) return false;
  const i = token.lastIndexOf('.');
  if (i < 0) return false;
  const payload = token.slice(0, i);
  const sig = Buffer.from(token.slice(i + 1));
  const expected = Buffer.from(sign(payload));
  if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return false;
  const expires = Number(payload.split('.')[1]);
  return Number.isFinite(expires) && expires > Date.now() / 1000;
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Small in-memory rate limit for login attempts.
const attempts = new Map();
function tooMany(ip) {
  const now = Date.now();
  const rec = attempts.get(ip) || { n: 0, reset: now + 15 * 60 * 1000 };
  if (now > rec.reset) {
    rec.n = 0;
    rec.reset = now + 15 * 60 * 1000;
  }
  rec.n++;
  attempts.set(ip, rec);
  return rec.n > 20;
}

export function authEnabled() {
  return Boolean(config.password);
}

export function isAuthed(req) {
  return !authEnabled() || verifyToken(readCookie(req, COOKIE));
}

export function login(req, res) {
  if (!authEnabled()) return res.json({ ok: true });
  if (tooMany(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
  if (!safeEqual(req.body?.password ?? '', config.password)) {
    return res.status(401).json({ error: 'Wrong password' });
  }
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${makeToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_S}${secure ? '; Secure' : ''}`,
  );
  res.json({ ok: true });
}

export function logout(_req, res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
}

export function requireAuth(req, res, next) {
  if (isAuthed(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Not signed in' });
  return res.redirect('/login.html');
}
