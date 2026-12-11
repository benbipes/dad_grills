/**
 * Fa la la la lasagna! — Google Sheets / Apps Script Backend
 * Domico's Lodge • Sunday, December 13, 2026 at 4:00 PM
 *
 * SETUP (2 minutes):
 * 1. Open a new Google Sheet (https://sheets.new) and name it "Fa la la la lasagna! Votes".
 * 2. Click Extensions -> Apps Script.
 * 3. Delete any starter code, paste this entire file, and click Save.
 * 4. Click Deploy -> New deployment -> Select type: Web app.
 *    - Description: Fa la la la lasagna v1
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Click Deploy, authorize access, and copy the Web App URL (ends in /exec).
 * 6. Paste that URL into fa-la-la-lasagna/config.js (APPS_SCRIPT_URL).
 */

const ADMIN_PIN = '6663';

const DEFAULT_SETTINGS = {
  event_title: 'Fa la la la lasagna!',
  event_subtitle: "Domico's Lodge • Sunday, Dec 13 at 4:00 PM",
  reveal_at: '2026-12-13T20:00:00-05:00',
  results_mode: 'auto', // 'auto' | 'revealed' | 'hidden'
  voting_mode: 'auto',  // 'auto' | 'open' | 'closed'
};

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

// ---------- HTTP Entry Points ----------

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = String(params.action || 'bootstrap');
    ensureSetup_();

    if (action === 'health') {
      return jsonOut_({ ok: true, statusCode: 200, time: new Date().toISOString() });
    }

    if (action === 'bootstrap') {
      const voterToken = sanitizeToken_(params.voter_token);
      const entries = getEntries_(false);
      const ballots = getBallots_();
      const ballot = voterToken ? findBallotByToken_(ballots, entries, voterToken) : null;
      const status = buildEventStatus_(ballots.length, Boolean(ballot));
      return jsonOut_({
        ok: true,
        statusCode: 200,
        status: status,
        dinner: entries.filter(function (x) { return x.category === 'dinner'; }),
        dessert: entries.filter(function (x) { return x.category === 'dessert'; }),
        ballot: ballot,
      });
    }

    if (action === 'results') {
      const voterToken = sanitizeToken_(params.voter_token);
      const entries = getEntries_(true);
      const ballots = getBallots_();
      const hasVoted = voterToken ? ballots.some(function (b) { return b.voter_token === voterToken; }) : false;
      const status = buildEventStatus_(ballots.length, hasVoted);

      if (!status.can_view_results) {
        return jsonOut_({
          ok: true,
          statusCode: 200,
          unlocked: false,
          has_voted: hasVoted,
          status: status,
        });
      }

      return jsonOut_({
        ok: true,
        statusCode: 200,
        unlocked: true,
        has_voted: hasVoted,
        is_final: status.results_revealed && !status.voting_open,
        status: status,
        standings: buildStandings_(entries, ballots),
      });
    }

    if (action === 'admin_dashboard') {
      if (String(params.pin || '').trim() !== ADMIN_PIN) {
        return jsonOut_({ ok: false, statusCode: 401, error: 'Host PIN required.' });
      }
      return jsonOut_(buildAdminDashboard_());
    }

    return jsonOut_({ ok: false, statusCode: 400, error: 'Unknown action.' });
  } catch (err) {
    return jsonOut_({ ok: false, statusCode: 500, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    ensureSetup_();

    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = String(body.action || '');

    if (action === 'vote') {
      return jsonOut_(handleVote_(body));
    }

    if (action === 'admin_login') {
      const pin = String(body.pin || '').trim();
      if (pin !== ADMIN_PIN) {
        return jsonOut_({ ok: false, statusCode: 401, error: 'Incorrect Host PIN.' });
      }
      return jsonOut_({ ok: true, statusCode: 200 });
    }

    // All remaining actions require ADMIN_PIN
    if (String(body.pin || '').trim() !== ADMIN_PIN) {
      return jsonOut_({ ok: false, statusCode: 401, error: 'Host PIN required.' });
    }

    if (action === 'add_entry') return jsonOut_(handleAddEntry_(body));
    if (action === 'update_entry') return jsonOut_(handleUpdateEntry_(body));
    if (action === 'delete_entry') return jsonOut_(handleDeleteEntry_(body));
    if (action === 'update_settings') return jsonOut_(handleUpdateSettings_(body));
    if (action === 'delete_ballot') return jsonOut_(handleDeleteBallot_(body));
    if (action === 'reset_ballots') return jsonOut_(handleResetBallots_(body));

    return jsonOut_({ ok: false, statusCode: 400, error: 'Unknown POST action.' });
  } catch (err) {
    return jsonOut_({ ok: false, statusCode: 500, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (_ignore) {}
  }
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- Sheet Setup & Data Access ----------

function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function ensureSetup_() {
  const ss = getSpreadsheet_();

  // Entries sheet
  let entriesSheet = ss.getSheetByName('Entries');
  if (!entriesSheet) {
    entriesSheet = ss.insertSheet('Entries');
    entriesSheet.appendRow([
      'id', 'category', 'dish_number', 'chef_name', 'lasagna_name',
      'notes', 'is_active', 'created_at', 'updated_at',
    ]);
    entriesSheet.setFrozenRows(1);

    const now = new Date().toISOString();
    const rows = INITIAL_ENTRIES.map(function (item, idx) {
      return [idx + 1, item.category, item.dish_number, item.chef_name, item.lasagna_name, '', true, now, now];
    });
    if (rows.length > 0) {
      entriesSheet.getRange(2, 1, rows.length, 9).setValues(rows);
    }
  }

  // Ballots sheet
  let ballotsSheet = ss.getSheetByName('Ballots');
  if (!ballotsSheet) {
    ballotsSheet = ss.insertSheet('Ballots');
    ballotsSheet.appendRow([
      'id', 'voter_token', 'dinner_entry_id', 'dinner_chef', 'dinner_lasagna',
      'dessert_entry_id', 'dessert_chef', 'dessert_lasagna', 'device_info', 'created_at',
    ]);
    ballotsSheet.setFrozenRows(1);
  }

  // Settings sheet
  let settingsSheet = ss.getSheetByName('Settings');
  if (!settingsSheet) {
    settingsSheet = ss.insertSheet('Settings');
    settingsSheet.appendRow(['key', 'value']);
    settingsSheet.setFrozenRows(1);
    const sRows = Object.keys(DEFAULT_SETTINGS).map(function (k) {
      return [k, DEFAULT_SETTINGS[k]];
    });
    settingsSheet.getRange(2, 1, sRows.length, 2).setValues(sRows);
  }
}

function getSettings_() {
  const sheet = getSpreadsheet_().getSheetByName('Settings');
  const values = sheet.getDataRange().getValues();
  const out = Object.assign({}, DEFAULT_SETTINGS);
  for (let i = 1; i < values.length; i++) {
    const key = String(values[i][0] || '').trim();
    if (key) out[key] = String(values[i][1] ?? '');
  }
  return out;
}

function saveSettings_(updates) {
  const sheet = getSpreadsheet_().getSheetByName('Settings');
  const allowed = ['event_title', 'event_subtitle', 'reveal_at', 'results_mode', 'voting_mode'];
  const values = sheet.getDataRange().getValues();
  const rowByKey = {};
  for (let i = 1; i < values.length; i++) {
    rowByKey[String(values[i][0] || '').trim()] = i + 1;
  }

  allowed.forEach(function (key) {
    if (updates[key] !== undefined && updates[key] !== null) {
      const val = String(updates[key]).trim();
      if (rowByKey[key]) {
        sheet.getRange(rowByKey[key], 2).setValue(val);
      } else {
        sheet.appendRow([key, val]);
      }
    }
  });
  return getSettings_();
}

function getEntries_(includeInactive) {
  const sheet = getSpreadsheet_().getSheetByName('Entries');
  const values = sheet.getDataRange().getValues();
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!r[0]) continue;
    const isActive = r[6] === true || String(r[6]).toUpperCase() === 'TRUE' || Number(r[6]) === 1;
    if (!includeInactive && !isActive) continue;
    out.push({
      _row: i + 1,
      id: Number(r[0]),
      category: String(r[1]),
      dish_number: Number(r[2]),
      chef_name: String(r[3]),
      lasagna_name: String(r[4]),
      notes: String(r[5] || ''),
      is_active: isActive,
      created_at: String(r[7] || ''),
      updated_at: String(r[8] || ''),
    });
  }
  out.sort(function (a, b) {
    if (a.category !== b.category) return a.category === 'dinner' ? -1 : 1;
    if (a.dish_number !== b.dish_number) return a.dish_number - b.dish_number;
    return a.id - b.id;
  });
  return out;
}

function getBallots_() {
  const sheet = getSpreadsheet_().getSheetByName('Ballots');
  const values = sheet.getDataRange().getValues();
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!r[0]) continue;
    out.push({
      _row: i + 1,
      id: Number(r[0]),
      voter_token: String(r[1] || ''),
      dinner_entry_id: r[2] ? Number(r[2]) : null,
      dinner_chef_name: String(r[3] || ''),
      dinner_lasagna_name: String(r[4] || ''),
      dessert_entry_id: r[5] ? Number(r[5]) : null,
      dessert_chef_name: String(r[6] || ''),
      dessert_lasagna_name: String(r[7] || ''),
      device_info: String(r[8] || ''),
      created_at: String(r[9] || ''),
    });
  }
  return out;
}

function buildEventStatus_(totalBallots, hasVoted) {
  const settings = getSettings_();
  const nowDate = new Date();
  const revealMs = Date.parse(settings.reveal_at);
  const pastRevealTime = isFinite(revealMs) ? nowDate.getTime() >= revealMs : false;

  let resultsRevealed = pastRevealTime;
  if (settings.results_mode === 'revealed') resultsRevealed = true;
  if (settings.results_mode === 'hidden') resultsRevealed = false;

  let votingOpen = !pastRevealTime;
  if (settings.voting_mode === 'open') votingOpen = true;
  if (settings.voting_mode === 'closed') votingOpen = false;

  let canView = false;
  if (settings.results_mode !== 'hidden') {
    canView = resultsRevealed || Boolean(hasVoted);
  }

  return {
    event_title: settings.event_title,
    event_subtitle: settings.event_subtitle,
    reveal_at: settings.reveal_at,
    results_mode: settings.results_mode,
    voting_mode: settings.voting_mode,
    server_now: nowDate.toISOString(),
    results_revealed: resultsRevealed,
    can_view_results: canView,
    voting_open: votingOpen,
    total_ballots: totalBallots,
  };
}

function findBallotByToken_(ballots, entries, voterToken) {
  const b = ballots.find(function (item) { return item.voter_token === voterToken; });
  if (!b) return null;
  const entryMap = {};
  entries.forEach(function (e) { entryMap[e.id] = e; });
  const d = entryMap[b.dinner_entry_id];
  const s = entryMap[b.dessert_entry_id];
  return {
    id: b.id,
    voter_token: b.voter_token,
    dinner_entry_id: b.dinner_entry_id,
    dessert_entry_id: b.dessert_entry_id,
    created_at: b.created_at,
    dinner_chef_name: d ? d.chef_name : b.dinner_chef_name,
    dinner_lasagna_name: d ? d.lasagna_name : b.dinner_lasagna_name,
    dinner_dish_number: d ? d.dish_number : null,
    dessert_chef_name: s ? s.chef_name : b.dessert_chef_name,
    dessert_lasagna_name: s ? s.lasagna_name : b.dessert_lasagna_name,
    dessert_dish_number: s ? s.dish_number : null,
  };
}

function buildStandings_(entries, ballots) {
  const dinnerCounts = {};
  const dessertCounts = {};
  ballots.forEach(function (b) {
    if (b.dinner_entry_id) dinnerCounts[b.dinner_entry_id] = (dinnerCounts[b.dinner_entry_id] || 0) + 1;
    if (b.dessert_entry_id) dessertCounts[b.dessert_entry_id] = (dessertCounts[b.dessert_entry_id] || 0) + 1;
  });

  function decorate(cat, counts) {
    const filtered = entries.filter(function (e) {
      return e.category === cat && (e.is_active || (counts[e.id] || 0) > 0);
    }).map(function (e) {
      return {
        id: e.id,
        dish_number: e.dish_number,
        chef_name: e.chef_name,
        lasagna_name: e.lasagna_name,
        notes: e.notes,
        is_active: e.is_active,
        votes: counts[e.id] || 0,
      };
    });

    filtered.sort(function (a, b) {
      if (b.votes !== a.votes) return b.votes - a.votes;
      if (a.dish_number !== b.dish_number) return a.dish_number - b.dish_number;
      return a.id - b.id;
    });

    const totalVotes = filtered.reduce(function (sum, r) { return sum + r.votes; }, 0);
    let currentRank = 0;
    let lastVotes = null;

    return filtered.map(function (r, idx) {
      if (r.votes !== lastVotes) {
        currentRank = idx + 1;
        lastVotes = r.votes;
      }
      return Object.assign({}, r, {
        percentage: totalVotes > 0 ? Math.round((r.votes / totalVotes) * 1000) / 10 : 0,
        rank: r.votes > 0 ? currentRank : null,
      });
    });
  }

  const dinner = decorate('dinner', dinnerCounts);
  const dessert = decorate('dessert', dessertCounts);
  const dinnerTop = dinner.length > 0 ? dinner[0].votes : 0;
  const dessertTop = dessert.length > 0 ? dessert[0].votes : 0;

  return {
    total_ballots: ballots.length,
    dinner_total_votes: dinner.reduce(function (s, r) { return s + r.votes; }, 0),
    dessert_total_votes: dessert.reduce(function (s, r) { return s + r.votes; }, 0),
    dinner_winners: dinnerTop > 0 ? dinner.filter(function (r) { return r.votes === dinnerTop; }) : [],
    dessert_winners: dessertTop > 0 ? dessert.filter(function (r) { return r.votes === dessertTop; }) : [],
    dinner: dinner,
    dessert: dessert,
  };
}

function getNextDishNumber_(entries, category) {
  let maxNum = 0;
  entries.forEach(function (e) {
    if (e.category === category && e.dish_number > maxNum) maxNum = e.dish_number;
  });
  return maxNum + 1;
}

function sanitizeToken_(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  return /^[a-zA-Z0-9_-]{12,80}$/.test(s) ? s : null;
}

// ---------- Action Handlers ----------

function handleVote_(body) {
  const entries = getEntries_(true);
  const ballots = getBallots_();
  const status = buildEventStatus_(ballots.length, false);

  if (!status.voting_open) {
    return { ok: false, statusCode: 403, error: 'Voting is closed! Head to the Results tab to see the winners.', status: status };
  }

  let voterToken = sanitizeToken_(body.voter_token);
  if (!voterToken) voterToken = Utilities.getUuid();

  const existing = findBallotByToken_(ballots, entries, voterToken);
  if (existing) {
    return {
      ok: false,
      statusCode: 409,
      error: 'This device has already cast a ballot!',
      ballot: existing,
      voter_token: voterToken,
      status: buildEventStatus_(ballots.length, true),
    };
  }

  const activeEntries = entries.filter(function (e) { return e.is_active; });
  const hasDinner = activeEntries.some(function (e) { return e.category === 'dinner'; });
  const hasDessert = activeEntries.some(function (e) { return e.category === 'dessert'; });

  const dinnerId = body.dinner_entry_id ? Number(body.dinner_entry_id) : null;
  const dessertId = body.dessert_entry_id ? Number(body.dessert_entry_id) : null;

  if (hasDinner && !dinnerId) return { ok: false, statusCode: 400, error: 'Please pick your favorite Dinner Lasagna.' };
  if (hasDessert && !dessertId) return { ok: false, statusCode: 400, error: 'Please pick your favorite Dessert Lasagna.' };

  const dinnerEntry = dinnerId ? activeEntries.find(function (e) { return e.id === dinnerId && e.category === 'dinner'; }) : null;
  const dessertEntry = dessertId ? activeEntries.find(function (e) { return e.id === dessertId && e.category === 'dessert'; }) : null;

  if (dinnerId && !dinnerEntry) return { ok: false, statusCode: 400, error: 'Selected Dinner Lasagna is not available.' };
  if (dessertId && !dessertEntry) return { ok: false, statusCode: 400, error: 'Selected Dessert Lasagna is not available.' };

  const maxId = ballots.reduce(function (m, b) { return Math.max(m, b.id); }, 0);
  const nextId = maxId + 1;
  const now = new Date().toISOString();
  const deviceInfo = String(body.device_info || 'Mobile Browser').slice(0, 60);

  const sheet = getSpreadsheet_().getSheetByName('Ballots');
  sheet.appendRow([
    nextId,
    voterToken,
    dinnerEntry ? dinnerEntry.id : '',
    dinnerEntry ? dinnerEntry.chef_name : '',
    dinnerEntry ? dinnerEntry.lasagna_name : '',
    dessertEntry ? dessertEntry.id : '',
    dessertEntry ? dessertEntry.chef_name : '',
    dessertEntry ? dessertEntry.lasagna_name : '',
    deviceInfo,
    now,
  ]);

  const newBallot = {
    id: nextId,
    voter_token: voterToken,
    dinner_entry_id: dinnerEntry ? dinnerEntry.id : null,
    dessert_entry_id: dessertEntry ? dessertEntry.id : null,
    created_at: now,
    dinner_chef_name: dinnerEntry ? dinnerEntry.chef_name : '',
    dinner_lasagna_name: dinnerEntry ? dinnerEntry.lasagna_name : '',
    dinner_dish_number: dinnerEntry ? dinnerEntry.dish_number : null,
    dessert_chef_name: dessertEntry ? dessertEntry.chef_name : '',
    dessert_lasagna_name: dessertEntry ? dessertEntry.lasagna_name : '',
    dessert_dish_number: dessertEntry ? dessertEntry.dish_number : null,
  };

  return {
    ok: true,
    statusCode: 201,
    ballot: newBallot,
    voter_token: voterToken,
    status: buildEventStatus_(ballots.length + 1, true),
  };
}

function buildAdminDashboard_() {
  const entries = getEntries_(true);
  const ballots = getBallots_();
  const entryMap = {};
  entries.forEach(function (e) { entryMap[e.id] = e; });

  const voteLog = ballots.slice().reverse().slice(0, 500).map(function (b) {
    const d = entryMap[b.dinner_entry_id];
    const s = entryMap[b.dessert_entry_id];
    return {
      id: b.id,
      created_at: b.created_at,
      device_info: b.device_info,
      dinner_entry_id: b.dinner_entry_id,
      dinner_dish_number: d ? d.dish_number : null,
      dinner_chef_name: d ? d.chef_name : b.dinner_chef_name,
      dinner_lasagna_name: d ? d.lasagna_name : b.dinner_lasagna_name,
      dessert_entry_id: b.dessert_entry_id,
      dessert_dish_number: s ? s.dish_number : null,
      dessert_chef_name: s ? s.chef_name : b.dessert_chef_name,
      dessert_lasagna_name: s ? s.lasagna_name : b.dessert_lasagna_name,
    };
  });

  return {
    ok: true,
    statusCode: 200,
    status: buildEventStatus_(ballots.length, true),
    entries: entries.map(function (e) {
      return {
        id: e.id,
        category: e.category,
        dish_number: e.dish_number,
        chef_name: e.chef_name,
        lasagna_name: e.lasagna_name,
        notes: e.notes,
        is_active: e.is_active,
        created_at: e.created_at,
        updated_at: e.updated_at,
      };
    }),
    standings: buildStandings_(entries, ballots),
    vote_log: voteLog,
    next_numbers: {
      dinner: getNextDishNumber_(entries, 'dinner'),
      dessert: getNextDishNumber_(entries, 'dessert'),
    },
  };
}

function handleAddEntry_(body) {
  const category = body.category;
  if (category !== 'dinner' && category !== 'dessert') {
    return { ok: false, statusCode: 400, error: 'Category must be "dinner" or "dessert".' };
  }
  const chefName = String(body.chef_name || '').trim();
  const lasagnaName = String(body.lasagna_name || '').trim();
  if (!chefName) return { ok: false, statusCode: 400, error: 'Chef name is required.' };
  if (!lasagnaName) return { ok: false, statusCode: 400, error: 'Lasagna name is required.' };

  const entries = getEntries_(true);
  const nextId = entries.reduce(function (m, e) { return Math.max(m, e.id); }, 0) + 1;
  const dishNum = (Number(body.dish_number) > 0 && Math.floor(Number(body.dish_number)) === Number(body.dish_number))
    ? Number(body.dish_number)
    : getNextDishNumber_(entries, category);
  const notes = String(body.notes || '').trim();
  const now = new Date().toISOString();

  getSpreadsheet_().getSheetByName('Entries').appendRow([
    nextId, category, dishNum, chefName, lasagnaName, notes, true, now, now,
  ]);

  return {
    ok: true,
    statusCode: 201,
    entry: {
      id: nextId,
      category: category,
      dish_number: dishNum,
      chef_name: chefName,
      lasagna_name: lasagnaName,
      notes: notes,
      is_active: true,
      created_at: now,
      updated_at: now,
    },
  };
}

function handleUpdateEntry_(body) {
  const id = Number(body.id);
  const entries = getEntries_(true);
  const existing = entries.find(function (e) { return e.id === id; });
  if (!existing) return { ok: false, statusCode: 404, error: 'Entry not found.' };

  const category = (body.category === 'dinner' || body.category === 'dessert') ? body.category : existing.category;
  const dishNum = (Number(body.dish_number) > 0) ? Math.floor(Number(body.dish_number)) : existing.dish_number;
  const chefName = String(body.chef_name || '').trim() || existing.chef_name;
  const lasagnaName = String(body.lasagna_name || '').trim() || existing.lasagna_name;
  const notes = body.notes !== undefined ? String(body.notes).trim() : existing.notes;
  const isActive = typeof body.is_active === 'boolean' ? body.is_active : existing.is_active;
  const now = new Date().toISOString();

  const sheet = getSpreadsheet_().getSheetByName('Entries');
  sheet.getRange(existing._row, 1, 1, 9).setValues([[
    existing.id, category, dishNum, chefName, lasagnaName, notes, isActive, existing.created_at, now,
  ]]);

  return {
    ok: true,
    statusCode: 200,
    entry: {
      id: existing.id,
      category: category,
      dish_number: dishNum,
      chef_name: chefName,
      lasagna_name: lasagnaName,
      notes: notes,
      is_active: isActive,
      created_at: existing.created_at,
      updated_at: now,
    },
  };
}

function handleDeleteEntry_(body) {
  const id = Number(body.id);
  const entries = getEntries_(true);
  const existing = entries.find(function (e) { return e.id === id; });
  if (!existing) return { ok: false, statusCode: 404, error: 'Entry not found.' };

  const ballots = getBallots_();
  const votesCount = ballots.filter(function (b) {
    return b.dinner_entry_id === id || b.dessert_entry_id === id;
  }).length;

  if (votesCount > 0) {
    return {
      ok: false,
      statusCode: 409,
      error: 'This entry already has ' + votesCount + ' vote(s). Hide it instead of deleting so vote totals stay intact.',
    };
  }

  getSpreadsheet_().getSheetByName('Entries').deleteRow(existing._row);
  return { ok: true, statusCode: 200 };
}

function handleUpdateSettings_(body) {
  if (body.reveal_at && isNaN(Date.parse(body.reveal_at))) {
    return { ok: false, statusCode: 400, error: 'Invalid reveal date/time.' };
  }
  saveSettings_(body);
  const ballots = getBallots_();
  return { ok: true, statusCode: 200, status: buildEventStatus_(ballots.length, true) };
}

function handleDeleteBallot_(body) {
  const id = Number(body.id);
  const ballots = getBallots_();
  const target = ballots.find(function (b) { return b.id === id; });
  if (!target) return { ok: false, statusCode: 404, error: 'Ballot not found.' };
  getSpreadsheet_().getSheetByName('Ballots').deleteRow(target._row);
  return { ok: true, statusCode: 200 };
}

function handleResetBallots_(body) {
  if (body.confirm !== 'RESET') {
    return { ok: false, statusCode: 400, error: 'Type RESET to confirm clearing all ballots.' };
  }
  const sheet = getSpreadsheet_().getSheetByName('Ballots');
  const lastRow = sheet.getLastRow();
  const removed = Math.max(0, lastRow - 1);
  if (removed > 0) {
    sheet.deleteRows(2, removed);
  }
  return { ok: true, statusCode: 200, removed: removed };
}
