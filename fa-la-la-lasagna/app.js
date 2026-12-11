(() => {
  const VOTER_TOKEN_KEY = 'lasagna_voter_token_v1';
  const API = window.LasagnaAPI;

  const state = {
    status: null,
    dinner: [],
    dessert: [],
    ballot: null,
    selectedDinnerId: null,
    selectedDessertId: null,
    activeTab: 'vote',
    serverClockOffsetMs: 0,
    resultsData: null,
    hasCelebratedResults: false,
    submitting: false,
  };

  const $ = (id) => document.getElementById(id);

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
    toastTimer = setTimeout(() => {
      el.classList.remove('show');
    }, 3200);
  }

  function getOrCreateVoterToken() {
    try {
      let token = localStorage.getItem(VOTER_TOKEN_KEY);
      if (!token) {
        token = (crypto.randomUUID ? crypto.randomUUID() : `v_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`);
        localStorage.setItem(VOTER_TOKEN_KEY, token);
      }
      return token;
    } catch {
      return null;
    }
  }

  function saveVoterToken(token) {
    if (!token) return;
    try {
      localStorage.setItem(VOTER_TOKEN_KEY, token);
    } catch {
      // ignore storage errors
    }
  }

  function formatRevealLabel(isoStr) {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '8:00 PM';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  async function loadBootstrap({ silent = false } = {}) {
    try {
      const voterToken = getOrCreateVoterToken();
      const { ok, data } = await API.bootstrap(voterToken);

      if (data?.unconfigured) {
        $('setup-needed-banner').classList.remove('hidden');
        $('dinner-list').innerHTML = '<div class="empty-state">Connect your Google Sheet Web App URL in <code>config.js</code> to load live entries.</div>';
        $('dessert-list').innerHTML = '<div class="empty-state">Connect your Google Sheet Web App URL in <code>config.js</code> to load live entries.</div>';
        return;
      }
      $('setup-needed-banner').classList.add('hidden');

      if (!ok) {
        if (!silent) showToast(data.error || 'Could not load entries.', true);
        return;
      }

      state.status = data.status;
      state.dinner = data.dinner || [];
      state.dessert = data.dessert || [];
      state.ballot = data.ballot || null;

      if (data.status?.server_now) {
        const serverMs = Date.parse(data.status.server_now);
        if (Number.isFinite(serverMs)) {
          state.serverClockOffsetMs = serverMs - Date.now();
        }
      }

      if (state.ballot) {
        state.selectedDinnerId = state.ballot.dinner_entry_id;
        state.selectedDessertId = state.ballot.dessert_entry_id;
      } else {
        if (state.selectedDinnerId && !state.dinner.some((e) => e.id === state.selectedDinnerId)) {
          state.selectedDinnerId = null;
        }
        if (state.selectedDessertId && !state.dessert.some((e) => e.id === state.selectedDessertId)) {
          state.selectedDessertId = null;
        }
      }

      renderHeader();
      renderVoteView();
      updateStickyBar();

      if (state.activeTab === 'results' || state.status?.can_view_results || state.status?.results_revealed) {
        await loadResults();
      }
    } catch {
      if (!silent) showToast('Could not connect to server. Pull to refresh.', true);
    }
  }

  async function loadResults() {
    try {
      const voterToken = getOrCreateVoterToken();
      const { ok, data } = await API.getResults(voterToken);
      if (!ok) return;
      state.status = data.status || state.status;
      state.resultsData = data;
      renderHeader();
      renderResultsView();
      if (data.unlocked && state.activeTab === 'results' && !state.hasCelebratedResults) {
        state.hasCelebratedResults = true;
        launchConfetti();
      }
    } catch {
      // ignore transient error
    }
  }

  function renderHeader() {
    if (!state.status) return;
    $('event-title').textContent = state.status.event_title || 'Fa la la la lasagna!';
    $('event-subtitle').textContent = state.status.event_subtitle || "Domico's Lodge • Sunday, Dec 13 at 4:00 PM";

    const pillVoting = $('pill-voting');
    if (state.status.voting_open) {
      pillVoting.textContent = 'Voting Open';
      pillVoting.className = 'meta-pill live-dot';
    } else {
      pillVoting.textContent = 'Voting Closed';
      pillVoting.className = 'meta-pill closed-dot';
    }

    const revealTimeStr = formatRevealLabel(state.status.reveal_at);
    const pillReveal = $('pill-reveal');
    const tabIcon = $('tab-results-icon');
    const tabBadge = $('tab-results-badge');
    const canView = Boolean(state.status.can_view_results || state.status.results_revealed);

    if (canView) {
      pillReveal.textContent = state.status.voting_open ? '🏆 Live Results Unlocked' : '🏆 Final Results Live!';
      tabIcon.textContent = '🏆';
      tabBadge.textContent = 'LIVE';
      tabBadge.className = 'tab-badge unlocked';
    } else if (state.status.results_mode === 'hidden') {
      pillReveal.textContent = `🏆 Results at ${revealTimeStr}`;
      tabIcon.textContent = '🔒';
      tabBadge.textContent = revealTimeStr.replace(':00 ', ' ');
      tabBadge.className = 'tab-badge';
    } else {
      pillReveal.textContent = `🏆 Results After Voting • Final ${revealTimeStr}`;
      tabIcon.textContent = '🔒';
      tabBadge.textContent = 'VOTE';
      tabBadge.className = 'tab-badge';
    }
  }

  function renderEntryList(containerId, countId, entries, category) {
    const container = $(containerId);
    const countEl = $(countId);
    countEl.textContent = `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`;

    if (entries.length === 0) {
      container.innerHTML = `<div class="empty-state">No ${category} lasagnas entered yet.</div>`;
      return;
    }

    const selectedId = category === 'dinner' ? state.selectedDinnerId : state.selectedDessertId;
    const locked = Boolean(state.ballot) || !state.status?.voting_open;

    container.innerHTML = entries.map((entry) => {
      const isSelected = selectedId === entry.id;
      return `
        <button
          type="button"
          class="entry-card ${category}${isSelected ? ' selected' : ''}"
          data-category="${category}"
          data-id="${entry.id}"
          role="radio"
          aria-checked="${isSelected ? 'true' : 'false'}"
          ${locked ? 'disabled' : ''}
        >
          <div class="dish-num">#${escapeHtml(entry.dish_number)}</div>
          <div class="entry-body">
            <div class="entry-lasagna">${escapeHtml(entry.lasagna_name)}</div>
            <div class="entry-chef">Chef: ${escapeHtml(entry.chef_name)}</div>
            ${entry.notes ? `<div class="entry-notes">${escapeHtml(entry.notes)}</div>` : ''}
          </div>
          <div class="entry-radio" aria-hidden="true">${isSelected ? '✓' : ''}</div>
        </button>
      `;
    }).join('');
  }

  function renderVoteView() {
    const confirmedEl = $('ballot-confirmed');
    const closedEl = $('voting-closed-banner');

    if (state.ballot) {
      confirmedEl.classList.remove('hidden');
      const revealTimeStr = formatRevealLabel(state.status?.reveal_at);
      const canView = Boolean(state.status?.can_view_results || state.status?.results_revealed);
      const actionLabel = canView
        ? '🏆 View Live Results'
        : `⏳ See ${revealTimeStr} Countdown`;

      confirmedEl.innerHTML = `
        <div class="voted-header">
          <div class="voted-check" aria-hidden="true">✓</div>
          <div>
            <h3 class="voted-title">Your Ballot Is In!</h3>
            <p class="voted-sub">Thanks for voting at Domico's Lodge. 1 ballot per device.</p>
          </div>
        </div>
        <div class="ballot-summary-grid">
          <div class="ballot-pick-box">
            <div class="ballot-pick-label">🍝 Dinner Pick</div>
            <div class="ballot-pick-name">${escapeHtml(state.ballot.dinner_lasagna_name || '—')}</div>
            <div class="ballot-pick-chef">${state.ballot.dinner_chef_name ? `Chef: ${escapeHtml(state.ballot.dinner_chef_name)}` : ''}</div>
          </div>
          <div class="ballot-pick-box dessert">
            <div class="ballot-pick-label">🍰 Dessert Pick</div>
            <div class="ballot-pick-name">${escapeHtml(state.ballot.dessert_lasagna_name || '—')}</div>
            <div class="ballot-pick-chef">${state.ballot.dessert_chef_name ? `Chef: ${escapeHtml(state.ballot.dessert_chef_name)}` : ''}</div>
          </div>
        </div>
        <div style="margin-top: 14px;">
          <button type="button" class="btn btn-pine btn-sm" id="jump-to-results-btn" style="width: 100%;">
            ${actionLabel}
          </button>
        </div>
      `;
      const jumpBtn = $('jump-to-results-btn');
      if (jumpBtn) {
        jumpBtn.addEventListener('click', () => switchTab('results'));
      }
      closedEl.classList.add('hidden');
    } else {
      confirmedEl.classList.add('hidden');
      if (state.status && !state.status.voting_open) {
        closedEl.classList.remove('hidden');
      } else {
        closedEl.classList.add('hidden');
      }
    }

    renderEntryList('dinner-list', 'dinner-count', state.dinner, 'dinner');
    renderEntryList('dessert-list', 'dessert-count', state.dessert, 'dessert');
  }

  function updateStickyBar() {
    const bar = $('sticky-bar');
    const showBar = state.activeTab === 'vote' && !state.ballot && state.status?.voting_open;

    if (!showBar) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');

    const dinnerEntry = state.dinner.find((e) => e.id === state.selectedDinnerId);
    const dessertEntry = state.dessert.find((e) => e.id === state.selectedDessertId);

    $('sticky-dinner').innerHTML = dinnerEntry
      ? `<span class="dot-ok">✓</span> Dinner: <strong>#${dinnerEntry.dish_number} ${escapeHtml(dinnerEntry.lasagna_name)}</strong>`
      : `<span class="dot-need">○</span> Dinner: <strong>Pick 1</strong>`;

    $('sticky-dessert').innerHTML = dessertEntry
      ? `<span class="dot-ok">✓</span> Dessert: <strong>#${dessertEntry.dish_number} ${escapeHtml(dessertEntry.lasagna_name)}</strong>`
      : `<span class="dot-need">○</span> Dessert: <strong>Pick 1</strong>`;

    const needDinner = state.dinner.length > 0 && !dinnerEntry;
    const needDessert = state.dessert.length > 0 && !dessertEntry;
    const btn = $('submit-vote-btn');
    btn.disabled = state.submitting;

    if (state.submitting) {
      btn.textContent = 'Saving…';
    } else if (!needDinner && !needDessert) {
      btn.textContent = 'Cast Vote 🎄';
    } else if (needDinner && !needDessert) {
      btn.textContent = 'Pick Dinner';
    } else if (!needDinner && needDessert) {
      btn.textContent = 'Pick Dessert';
    } else {
      btn.textContent = 'Cast Vote';
    }
  }

  function renderChampionCard(title, emoji, winners, totalCategoryVotes) {
    if (!winners || winners.length === 0) {
      return `
        <div class="champion-card">
          <div class="champion-cat">${emoji} ${title}</div>
          <div class="champion-trophy">🍽️</div>
          <div class="champion-lasagna">No votes yet</div>
          <div class="champion-chef">Waiting for the first ballot</div>
        </div>
      `;
    }
    const isTie = winners.length > 1;
    const names = winners.map((w) => escapeHtml(w.lasagna_name)).join(' & ');
    const chefs = winners.map((w) => escapeHtml(w.chef_name)).join(' & ');
    const votes = winners[0].votes;
    const pct = totalCategoryVotes > 0 ? Math.round((votes / totalCategoryVotes) * 100) : 0;

    return `
      <div class="champion-card">
        <div class="champion-cat">${emoji} ${isTie ? `${title} (Tie!)` : title}</div>
        <div class="champion-trophy">🏆</div>
        <div class="champion-lasagna">${names}</div>
        <div class="champion-chef">by ${chefs}</div>
        <div class="champion-votes">${votes} ${votes === 1 ? 'vote' : 'votes'} (${pct}%)</div>
      </div>
    `;
  }

  function renderLeaderboardSection(title, emoji, rows, category) {
    const maxVotes = rows.reduce((m, r) => Math.max(m, r.votes), 0);
    const itemsHtml = rows.length === 0
      ? '<div class="empty-state">No entries in this category.</div>'
      : rows.map((row) => {
          const widthPct = maxVotes > 0 ? Math.max(row.votes > 0 ? 6 : 0, Math.round((row.votes / maxVotes) * 100)) : 0;
          const rankLabel = row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : (row.rank ? `#${row.rank}` : '—');
          return `
            <div class="lb-row">
              <div class="lb-top">
                <div class="lb-name-wrap">
                  <span class="lb-rank${row.rank === 1 ? ' top1' : ''}">${rankLabel}</span>
                  <div>
                    <div class="lb-lasagna">#${escapeHtml(row.dish_number)} ${escapeHtml(row.lasagna_name)}</div>
                    <div class="lb-chef">${escapeHtml(row.chef_name)}</div>
                  </div>
                </div>
                <div class="lb-score">${row.votes} ${row.votes === 1 ? 'vote' : 'votes'} · ${row.percentage}%</div>
              </div>
              <div class="lb-bar-track">
                <div class="lb-bar-fill ${category}" style="width: ${widthPct}%"></div>
              </div>
            </div>
          `;
        }).join('');

    return `
      <div class="leaderboard-card">
        <h3><span>${emoji} ${title}</span></h3>
        ${itemsHtml}
      </div>
    `;
  }

  function renderResultsView() {
    const lockedEl = $('results-locked');
    const unlockedEl = $('results-unlocked');

    const unlocked = Boolean(state.resultsData?.unlocked);
    if (!unlocked) {
      lockedEl.classList.remove('hidden');
      unlockedEl.classList.add('hidden');

      const totalBallots = state.status?.total_ballots ?? 0;
      $('locked-ballots-pill').textContent = `${totalBallots} ${totalBallots === 1 ? 'ballot' : 'ballots'} cast so far`;
      const revealTimeStr = formatRevealLabel(state.status?.reveal_at);
      const isHostHidden = state.status?.results_mode === 'hidden';
      const ctaWrap = $('locked-vote-cta-wrap');

      if (isHostHidden || state.ballot || !state.status?.voting_open) {
        $('locked-heading').textContent = `Results Unlock at ${revealTimeStr}`;
        $('locked-copy').textContent = `The host has results tucked away for now. Check back at ${revealTimeStr} for the big reveal!`;
        if (ctaWrap) ctaWrap.classList.add('hidden');
      } else {
        $('locked-heading').textContent = 'Vote to Unlock Live Results';
        $('locked-copy').textContent = `Cast your ballot for 1 Dinner Lasagna and 1 Dessert Lasagna to view live standings right away — final results lock in at ${revealTimeStr}!`;
        if (ctaWrap) ctaWrap.classList.remove('hidden');
      }
      updateCountdownTick();
      return;
    }

    lockedEl.classList.add('hidden');
    unlockedEl.classList.remove('hidden');

    const s = state.resultsData.standings;
    const isLiveVoting = Boolean(state.status?.voting_open);
    const updatedClock = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    unlockedEl.innerHTML = `
      <div class="winner-banner">
        <div style="text-align: center; margin-bottom: 10px;">
          ${isLiveVoting
            ? `<span class="live-status-pill on-dark"><span class="pulse-dot"></span>Live Results • Auto-Updating</span>`
            : `<div class="winner-banner-eyebrow">🎄 Domico's Lodge Official Winners 🎄</div>`
          }
        </div>
        <h2>${isLiveVoting ? 'Current Leaders' : 'Fa la la la lasagna! Champions'}</h2>
        <div class="champions-grid">
          ${renderChampionCard(isLiveVoting ? 'Leading Dinner' : 'Best Dinner Lasagna', '🍝', s.dinner_winners, s.dinner_total_votes)}
          ${renderChampionCard(isLiveVoting ? 'Leading Dessert' : 'Best Dessert Lasagna', '🍰', s.dessert_winners, s.dessert_total_votes)}
        </div>
        <div style="text-align: center; margin-top: 14px; font-size: 13px; color: rgba(255,253,249,0.85);">
          ${s.total_ballots} total ${s.total_ballots === 1 ? 'ballot' : 'ballots'} counted${isLiveVoting ? ` · Updated ${updatedClock}` : ''}
        </div>
      </div>

      ${renderLeaderboardSection('Dinner Lasagna Standings', '🍝', s.dinner, 'dinner')}
      ${renderLeaderboardSection('Dessert Lasagna Standings', '🍰', s.dessert, 'dessert')}
    `;
  }

  let autoUnlockTriggered = false;
  function updateCountdownTick() {
    if (!state.status || state.status.results_revealed) return;
    const revealMs = Date.parse(state.status.reveal_at);
    if (!Number.isFinite(revealMs)) return;

    const nowMs = Date.now() + state.serverClockOffsetMs;
    const diff = Math.max(0, revealMs - nowMs);

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
    const mins = Math.floor((diff / (1000 * 60)) % 60);
    const secs = Math.floor((diff / 1000) % 60);

    $('cd-days').textContent = String(days).padStart(2, '0');
    $('cd-hours').textContent = String(hours).padStart(2, '0');
    $('cd-mins').textContent = String(mins).padStart(2, '0');
    $('cd-secs').textContent = String(secs).padStart(2, '0');

    if (diff === 0 && !autoUnlockTriggered && state.status.results_mode === 'auto') {
      autoUnlockTriggered = true;
      loadResults().then(() => loadBootstrap({ silent: true }));
    }
  }

  function switchTab(tab) {
    state.activeTab = tab;
    const isVote = tab === 'vote';

    $('tab-vote').classList.toggle('active', isVote);
    $('tab-vote').setAttribute('aria-selected', String(isVote));
    $('tab-results').classList.toggle('active', !isVote);
    $('tab-results').setAttribute('aria-selected', String(!isVote));

    $('view-vote').classList.toggle('hidden', !isVote);
    $('view-results').classList.toggle('hidden', isVote);

    updateStickyBar();

    if (!isVote) {
      loadResults();
    }
  }

  async function handleSubmitVote() {
    if (state.submitting || state.ballot) return;

    const needDinner = state.dinner.length > 0 && !state.selectedDinnerId;
    const needDessert = state.dessert.length > 0 && !state.selectedDessertId;

    if (needDinner) {
      showToast('Pick your favorite Dinner Lasagna first!', true);
      $('dinner-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (needDessert) {
      showToast('Now pick your favorite Dessert Lasagna!', true);
      $('dessert-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    state.submitting = true;
    updateStickyBar();

    try {
      const voterToken = getOrCreateVoterToken();
      const { ok, status, data } = await API.castVote({
        dinner_entry_id: state.selectedDinnerId,
        dessert_entry_id: state.selectedDessertId,
        voter_token: voterToken,
      });

      if (data.voter_token) saveVoterToken(data.voter_token);

      if (ok || status === 409) {
        state.ballot = data.ballot || state.ballot;
        state.status = data.status || state.status;
        renderHeader();
        renderVoteView();
        updateStickyBar();
        if (state.status?.can_view_results) {
          await loadResults();
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (ok) {
          showToast(
            state.status?.can_view_results
              ? 'Ballot cast! Live results are now unlocked 🎄'
              : 'Ballot cast! See you at 8:00 PM for results 🎄'
          );
          launchConfetti();
        } else {
          showToast(data.error || 'Ballot already recorded for this device.');
        }
      } else {
        showToast(data.error || 'Could not submit vote. Please try again.', true);
      }
    } catch {
      showToast('Network error submitting vote. Please try again.', true);
    } finally {
      state.submitting = false;
      updateStickyBar();
    }
  }

  function launchConfetti() {
    const canvas = $('confetti-canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const colors = ['#B8292F', '#D4A03C', '#1B3B2B', '#E8BC62', '#FFFDF9', '#2E7D55'];
    const particles = Array.from({ length: 85 }, () => ({
      x: Math.random() * window.innerWidth,
      y: -20 - Math.random() * 140,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 4,
      vx: (Math.random() - 0.5) * 3.5,
      vy: 2.8 + Math.random() * 4.2,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.2,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));

    let frame = 0;
    function tick() {
      frame += 1;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      let active = 0;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.05;
        p.rot += p.vrot;
        if (p.y < window.innerHeight + 30) active += 1;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, 1 - frame / 150);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (active > 0 && frame < 150) {
        requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    }
    requestAnimationFrame(tick);
  }

  $('tab-vote').addEventListener('click', () => switchTab('vote'));
  $('tab-results').addEventListener('click', () => switchTab('results'));
  $('submit-vote-btn').addEventListener('click', handleSubmitVote);
  const goVoteBtn = $('go-vote-btn');
  if (goVoteBtn) {
    goVoteBtn.addEventListener('click', () => switchTab('vote'));
  }

  document.addEventListener('click', (e) => {
    const card = e.target.closest('.entry-card');
    if (!card || card.disabled) return;
    const category = card.dataset.category;
    const id = Number(card.dataset.id);
    if (category === 'dinner') {
      state.selectedDinnerId = id;
      renderEntryList('dinner-list', 'dinner-count', state.dinner, 'dinner');
    } else if (category === 'dessert') {
      state.selectedDessertId = id;
      renderEntryList('dessert-list', 'dessert-count', state.dessert, 'dessert');
    }
    updateStickyBar();
  });

  loadBootstrap();
  setInterval(updateCountdownTick, 1000);
  setInterval(() => {
    if (state.activeTab === 'results' && state.resultsData?.unlocked && !document.hidden) {
      loadResults();
    }
  }, 4000);
  setInterval(() => {
    if (!document.hidden) {
      loadBootstrap({ silent: true });
    }
  }, 25000);
})();
