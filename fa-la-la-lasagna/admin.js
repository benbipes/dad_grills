(() => {
  const $ = (id) => document.getElementById(id);
  const API = window.LasagnaAPI;

  const state = {
    authenticated: false,
    addCategory: 'dinner',
    filter: 'all',
    spoilersVisible: true,
    autoRefresh: true,
    lastBallotCount: null,
    qrRendered: false,
    data: null,
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  let toastTimer = null;
  function showToast(msg, isError = false) {
    const el = $('toast');
    el.textContent = msg;
    el.className = `toast show${isError ? ' error' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function isLikelyTBD(lasagnaName = '') {
    const s = String(lasagnaName).toLowerCase();
    return /(no clue|not sure|working on|pinterest|tbd|to be determined|if i can find|unknown)/.test(s);
  }

  function toDatetimeLocalValue(isoStr) {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fromDatetimeLocalToIsoWithOffset(localVal) {
    const d = new Date(localVal);
    if (Number.isNaN(d.getTime())) return null;
    const offsetMin = -d.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const absMin = Math.abs(offsetMin);
    const oh = String(Math.floor(absMin / 60)).padStart(2, '0');
    const om = String(absMin % 60).padStart(2, '0');
    return `${localVal}:00${sign}${oh}:${om}`;
  }

  async function loadDashboard({ silent = false } = {}) {
    const { ok, status, data } = await API.getAdminDashboard();

    if (data?.unconfigured) {
      $('admin-setup-banner').classList.remove('hidden');
      showLogin();
      return false;
    }
    $('admin-setup-banner').classList.add('hidden');

    if (status === 401) {
      showLogin();
      return false;
    }
    if (!ok) {
      if (!silent) showToast(data.error || 'Could not load dashboard.', true);
      return false;
    }

    const prevCount = state.lastBallotCount;
    const newCount = data.status?.total_ballots ?? 0;
    state.lastBallotCount = newCount;

    state.authenticated = true;
    state.data = data;
    $('login-panel').classList.add('hidden');
    $('dashboard').classList.remove('hidden');
    $('logout-btn').classList.remove('hidden');

    renderDashboard({ preserveForms: silent });

    if (silent && prevCount !== null && newCount > prevCount) {
      const diff = newCount - prevCount;
      showToast(`🗳️ ${diff === 1 ? 'New ballot received!' : `${diff} new ballots received!`} (Total: ${newCount})`);
    }
    return true;
  }

  function showLogin() {
    state.authenticated = false;
    state.lastBallotCount = null;
    $('login-panel').classList.remove('hidden');
    $('dashboard').classList.add('hidden');
    $('logout-btn').classList.add('hidden');
  }

  function syncAddDishNumber() {
    if (!state.data?.next_numbers) return;
    const input = $('add-dish-num');
    if (document.activeElement !== input) {
      input.value = state.data.next_numbers[state.addCategory] || 1;
    }
  }

  function updateAutoRefreshUI() {
    const pill = $('live-status-pill');
    const label = $('live-status-label');
    const btn = $('toggle-autorefresh-btn');
    if (!pill || !label || !btn) return;
    pill.classList.toggle('paused', !state.autoRefresh);
    label.textContent = state.autoRefresh ? 'Live • 3s' : 'Paused';
    btn.textContent = state.autoRefresh ? '⏸ Pause' : '▶ Resume';
  }

  function renderDashboard({ preserveForms = false } = {}) {
    const { status, entries, standings, vote_log } = state.data;

    const activeDinner = entries.filter((e) => e.category === 'dinner' && e.is_active).length;
    const activeDessert = entries.filter((e) => e.category === 'dessert' && e.is_active).length;

    $('stat-dinner').textContent = String(activeDinner);
    $('stat-dessert').textContent = String(activeDessert);
    $('stat-ballots').textContent = String(status.total_ballots);

    syncAddDishNumber();
    renderEntries(entries);
    renderSettings(status, { preserveInputs: preserveForms });
    renderStandings(standings);
    renderVoteLog(vote_log);
    updateAutoRefreshUI();

    const updatedEl = $('live-updated-at');
    if (updatedEl) {
      updatedEl.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`;
    }

    if (!state.qrRendered) {
      const voteUrl = API.getVotingBaseUrl();
      $('share-url-text').textContent = voteUrl;
      $('admin-qr-img').src = API.getQrImageUrl(voteUrl);
      state.qrRendered = true;
    }
  }

  function renderEntries(entries) {
    const tbdEntries = entries.filter((e) => e.is_active && isLikelyTBD(e.lasagna_name));
    const tbdPill = $('tbd-count-pill');
    if (tbdEntries.length > 0) {
      tbdPill.textContent = `${tbdEntries.length} Need ${tbdEntries.length === 1 ? 'Name' : 'Names'}`;
      tbdPill.classList.remove('hidden');
    } else {
      tbdPill.classList.add('hidden');
    }

    let filtered = entries;
    if (state.filter === 'tbd') filtered = tbdEntries;
    else if (state.filter === 'dinner') filtered = entries.filter((e) => e.category === 'dinner');
    else if (state.filter === 'dessert') filtered = entries.filter((e) => e.category === 'dessert');

    const listEl = $('admin-entries-list');
    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="empty-state">No entries match this filter.</div>';
      return;
    }

    listEl.innerHTML = filtered.map((e) => {
      const tbd = e.is_active && isLikelyTBD(e.lasagna_name);
      return `
        <div class="admin-entry-row${e.is_active ? '' : ' inactive'}">
          <div style="flex: 1; min-width: 0;">
            <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 3px;">
              <span class="cat-pill ${e.category}">${e.category === 'dinner' ? '🍝 Dinner' : '🍰 Dessert'} #${e.dish_number}</span>
              ${tbd ? '<span class="tbd-badge">Needs Name</span>' : ''}
              ${!e.is_active ? '<span class="tbd-badge" style="background:#E5E7EB;color:#374151;">Hidden</span>' : ''}
            </div>
            <div style="font-weight: 800; font-size: 15px; word-break: break-word;">${escapeHtml(e.lasagna_name)}</div>
            <div style="font-size: 13px; color: var(--ink-muted);">
              Chef: ${escapeHtml(e.chef_name)}${e.notes ? ` · <em>${escapeHtml(e.notes)}</em>` : ''}
            </div>
          </div>
          <div class="action-row" style="flex-shrink: 0;">
            <button type="button" class="btn btn-outline btn-sm" data-edit-id="${e.id}">Edit</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-id="${e.id}">✕</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderSettings(status, { preserveInputs = false } = {}) {
    if (!preserveInputs) {
      $('setting-voting').value = status.voting_mode || 'auto';
      $('setting-results').value = status.results_mode || 'auto';
      $('setting-reveal-at').value = toDatetimeLocalValue(status.reveal_at);
    }

    const revealDate = new Date(status.reveal_at);
    const revealHuman = Number.isNaN(revealDate.getTime())
      ? status.reveal_at
      : revealDate.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

    let resultsLabel = `🏆 Live After Voting (Public at ${escapeHtml(revealHuman)})`;
    if (status.results_mode === 'hidden') resultsLabel = '🔒 Hidden from Guests';
    else if (status.results_revealed) resultsLabel = '🏆 Public for Everyone';

    $('status-summary').innerHTML = `
      Current live state:
      <strong>${status.voting_open ? '🟢 Voting Open' : '🔴 Voting Closed'}</strong> ·
      <strong>${resultsLabel}</strong>
    `;
  }

  function renderStandings(standings) {
    const leaderSummary = $('live-leader-summary');
    if (leaderSummary) {
      if (standings.total_ballots === 0) {
        leaderSummary.textContent = 'Waiting for the first ballot…';
      } else {
        const dLead = standings.dinner_winners.length > 0
          ? standings.dinner_winners.map((w) => w.lasagna_name).join(' & ')
          : '—';
        const sLead = standings.dessert_winners.length > 0
          ? standings.dessert_winners.map((w) => w.lasagna_name).join(' & ')
          : '—';
        leaderSummary.innerHTML = state.spoilersVisible
          ? `<strong>Leaders:</strong> 🍝 ${escapeHtml(dLead)} · 🍰 ${escapeHtml(sLead)}`
          : `<strong>${standings.total_ballots}</strong> ${standings.total_ballots === 1 ? 'ballot' : 'ballots'} recorded (standings hidden)`;
      }
    }

    const renderList = (title, emoji, rows, cat) => {
      const maxVotes = rows.reduce((m, r) => Math.max(m, r.votes), 0);
      return `
        <div style="margin-bottom: 14px;">
          <div style="font-weight: 800; font-size: 15px; margin-bottom: 8px; color: var(--pine-dark);">${emoji} ${title}</div>
          ${rows.map((r) => {
            const pctWidth = maxVotes > 0 ? Math.max(r.votes > 0 ? 6 : 0, Math.round((r.votes / maxVotes) * 100)) : 0;
            return `
              <div class="lb-row">
                <div class="lb-top">
                  <div class="lb-name-wrap">
                    <span class="lb-rank">${r.rank ? `#${r.rank}` : '—'}</span>
                    <div>
                      <div class="lb-lasagna">#${r.dish_number} ${escapeHtml(r.lasagna_name)}</div>
                      <div class="lb-chef">${escapeHtml(r.chef_name)}</div>
                    </div>
                  </div>
                  <div class="lb-score">${r.votes} (${r.percentage}%)</div>
                </div>
                <div class="lb-bar-track">
                  <div class="lb-bar-fill ${cat}" style="width: ${pctWidth}%"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    };

    const el = $('admin-standings');
    el.innerHTML =
      renderList('Dinner Lasagnas', '🍝', standings.dinner, 'dinner') +
      renderList('Dessert Lasagnas', '🍰', standings.dessert, 'dessert');
    el.classList.toggle('spoiler-blur', !state.spoilersVisible);
  }

  function renderVoteLog(rows) {
    const body = $('vote-log-body');
    if (!rows || rows.length === 0) {
      body.innerHTML = '<tr><td colspan="6" class="empty-state">No ballots cast yet.</td></tr>';
      return;
    }

    body.innerHTML = rows.map((r) => {
      const dt = new Date(r.created_at);
      const timeStr = Number.isNaN(dt.getTime())
        ? r.created_at
        : dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });

      return `
        <tr>
          <td><strong>#${r.id}</strong></td>
          <td style="white-space: nowrap;">${escapeHtml(timeStr)}</td>
          <td>
            <strong>${escapeHtml(r.dinner_lasagna_name || '—')}</strong><br />
            <span style="color: var(--ink-muted); font-size: 12px;">${escapeHtml(r.dinner_chef_name || '')}</span>
          </td>
          <td>
            <strong>${escapeHtml(r.dessert_lasagna_name || '—')}</strong><br />
            <span style="color: var(--ink-muted); font-size: 12px;">${escapeHtml(r.dessert_chef_name || '')}</span>
          </td>
          <td style="font-size: 12px; color: var(--ink-muted); white-space: nowrap;">${escapeHtml(r.device_info || '—')}</td>
          <td>
            <button type="button" class="btn btn-danger btn-sm" data-del-ballot="${r.id}" title="Delete ballot">✕</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  function openEditModal(entry) {
    $('edit-id').value = entry.id;
    $('edit-category').value = entry.category;
    $('edit-dish-num').value = entry.dish_number;
    $('edit-chef').value = entry.chef_name;
    $('edit-lasagna').value = entry.lasagna_name;
    $('edit-notes').value = entry.notes || '';
    $('edit-active').value = entry.is_active ? 'true' : 'false';
    $('edit-modal').classList.add('open');
  }

  function closeEditModal() {
    $('edit-modal').classList.remove('open');
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('pin-input').value.trim();
    const { ok, data } = await API.adminLogin(pin);
    if (!ok) {
      showToast(data.error || 'Incorrect PIN', true);
      $('pin-input').select();
      return;
    }
    $('pin-input').value = '';
    showToast('Welcome to Host Admin! 🎄');
    await loadDashboard();
  });

  $('logout-btn').addEventListener('click', async () => {
    await API.adminLogout();
    showLogin();
    showToast('Logged out');
  });

  document.querySelectorAll('[data-add-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.addCategory = btn.dataset.addCat;
      document.querySelectorAll('[data-add-cat]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      syncAddDishNumber();
    });
  });

  $('add-entry-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      category: state.addCategory,
      dish_number: Number($('add-dish-num').value),
      chef_name: $('add-chef').value.trim(),
      lasagna_name: $('add-lasagna').value.trim(),
      notes: $('add-notes').value.trim(),
    };
    const { ok, data } = await API.addEntry(payload);
    if (!ok) {
      showToast(data.error || 'Could not add entry.', true);
      return;
    }
    $('add-chef').value = '';
    $('add-lasagna').value = '';
    $('add-notes').value = '';
    showToast(`Added "${data.entry.lasagna_name}" to live ballot!`);
    await loadDashboard();
  });

  document.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filter = btn.dataset.filter;
      document.querySelectorAll('.filter-btn').forEach((b) => {
        b.className = b === btn ? 'btn btn-pine btn-sm filter-btn' : 'btn btn-outline btn-sm filter-btn';
      });
      if (state.data) renderEntries(state.data.entries);
    });
  });

  $('admin-entries-list').addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-id]');
    if (editBtn && state.data) {
      const id = Number(editBtn.dataset.editId);
      const entry = state.data.entries.find((item) => item.id === id);
      if (entry) openEditModal(entry);
      return;
    }

    const delBtn = e.target.closest('[data-delete-id]');
    if (delBtn && state.data) {
      const id = Number(delBtn.dataset.deleteId);
      const entry = state.data.entries.find((item) => item.id === id);
      if (!entry) return;
      if (!confirm(`Remove "${entry.lasagna_name}" by ${entry.chef_name}?`)) return;
      const { ok, data } = await API.deleteEntry(id);
      if (!ok) {
        showToast(data.error || 'Could not delete entry.', true);
        return;
      }
      showToast('Entry removed.');
      await loadDashboard();
    }
  });

  $('cancel-edit-btn').addEventListener('click', closeEditModal);
  $('edit-modal').addEventListener('click', (e) => {
    if (e.target === $('edit-modal')) closeEditModal();
  });

  $('edit-entry-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = Number($('edit-id').value);
    const payload = {
      category: $('edit-category').value,
      dish_number: Number($('edit-dish-num').value),
      chef_name: $('edit-chef').value.trim(),
      lasagna_name: $('edit-lasagna').value.trim(),
      notes: $('edit-notes').value.trim(),
      is_active: $('edit-active').value === 'true',
    };
    const { ok, data } = await API.updateEntry(id, payload);
    if (!ok) {
      showToast(data.error || 'Could not update entry.', true);
      return;
    }
    closeEditModal();
    showToast(`Updated "${data.entry.lasagna_name}"!`);
    await loadDashboard();
  });

  $('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const revealIso = fromDatetimeLocalToIsoWithOffset($('setting-reveal-at').value);
    if (!revealIso) {
      showToast('Please select a valid reveal date and time.', true);
      return;
    }
    const payload = {
      voting_mode: $('setting-voting').value,
      results_mode: $('setting-results').value,
      reveal_at: revealIso,
    };
    const { ok, data } = await API.updateSettings(payload);
    if (!ok) {
      showToast(data.error || 'Could not save settings.', true);
      return;
    }
    showToast('Event controls saved!');
    await loadDashboard();
  });

  $('toggle-spoilers-btn').addEventListener('click', () => {
    state.spoilersVisible = !state.spoilersVisible;
    $('toggle-spoilers-btn').textContent = state.spoilersVisible ? '🙈 Hide' : '👁️ Show';
    if (state.data) renderStandings(state.data.standings);
  });

  $('toggle-autorefresh-btn').addEventListener('click', () => {
    state.autoRefresh = !state.autoRefresh;
    updateAutoRefreshUI();
    showToast(state.autoRefresh ? 'Live auto-refresh resumed (every 3s)' : 'Auto-refresh paused');
    if (state.autoRefresh) loadDashboard({ silent: true });
  });

  $('refresh-btn').addEventListener('click', async () => {
    await loadDashboard();
    showToast('Refreshed!');
  });

  $('export-csv-btn').addEventListener('click', () => {
    API.exportCsv(state.data?.vote_log || []);
  });

  $('vote-log-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-ballot]');
    if (!btn) return;
    const id = Number(btn.dataset.delBallot);
    if (!confirm(`Delete Ballot #${id} from the vote log?`)) return;
    const { ok, data } = await API.deleteBallot(id);
    if (!ok) {
      showToast(data.error || 'Could not delete ballot.', true);
      return;
    }
    showToast(`Deleted Ballot #${id}.`);
    await loadDashboard();
  });

  $('reset-votes-btn').addEventListener('click', async () => {
    const answer = prompt('This permanently clears ALL cast ballots (great for resetting after pre-party testing). Type RESET to confirm:');
    if (answer !== 'RESET') return;
    const { ok, data } = await API.resetBallots('RESET');
    if (!ok) {
      showToast(data.error || 'Could not reset votes.', true);
      return;
    }
    showToast(`Cleared ${data.removed} ballot(s).`);
    await loadDashboard();
  });

  $('copy-link-btn').addEventListener('click', async () => {
    const url = API.getVotingBaseUrl();
    try {
      await navigator.clipboard.writeText(url);
      showToast('Voting link copied!');
    } catch {
      showToast(url);
    }
  });

  loadDashboard();
  setInterval(() => {
    if (state.authenticated && state.autoRefresh && !document.hidden) {
      loadDashboard({ silent: true });
    }
  }, 3000);
})();
