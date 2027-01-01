const crypto = require('crypto');
const { READ_ONLY_MODE, queryOne, execute } = require('./db');

const SESSION_COOKIE = 'fb_session';
const SESSION_DAYS = 7;

function getSessionSecret() {
  return (
    process.env.SESSION_SECRET ||
    crypto
      .createHash('sha256')
      .update(process.env.DATABASE_URL || 'foodbees-local-showcase-secret')
      .digest('hex')
  );
}

function signStatelessToken(role, userId, expiresMs) {
  const payload = Buffer.from(JSON.stringify({ r: role, i: Number(userId), e: expiresMs })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `ro.${payload}.${sig}`;
}

function verifyStatelessToken(token) {
  if (!token || !token.startsWith('ro.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.r || !data.i || Number(data.e) < Date.now()) return null;
    return { role: data.r, user_id: Number(data.i) };
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    cookies[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return cookies;
}

async function createSession(res, role, userId) {
  const expiresMs = Date.now() + SESSION_DAYS * 86400 * 1000;
  let token;

  if (READ_ONLY_MODE) {
    // Zero database writes in Read-Only Showcase Mode
    token = signStatelessToken(role, userId, expiresMs);
  } else {
    token = crypto.randomBytes(32).toString('hex');
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(expiresMs).toISOString();
    await execute('DELETE FROM sessions WHERE expires_at < ?', [nowIso]);
    await execute(
      'INSERT INTO sessions (token, role, user_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      [token, role, userId, expiresAt, nowIso]
    );
  }

  const isProd = process.env.NODE_ENV === 'production';
  const cookieParts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 86400}`,
  ];
  if (isProd) cookieParts.push('Secure');
  res.setHeader('Set-Cookie', cookieParts.join('; '));
  return token;
}

async function destroySession(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (token && !token.startsWith('ro.') && !READ_ONLY_MODE) {
    await execute('DELETE FROM sessions WHERE token = ?', [token]);
  }
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

async function attachAuth(req, _res, next) {
  try {
    req.auth = null;
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    if (!token) return next();

    let session = null;
    if (token.startsWith('ro.')) {
      session = verifyStatelessToken(token);
    } else {
      const dbSession = await queryOne(
        'SELECT token, role, user_id, expires_at FROM sessions WHERE token = ?',
        [token]
      );
      if (dbSession) {
        if (new Date(dbSession.expires_at).getTime() < Date.now()) {
          if (!READ_ONLY_MODE) await execute('DELETE FROM sessions WHERE token = ?', [token]);
        } else {
          session = { role: dbSession.role, user_id: Number(dbSession.user_id) };
        }
      }
    }

    if (!session) return next();

    if (session.role === 'admin') {
      const admin = await queryOne(
        'SELECT id, username, full_name, created_at FROM admins WHERE id = ?',
        [session.user_id]
      );
      if (admin) req.auth = { role: 'admin', id: Number(admin.id), user: admin };
    } else {
      const user = await queryOne(
        `SELECT id, role, first_name, last_name, organization, email, phone, area, address,
                motivation, avatar_path, nid_path, verification_status, rejection_reason,
                verified_at, created_at
         FROM users WHERE id = ? AND role = ?`,
        [session.user_id, session.role]
      );
      if (user) req.auth = { role: user.role, id: Number(user.id), user };
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

function requireApiRole(allowedRoles) {
  const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
  return (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: 'Please log in to continue.' });
    if (!roles.includes(req.auth.role)) {
      return res.status(403).json({ error: 'You do not have permission for this action.' });
    }
    return next();
  };
}

function requireVerified(req, res, next) {
  if (!req.auth || !req.auth.user) return res.status(401).json({ error: 'Authentication required.' });
  if (req.auth.role === 'admin') return next();
  if (req.auth.user.verification_status !== 'approved') {
    return res.status(403).json({
      error:
        req.auth.user.verification_status === 'rejected'
          ? 'Your NID verification was rejected. Please re-upload a valid NID PDF for admin review.'
          : 'Your account is pending Admin NID verification. You will be unlocked once approved.',
    });
  }
  return next();
}

function requirePageRole(allowedRoles) {
  const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
  return (req, res, next) => {
    if (!req.auth) return res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
    if (!roles.includes(req.auth.role)) {
      const home = req.auth.role === 'admin' ? '/admin' : req.auth.role === 'donor' ? '/donor' : '/volunteer';
      return res.redirect(home);
    }
    return next();
  };
}

module.exports = {
  SESSION_COOKIE,
  createSession,
  destroySession,
  attachAuth,
  requireApiRole,
  requireVerified,
  requirePageRole,
};
