const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'lasagna.sqlite');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL CHECK (category IN ('dinner', 'dessert')),
    dish_number INTEGER NOT NULL DEFAULT 1,
    chef_name TEXT NOT NULL,
    lasagna_name TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS ballots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    voter_token TEXT NOT NULL UNIQUE,
    dinner_entry_id INTEGER REFERENCES entries(id) ON DELETE SET NULL,
    dessert_entry_id INTEGER REFERENCES entries(id) ON DELETE SET NULL,
    device_info TEXT NOT NULL DEFAULT '',
    ip_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_entries_category ON entries(category, is_active, dish_number);
  CREATE INDEX IF NOT EXISTS idx_ballots_created ON ballots(created_at DESC);
`);

const DEFAULT_SETTINGS = {
  event_title: 'Fa la la la lasagna!',
  event_subtitle: "Domico's Lodge • Sunday, Dec 13 at 4:00 PM",
  reveal_at: process.env.REVEAL_AT || '2026-12-13T20:00:00-05:00',
  results_mode: 'auto', // 'auto' | 'revealed' | 'hidden'
  voting_mode: 'auto',  // 'auto' | 'open' | 'closed'
};

const insertSetting = db.prepare(
  'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
);
for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
  insertSetting.run(key, value);
}

const INITIAL_ENTRIES = [
  // Dinner Lasagnas (10)
  { category: 'dinner', dish_number: 1, chef_name: 'Chloe Generaux', lasagna_name: 'No clue yet!' },
  { category: 'dinner', dish_number: 2, chef_name: 'Megan Akins', lasagna_name: 'Vegan lasagna' },
  { category: 'dinner', dish_number: 3, chef_name: 'Ben Bipes', lasagna_name: 'Smoked bolognese lasagna' },
  { category: 'dinner', dish_number: 4, chef_name: 'Patricia Halliday', lasagna_name: 'Working on it' },
  { category: 'dinner', dish_number: 5, chef_name: 'Ben Harrison', lasagna_name: 'Mexican Lasagna 🌮' },
  { category: 'dinner', dish_number: 6, chef_name: 'Rob Torres', lasagna_name: 'Enchilasagna (really enchiladas, done lasagna style)' },
  { category: 'dinner', dish_number: 7, chef_name: 'Joanne Ponzio', lasagna_name: 'Puertorrican lasagna if I can find the stuff 😁' },
  { category: 'dinner', dish_number: 8, chef_name: 'Natalie Michels and Family', lasagna_name: 'Ravioli lasagna' },
  { category: 'dinner', dish_number: 9, chef_name: 'Laura Michels', lasagna_name: 'Mac N Cheese Lasagna' },
  { category: 'dinner', dish_number: 10, chef_name: 'Erick Alcantara', lasagna_name: 'FREASH AUTHENTIC LASAGNA' },

  // Dessert Lasagnas (4)
  { category: 'dessert', dish_number: 1, chef_name: 'Teresa McDuffie', lasagna_name: 'Irish cookie & cream' },
  { category: 'dessert', dish_number: 2, chef_name: 'Casondra Clark', lasagna_name: 'Not sure yet!' },
  { category: 'dessert', dish_number: 3, chef_name: 'Tiffany Zeno', lasagna_name: 'Have to look at Pinterest yet' },
  { category: 'dessert', dish_number: 4, chef_name: "Tom O'neil", lasagna_name: 'Christmas Lasagna' },
];

const entryCount = db.prepare('SELECT COUNT(*) AS count FROM entries').get().count;
if (entryCount === 0) {
  const seedStmt = db.prepare(`
    INSERT INTO entries (category, dish_number, chef_name, lasagna_name, notes, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, '', 1, ?, ?)
  `);
  const now = new Date().toISOString();
  for (const item of INITIAL_ENTRIES) {
    seedStmt.run(item.category, item.dish_number, item.chef_name, item.lasagna_name, now, now);
  }
}

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    out[row.key] = row.value;
  }
  return out;
}

function updateSettings(updates) {
  const allowed = ['event_title', 'event_subtitle', 'reveal_at', 'results_mode', 'voting_mode'];
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const key of allowed) {
    if (updates[key] !== undefined && updates[key] !== null) {
      stmt.run(key, String(updates[key]).trim());
    }
  }
  return getSettings();
}

function getEventStatus(nowDate = new Date()) {
  const settings = getSettings();
  const revealMs = Date.parse(settings.reveal_at);
  const nowMs = nowDate.getTime();
  const pastRevealTime = Number.isFinite(revealMs) ? nowMs >= revealMs : false;

  let resultsRevealed = pastRevealTime;
  if (settings.results_mode === 'revealed') resultsRevealed = true;
  if (settings.results_mode === 'hidden') resultsRevealed = false;

  let votingOpen = !pastRevealTime;
  if (settings.voting_mode === 'open') votingOpen = true;
  if (settings.voting_mode === 'closed') votingOpen = false;

  const totalBallots = db.prepare('SELECT COUNT(*) AS count FROM ballots').get().count;

  return {
    event_title: settings.event_title,
    event_subtitle: settings.event_subtitle,
    reveal_at: settings.reveal_at,
    results_mode: settings.results_mode,
    voting_mode: settings.voting_mode,
    server_now: nowDate.toISOString(),
    results_revealed: resultsRevealed,
    voting_open: votingOpen,
    total_ballots: totalBallots,
  };
}

function getEntries({ includeInactive = false } = {}) {
  const sql = includeInactive
    ? 'SELECT * FROM entries ORDER BY category DESC, dish_number ASC, id ASC'
    : 'SELECT * FROM entries WHERE is_active = 1 ORDER BY category DESC, dish_number ASC, id ASC';
  return db.prepare(sql).all().map((row) => ({
    ...row,
    is_active: Boolean(row.is_active),
  }));
}

function getEntryById(id) {
  const row = db.prepare('SELECT * FROM entries WHERE id = ?').get(id);
  if (!row) return null;
  return { ...row, is_active: Boolean(row.is_active) };
}

function getNextDishNumber(category) {
  const row = db.prepare(
    'SELECT COALESCE(MAX(dish_number), 0) AS max_num FROM entries WHERE category = ?'
  ).get(category);
  return Number(row.max_num || 0) + 1;
}

function createEntry({ category, dish_number, chef_name, lasagna_name, notes = '' }) {
  const num = Number.isInteger(Number(dish_number)) && Number(dish_number) > 0
    ? Number(dish_number)
    : getNextDishNumber(category);
  const now = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO entries (category, dish_number, chef_name, lasagna_name, notes, is_active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
  `).run(category, num, chef_name.trim(), lasagna_name.trim(), String(notes || '').trim(), now, now);
  return getEntryById(result.lastInsertRowid);
}

function updateEntry(id, fields) {
  const existing = getEntryById(id);
  if (!existing) return null;

  const category = fields.category === 'dinner' || fields.category === 'dessert'
    ? fields.category
    : existing.category;
  const dish_number = Number.isInteger(Number(fields.dish_number)) && Number(fields.dish_number) > 0
    ? Number(fields.dish_number)
    : existing.dish_number;
  const chef_name = typeof fields.chef_name === 'string' && fields.chef_name.trim()
    ? fields.chef_name.trim()
    : existing.chef_name;
  const lasagna_name = typeof fields.lasagna_name === 'string' && fields.lasagna_name.trim()
    ? fields.lasagna_name.trim()
    : existing.lasagna_name;
  const notes = typeof fields.notes === 'string' ? fields.notes.trim() : existing.notes;
  const is_active = typeof fields.is_active === 'boolean'
    ? (fields.is_active ? 1 : 0)
    : (existing.is_active ? 1 : 0);

  db.prepare(`
    UPDATE entries
    SET category = ?, dish_number = ?, chef_name = ?, lasagna_name = ?, notes = ?, is_active = ?, updated_at = ?
    WHERE id = ?
  `).run(category, dish_number, chef_name, lasagna_name, notes, is_active, new Date().toISOString(), id);

  return getEntryById(id);
}

function deleteEntry(id) {
  const votesCount = db.prepare(
    'SELECT COUNT(*) AS count FROM ballots WHERE dinner_entry_id = ? OR dessert_entry_id = ?'
  ).get(id).count;

  if (votesCount > 0) {
    return { deleted: false, reason: 'has_votes', votesCount };
  }
  const result = db.prepare('DELETE FROM entries WHERE id = ?').run(id);
  return { deleted: result.changes > 0 };
}

function getBallotByToken(voterToken) {
  if (!voterToken) return null;
  return db.prepare(`
    SELECT
      b.id,
      b.voter_token,
      b.dinner_entry_id,
      b.dessert_entry_id,
      b.created_at,
      d.chef_name AS dinner_chef_name,
      d.lasagna_name AS dinner_lasagna_name,
      d.dish_number AS dinner_dish_number,
      s.chef_name AS dessert_chef_name,
      s.lasagna_name AS dessert_lasagna_name,
      s.dish_number AS dessert_dish_number
    FROM ballots b
    LEFT JOIN entries d ON d.id = b.dinner_entry_id
    LEFT JOIN entries s ON s.id = b.dessert_entry_id
    WHERE b.voter_token = ?
  `).get(voterToken) || null;
}

function castBallot({ voter_token, dinner_entry_id, dessert_entry_id, device_info, ip_hash }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO ballots (voter_token, dinner_entry_id, dessert_entry_id, device_info, ip_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(voter_token, dinner_entry_id || null, dessert_entry_id || null, device_info || '', ip_hash || '', now);
  return getBallotByToken(voter_token);
}

function getStandings() {
  const totalBallots = db.prepare('SELECT COUNT(*) AS count FROM ballots').get().count;

  const dinnerRows = db.prepare(`
    SELECT
      e.id,
      e.dish_number,
      e.chef_name,
      e.lasagna_name,
      e.notes,
      e.is_active,
      COUNT(b.id) AS votes
    FROM entries e
    LEFT JOIN ballots b ON b.dinner_entry_id = e.id
    WHERE e.category = 'dinner' AND (e.is_active = 1 OR b.id IS NOT NULL)
    GROUP BY e.id
    ORDER BY votes DESC, e.dish_number ASC, e.id ASC
  `).all();

  const dessertRows = db.prepare(`
    SELECT
      e.id,
      e.dish_number,
      e.chef_name,
      e.lasagna_name,
      e.notes,
      e.is_active,
      COUNT(b.id) AS votes
    FROM entries e
    LEFT JOIN ballots b ON b.dessert_entry_id = e.id
    WHERE e.category = 'dessert' AND (e.is_active = 1 OR b.id IS NOT NULL)
    GROUP BY e.id
    ORDER BY votes DESC, e.dish_number ASC, e.id ASC
  `).all();

  const decorate = (rows) => {
    const totalCategoryVotes = rows.reduce((sum, r) => sum + Number(r.votes), 0);
    let currentRank = 0;
    let lastVotes = null;
    return rows.map((row, idx) => {
      const votes = Number(row.votes);
      if (votes !== lastVotes) {
        currentRank = idx + 1;
        lastVotes = votes;
      }
      const percentage = totalCategoryVotes > 0
        ? Math.round((votes / totalCategoryVotes) * 1000) / 10
        : 0;
      return {
        id: row.id,
        dish_number: row.dish_number,
        chef_name: row.chef_name,
        lasagna_name: row.lasagna_name,
        notes: row.notes,
        is_active: Boolean(row.is_active),
        votes,
        percentage,
        rank: votes > 0 ? currentRank : null,
      };
    });
  };

  const dinner = decorate(dinnerRows);
  const dessert = decorate(dessertRows);

  const dinnerTopVotes = dinner.length > 0 ? dinner[0].votes : 0;
  const dessertTopVotes = dessert.length > 0 ? dessert[0].votes : 0;

  return {
    total_ballots: totalBallots,
    dinner_total_votes: dinner.reduce((s, r) => s + r.votes, 0),
    dessert_total_votes: dessert.reduce((s, r) => s + r.votes, 0),
    dinner_winners: dinnerTopVotes > 0 ? dinner.filter((r) => r.votes === dinnerTopVotes) : [],
    dessert_winners: dessertTopVotes > 0 ? dessert.filter((r) => r.votes === dessertTopVotes) : [],
    dinner,
    dessert,
  };
}

function getVoteLog(limit = 500) {
  return db.prepare(`
    SELECT
      b.id,
      b.created_at,
      b.device_info,
      b.ip_hash,
      b.dinner_entry_id,
      d.dish_number AS dinner_dish_number,
      d.chef_name AS dinner_chef_name,
      d.lasagna_name AS dinner_lasagna_name,
      b.dessert_entry_id,
      s.dish_number AS dessert_dish_number,
      s.chef_name AS dessert_chef_name,
      s.lasagna_name AS dessert_lasagna_name
    FROM ballots b
    LEFT JOIN entries d ON d.id = b.dinner_entry_id
    LEFT JOIN entries s ON s.id = b.dessert_entry_id
    ORDER BY b.id DESC
    LIMIT ?
  `).all(limit);
}

function deleteBallot(id) {
  const result = db.prepare('DELETE FROM ballots WHERE id = ?').run(id);
  return result.changes > 0;
}

function clearAllBallots() {
  const result = db.prepare('DELETE FROM ballots').run();
  return result.changes;
}

module.exports = {
  db,
  DB_PATH,
  getSettings,
  updateSettings,
  getEventStatus,
  getEntries,
  getEntryById,
  getNextDishNumber,
  createEntry,
  updateEntry,
  deleteEntry,
  getBallotByToken,
  castBallot,
  getStandings,
  getVoteLog,
  deleteBallot,
  clearAllBallots,
};
