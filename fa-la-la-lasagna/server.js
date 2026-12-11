const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const QRCode = require('qrcode');
const db = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PIN = String(process.env.ADMIN_PIN || '6663');
const ADMIN_SECRET = process.env.ADMIN_SECRET || crypto
  .createHash('sha256')
  .update(`fa-la-la-lasagna-domico-${ADMIN_PIN}`)
  .digest('hex');

app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

// Simple cookie parser (zero extra dependency)
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function makeAdminToken() {
  const payload = `admin:${Date.now()}`;
  const sig = crypto.createHmac('sha256', ADMIN_SECRET).update(payload).digest('hex');
  return Buffer.from(`${payload}:${sig}`).toString('base64url');
}

function verifyAdminToken(token) {
  if (!token || typeof token !== 'string') return false;
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const parts = decoded.split(':');
    if (parts.length !== 3 || parts[0] !== 'admin') return false;
    const payload = `${parts[0]}:${parts[1]}`;
    const expectedSig = crypto.createHmac('sha256', ADMIN_SECRET).update(payload).digest('hex');
    const sigBuf = Buffer.from(parts[2], 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  } catch {
    return false;
  }
}

function requireAdmin(req, res, next) {
  const cookies = parseCookies(req);
  const token = req.headers['x-admin-token'] || cookies.lasagna_admin;
  if (!verifyAdminToken(token)) {
    return res.status(401).json({ error: 'Host PIN required.' });
  }
  return next();
}

function sanitizeVoterToken(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9_-]{12,80}$/.test(trimmed)) return trimmed;
  return null;
}

function summarizeUserAgent(ua = '') {
  const s = String(ua);
  let os = 'Device';
  if (/iPhone/i.test(s)) os = 'iPhone';
  else if (/iPad/i.test(s)) os = 'iPad';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Macintosh|Mac OS X/i.test(s)) os = 'Mac';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Linux/i.test(s)) os = 'Linux';

  let browser = 'Browser';
  if (/CriOS|Chrome/i.test(s) && !/Edg/i.test(s)) browser = 'Chrome';
  else if (/Safari/i.test(s) && !/Chrome|CriOS/i.test(s)) browser = 'Safari';
  else if (/Firefox|FxiOS/i.test(s)) browser = 'Firefox';
  else if (/Edg/i.test(s)) browser = 'Edge';

  return `${os} • ${browser}`;
}

function hashIp(req) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update(`lasagna-ip-${ip}`).digest('hex').slice(0, 10);
}

function setCookie(res, name, value, { maxAgeSec, httpOnly = true } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'SameSite=Lax',
  ];
  if (typeof maxAgeSec === 'number') parts.push(`Max-Age=${maxAgeSec}`);
  if (httpOnly) parts.push('HttpOnly');
  res.append('Set-Cookie', parts.join('; '));
}

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function canViewResults(status, hasVoted) {
  if (status.results_mode === 'hidden') return false;
  if (status.results_revealed) return true;
  return Boolean(hasVoted);
}

// ---------- Public Guest APIs ----------

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get('/api/bootstrap', (req, res) => {
  const cookies = parseCookies(req);
  const voterToken = sanitizeVoterToken(cookies.lasagna_voter)
    || sanitizeVoterToken(req.headers['x-voter-token']);

  const status = db.getEventStatus();
  const entries = db.getEntries({ includeInactive: false });
  const dinner = entries.filter((e) => e.category === 'dinner');
  const dessert = entries.filter((e) => e.category === 'dessert');
  const ballot = voterToken ? db.getBallotByToken(voterToken) : null;

  res.json({
    status: {
      ...status,
      can_view_results: canViewResults(status, Boolean(ballot)),
    },
    dinner,
    dessert,
    ballot,
  });
});

app.post('/api/vote', (req, res) => {
  const status = db.getEventStatus();
  if (!status.voting_open) {
    return res.status(403).json({
      error: 'Voting is closed! Head to the Results tab to see the winners.',
      status,
    });
  }

  const cookies = parseCookies(req);
  let voterToken = sanitizeVoterToken(cookies.lasagna_voter)
    || sanitizeVoterToken(req.headers['x-voter-token'])
    || sanitizeVoterToken(req.body?.voter_token);

  if (!voterToken) {
    voterToken = crypto.randomUUID();
  }

  const existing = db.getBallotByToken(voterToken);
  if (existing) {
    setCookie(res, 'lasagna_voter', voterToken, { maxAgeSec: 60 * 60 * 24 * 30, httpOnly: true });
    return res.status(409).json({
      error: 'This device has already cast a ballot!',
      ballot: existing,
      voter_token: voterToken,
      status: { ...status, can_view_results: canViewResults(status, true) },
    });
  }

  const activeEntries = db.getEntries({ includeInactive: false });
  const hasDinner = activeEntries.some((e) => e.category === 'dinner');
  const hasDessert = activeEntries.some((e) => e.category === 'dessert');

  const dinnerId = req.body?.dinner_entry_id ? Number(req.body.dinner_entry_id) : null;
  const dessertId = req.body?.dessert_entry_id ? Number(req.body.dessert_entry_id) : null;

  if (hasDinner && !dinnerId) {
    return res.status(400).json({ error: 'Please pick your favorite Dinner Lasagna.' });
  }
  if (hasDessert && !dessertId) {
    return res.status(400).json({ error: 'Please pick your favorite Dessert Lasagna.' });
  }

  if (dinnerId) {
    const entry = db.getEntryById(dinnerId);
    if (!entry || !entry.is_active || entry.category !== 'dinner') {
      return res.status(400).json({ error: 'Selected Dinner Lasagna is not available.' });
    }
  }

  if (dessertId) {
    const entry = db.getEntryById(dessertId);
    if (!entry || !entry.is_active || entry.category !== 'dessert') {
      return res.status(400).json({ error: 'Selected Dessert Lasagna is not available.' });
    }
  }

  try {
    const ballot = db.castBallot({
      voter_token: voterToken,
      dinner_entry_id: dinnerId,
      dessert_entry_id: dessertId,
      device_info: summarizeUserAgent(req.headers['user-agent']),
      ip_hash: hashIp(req),
    });

    setCookie(res, 'lasagna_voter', voterToken, { maxAgeSec: 60 * 60 * 24 * 30, httpOnly: true });
    const updatedStatus = db.getEventStatus();
    return res.status(201).json({
      ballot,
      voter_token: voterToken,
      status: {
        ...updatedStatus,
        can_view_results: canViewResults(updatedStatus, true),
      },
    });
  } catch (err) {
    if (String(err.message || '').includes('UNIQUE')) {
      const ballot = db.getBallotByToken(voterToken);
      const latestStatus = db.getEventStatus();
      return res.status(409).json({
        error: 'This device has already cast a ballot!',
        ballot,
        voter_token: voterToken,
        status: { ...latestStatus, can_view_results: canViewResults(latestStatus, true) },
      });
    }
    console.error('Vote error:', err);
    return res.status(500).json({ error: 'Could not save your vote. Please try again.' });
  }
});

app.get('/api/results', (req, res) => {
  const cookies = parseCookies(req);
  const voterToken = sanitizeVoterToken(cookies.lasagna_voter)
    || sanitizeVoterToken(req.headers['x-voter-token']);
  const ballot = voterToken ? db.getBallotByToken(voterToken) : null;
  const hasVoted = Boolean(ballot);

  const status = db.getEventStatus();
  const unlocked = canViewResults(status, hasVoted);

  if (!unlocked) {
    return res.json({
      unlocked: false,
      has_voted: hasVoted,
      status: { ...status, can_view_results: false },
    });
  }
  return res.json({
    unlocked: true,
    has_voted: hasVoted,
    is_final: status.results_revealed && !status.voting_open,
    status: { ...status, can_view_results: true },
    standings: db.getStandings(),
  });
});

app.get('/api/qr', async (req, res) => {
  try {
    const fallbackUrl = `${req.protocol}://${req.get('host')}/`;
    const requested = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const targetUrl = /^https?:\/\/.+/i.test(requested) ? requested : fallbackUrl;
    const svg = await QRCode.toString(targetUrl, {
      type: 'svg',
      margin: 2,
      color: { dark: '#163024', light: '#FFFDF9' },
    });
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(svg);
  } catch (err) {
    console.error('QR error:', err);
    res.status(500).send('QR generation failed');
  }
});

// ---------- Host Admin APIs ----------

app.post('/api/admin/login', (req, res) => {
  const pin = String(req.body?.pin || '').trim();
  const pinBuf = Buffer.from(pin, 'utf8');
  const expectedBuf = Buffer.from(ADMIN_PIN, 'utf8');
  const matches = pinBuf.length === expectedBuf.length && crypto.timingSafeEqual(pinBuf, expectedBuf);

  if (!matches) {
    return res.status(401).json({ error: 'Incorrect Host PIN.' });
  }

  const token = makeAdminToken();
  setCookie(res, 'lasagna_admin', token, { maxAgeSec: 60 * 60 * 24, httpOnly: true });
  return res.json({ ok: true, token });
});

app.post('/api/admin/logout', (_req, res) => {
  setCookie(res, 'lasagna_admin', '', { maxAgeSec: 0, httpOnly: true });
  res.json({ ok: true });
});

app.get('/api/admin/dashboard', requireAdmin, (_req, res) => {
  res.json({
    status: db.getEventStatus(),
    entries: db.getEntries({ includeInactive: true }),
    standings: db.getStandings(),
    vote_log: db.getVoteLog(500),
    next_numbers: {
      dinner: db.getNextDishNumber('dinner'),
      dessert: db.getNextDishNumber('dessert'),
    },
  });
});

app.post('/api/admin/entries', requireAdmin, (req, res) => {
  const { category, dish_number, chef_name, lasagna_name, notes } = req.body || {};
  if (category !== 'dinner' && category !== 'dessert') {
    return res.status(400).json({ error: 'Category must be "dinner" or "dessert".' });
  }
  if (!chef_name || !String(chef_name).trim()) {
    return res.status(400).json({ error: 'Chef name is required.' });
  }
  if (!lasagna_name || !String(lasagna_name).trim()) {
    return res.status(400).json({ error: 'Lasagna name is required.' });
  }

  const entry = db.createEntry({
    category,
    dish_number,
    chef_name: String(chef_name),
    lasagna_name: String(lasagna_name),
    notes: String(notes || ''),
  });
  return res.status(201).json({ entry });
});

app.patch('/api/admin/entries/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: 'Invalid entry ID.' });
  }
  const updated = db.updateEntry(id, req.body || {});
  if (!updated) {
    return res.status(404).json({ error: 'Entry not found.' });
  }
  return res.json({ entry: updated });
});

app.delete('/api/admin/entries/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: 'Invalid entry ID.' });
  }
  const result = db.deleteEntry(id);
  if (!result.deleted && result.reason === 'has_votes') {
    return res.status(409).json({
      error: `This entry already has ${result.votesCount} vote(s). Hide it instead of deleting so vote totals stay intact.`,
    });
  }
  if (!result.deleted) {
    return res.status(404).json({ error: 'Entry not found.' });
  }
  return res.json({ ok: true });
});

app.patch('/api/admin/settings', requireAdmin, (req, res) => {
  const body = req.body || {};
  if (body.reveal_at && Number.isNaN(Date.parse(body.reveal_at))) {
    return res.status(400).json({ error: 'Invalid reveal date/time.' });
  }
  if (body.results_mode && !['auto', 'revealed', 'hidden'].includes(body.results_mode)) {
    return res.status(400).json({ error: 'Invalid results_mode.' });
  }
  if (body.voting_mode && !['auto', 'open', 'closed'].includes(body.voting_mode)) {
    return res.status(400).json({ error: 'Invalid voting_mode.' });
  }
  db.updateSettings(body);
  return res.json({ status: db.getEventStatus() });
});

app.delete('/api/admin/ballots/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    return res.status(400).json({ error: 'Invalid ballot ID.' });
  }
  const ok = db.deleteBallot(id);
  if (!ok) return res.status(404).json({ error: 'Ballot not found.' });
  return res.json({ ok: true });
});

app.post('/api/admin/ballots/reset', requireAdmin, (req, res) => {
  if (req.body?.confirm !== 'RESET') {
    return res.status(400).json({ error: 'Type RESET to confirm clearing all ballots.' });
  }
  const removed = db.clearAllBallots();
  return res.json({ ok: true, removed });
});

app.get('/api/admin/export.csv', requireAdmin, (_req, res) => {
  const rows = db.getVoteLog(10000);
  const header = [
    'Ballot ID',
    'Timestamp (UTC)',
    'Dinner Dish #',
    'Dinner Chef',
    'Dinner Lasagna',
    'Dessert Dish #',
    'Dessert Chef',
    'Dessert Lasagna',
    'Device',
  ];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push([
      r.id,
      r.created_at,
      r.dinner_dish_number ?? '',
      r.dinner_chef_name ?? '',
      r.dinner_lasagna_name ?? '',
      r.dessert_dish_number ?? '',
      r.dessert_chef_name ?? '',
      r.dessert_lasagna_name ?? '',
      r.device_info ?? '',
    ].map(csvEscape).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="fa-la-la-lasagna-votes.csv"');
  res.send(lines.join('\n'));
});

// ---------- Static & Pages ----------

const PUBLIC_FILES = new Set([
  'index.html',
  'admin.html',
  'print-sign.html',
  'styles.css',
  'config.js',
  'api.js',
  'app.js',
  'admin.js',
  'header-lodge.jpg',
]);

app.get('/:file', (req, res, next) => {
  if (PUBLIC_FILES.has(req.params.file)) {
    return res.sendFile(path.join(__dirname, req.params.file));
  }
  return next();
});

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});

app.get('/print-sign', (_req, res) => {
  res.sendFile(path.join(__dirname, 'print-sign.html'));
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`🍝 Fa la la la lasagna! server listening on http://localhost:${PORT}`);
  console.log(`🔐 Host Admin: http://localhost:${PORT}/admin (PIN: ${ADMIN_PIN})`);
  console.log(`🗄️  SQLite DB: ${db.DB_PATH}`);
});
