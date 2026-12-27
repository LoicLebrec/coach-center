const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { randomUUID, createHash } = require('crypto');
const { run, get } = require('./db');

// The fallback is public (it is in this repository): never use it on the live server.
const JWT_SECRET = process.env.JWT_SECRET || (process.env.VERCEL ? null : 'dev-secret-change-in-production');
const JWT_EXPIRE  = process.env.JWT_EXPIRE  || '30d';

// ── JWT ───────────────────────────────────────────────────────────────────────

const sign = (payload, expiresIn) => {
  if (!JWT_SECRET) throw new Error('JWT_SECRET manquant sur le serveur');
  return jwt.sign(payload, JWT_SECRET, { expiresIn });
};
const generateToken = (userId) => sign({ userId }, JWT_EXPIRE);

// Google login: the nonce ties the answer to the browser that asked for it.
const signLoginState = (nonce) => sign({ nonce, use: 'google-login' }, '10m');
const readLoginState = (state) => {
  const s = verifyToken(state);
  return s?.use === 'google-login' ? s.nonce : null;
};

const verifyToken = (token) => {
  if (!JWT_SECRET) return null;
  try { return jwt.verify(token, JWT_SECRET); }
  catch { return null; }
};

// ── Middleware ────────────────────────────────────────────────────────────────

const authMiddleware = (req, res, next) => {
  const token = req.headers.authorization?.split('Bearer ')[1];
  if (!token) return res.status(401).json({ error: 'No token provided' });
  const decoded = verifyToken(token);
  if (!decoded?.userId) return res.status(401).json({ error: 'Invalid or expired token' });
  req.userId = decoded.userId;
  next();
};

// ── Email / password ──────────────────────────────────────────────────────────

const registerUser = async (email, password, name) => {
  if (String(password).length < 10) throw new Error('Mot de passe : 10 caractères minimum');
  const existing = await get('SELECT id FROM users WHERE email = ?', [email]);
  if (existing) throw new Error('Email already registered');

  const id = randomUUID();
  const passwordHash = await bcrypt.hash(password, 10);
  await run(
    'INSERT INTO users (id, email, password_hash, name) VALUES (?, ?, ?, ?)',
    [id, email, passwordHash, name || email.split('@')[0]]
  );
  return id;
};

// 8 wrong passwords per account and address, 30 per account, in 15 minutes.
const attemptKeys = (email, ip) => [[`${email}|${ip}`, 8], [email, 30]]
  .map(([k, max]) => [createHash('sha256').update(String(k).toLowerCase()).digest('hex'), max]);

const checkAttempts = async (keys) => {
  for (const [key, max] of keys) {
    const row = await get("SELECT count FROM login_attempts WHERE key = ? AND started_at > NOW() - INTERVAL '15 minutes'", [key]);
    if (row && Number(row.count) >= max) throw new Error('Trop d’essais. Réessaie dans 15 minutes.');
  }
};

const addAttempt = async (keys) => {
  for (const [key] of keys) {
    await run(
      `INSERT INTO login_attempts (key, count, started_at) VALUES (?, 1, NOW())
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN login_attempts.started_at > NOW() - INTERVAL '15 minutes' THEN login_attempts.count + 1 ELSE 1 END,
         started_at = CASE WHEN login_attempts.started_at > NOW() - INTERVAL '15 minutes' THEN login_attempts.started_at ELSE NOW() END`,
      [key]
    );
  }
};

const loginUser = async (email, password, ip = '') => {
  const keys = attemptKeys(email, ip);
  await checkAttempts(keys);
  const user = await get('SELECT * FROM users WHERE email = ?', [email]);
  if (!user) { await addAttempt(keys); throw new Error('Email ou mot de passe incorrect'); }
  if (!user.password_hash) throw new Error('Ce compte utilise la connexion Google — cliquez "Continuer avec Google"');

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) { await addAttempt(keys); throw new Error('Email ou mot de passe incorrect'); }
  await run('DELETE FROM login_attempts WHERE key = ?', [keys[0][0]]);
  return user;
};

const getUserById = async (id) => {
  const user = await get('SELECT id, email, name, avatar_url, club_id, created_at FROM users WHERE id = ?', [id]);
  if (!user) throw new Error('User not found');
  return user;
};

// ── Google OAuth ──────────────────────────────────────────────────────────────

/**
 * Find or create a user from a Google profile.
 * Priority: match by google_id → create new user. An email already used by a password
 * account is refused: nobody checked who created that account, so linking could let a
 * stranger who registered the address first into the Google user's data.
 */
const findOrCreateGoogleUser = async ({ googleId, email, name, avatarUrl }) => {
  // 1. Already linked to Google
  let user = await get('SELECT * FROM users WHERE google_id = ?', [googleId]);
  if (user) {
    // Keep avatar fresh
    await run('UPDATE users SET avatar_url = ?, updated_at = NOW() WHERE id = ?', [avatarUrl, user.id]);
    return user;
  }

  // 2. Same email, password account → no automatic link
  user = await get('SELECT id FROM users WHERE email = ?', [email]);
  if (user) throw new Error('Un compte avec mot de passe existe déjà pour cet email. Connecte-toi avec ce mot de passe.');

  // 3. New user
  const id = randomUUID();
  await run(
    'INSERT INTO users (id, email, name, google_id, avatar_url) VALUES (?, ?, ?, ?, ?)',
    [id, email, name, googleId, avatarUrl]
  );
  return { id, email, name, google_id: googleId, avatar_url: avatarUrl };
};

module.exports = {
  generateToken,
  verifyToken,
  signLoginState,
  readLoginState,
  authMiddleware,
  registerUser,
  loginUser,
  getUserById,
  findOrCreateGoogleUser,
};
