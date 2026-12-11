(() => {
  const ADMIN_PIN_STORAGE_KEY = 'lasagna_admin_pin_session_v1';

  function getScriptUrl() {
    const raw = (window.LASAGNA_CONFIG && window.LASAGNA_CONFIG.APPS_SCRIPT_URL) || '';
    return String(raw).trim();
  }

  function isLocalHost() {
    const host = window.location.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  }

  function getMode() {
    if (getScriptUrl()) return 'apps_script';
    if (isLocalHost()) return 'local_node';
    return 'unconfigured';
  }

  function getStoredAdminPin() {
    try {
      return sessionStorage.getItem(ADMIN_PIN_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }

  function setStoredAdminPin(pin) {
    try {
      if (pin) sessionStorage.setItem(ADMIN_PIN_STORAGE_KEY, pin);
      else sessionStorage.removeItem(ADMIN_PIN_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }

  function summarizeBrowserDevice() {
    const s = navigator.userAgent || '';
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

  // CORS-safe Google Apps Script calls (no custom headers, text/plain for POST)
  async function scriptGet(params) {
    const base = getScriptUrl();
    const qs = new URLSearchParams(params).toString();
    const res = await fetch(`${base}?${qs}`, {
      method: 'GET',
      redirect: 'follow',
    });
    const data = await res.json().catch(() => ({ ok: false, statusCode: 500, error: 'Invalid response from Google Sheets backend.' }));
    const status = Number(data.statusCode) || (res.ok ? 200 : res.status);
    return { ok: data.ok !== false && status >= 200 && status < 300, status, data };
  }

  async function scriptPost(payload) {
    const base = getScriptUrl();
    const res = await fetch(base, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({ ok: false, statusCode: 500, error: 'Invalid response from Google Sheets backend.' }));
    const status = Number(data.statusCode) || (res.ok ? 200 : res.status);
    return { ok: data.ok !== false && status >= 200 && status < 300, status, data };
  }

  async function localFetch(url, options = {}, voterToken = null) {
    const headers = {
      'Content-Type': 'application/json',
      ...(voterToken ? { 'X-Voter-Token': voterToken } : {}),
      ...(options.headers || {}),
    };
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  function unconfiguredResponse() {
    return {
      ok: false,
      status: 503,
      data: {
        error: 'Google Sheets backend URL is not connected yet. Paste your Apps Script Web App URL into config.js.',
        unconfigured: true,
      },
    };
  }

  function getVotingBaseUrl() {
    const u = new URL('./', window.location.href);
    return u.href;
  }

  function getQrImageUrl(targetUrl) {
    const url = targetUrl || getVotingBaseUrl();
    if (getMode() === 'local_node') {
      return `/api/qr?url=${encodeURIComponent(url)}`;
    }
    return `https://api.qrserver.com/v1/create-qr-code/?size=320x320&margin=12&color=163024&bgcolor=FFFDF9&data=${encodeURIComponent(url)}`;
  }

  function csvEscape(val) {
    const s = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  function exportCsv(voteLog) {
    if (getMode() === 'local_node') {
      window.location.href = '/api/admin/export.csv';
      return;
    }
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
    for (const r of (voteLog || [])) {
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
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'fa-la-la-lasagna-votes.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  window.LasagnaAPI = {
    getMode,
    getVotingBaseUrl,
    getQrImageUrl,
    exportCsv,

    async bootstrap(voterToken) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        const params = { action: 'bootstrap' };
        if (voterToken) params.voter_token = voterToken;
        return scriptGet(params);
      }
      return localFetch('/api/bootstrap', { method: 'GET' }, voterToken);
    },

    async castVote({ voter_token, dinner_entry_id, dessert_entry_id }) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        return scriptPost({
          action: 'vote',
          voter_token,
          dinner_entry_id,
          dessert_entry_id,
          device_info: summarizeBrowserDevice(),
        });
      }
      return localFetch('/api/vote', {
        method: 'POST',
        body: JSON.stringify({ voter_token, dinner_entry_id, dessert_entry_id }),
      }, voter_token);
    },

    async getResults(voterToken) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        const params = { action: 'results' };
        if (voterToken) params.voter_token = voterToken;
        return scriptGet(params);
      }
      return localFetch('/api/results', { method: 'GET' }, voterToken);
    },

    async adminLogin(pin) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        const res = await scriptPost({ action: 'admin_login', pin });
        if (res.ok) setStoredAdminPin(pin);
        return res;
      }
      return localFetch('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ pin }),
      });
    },

    async adminLogout() {
      setStoredAdminPin('');
      if (getMode() === 'local_node') {
        return localFetch('/api/admin/logout', { method: 'POST' });
      }
      return { ok: true, status: 200, data: { ok: true } };
    },

    async getAdminDashboard() {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        const pin = getStoredAdminPin();
        if (!pin) return { ok: false, status: 401, data: { error: 'Host PIN required.' } };
        const res = await scriptGet({ action: 'admin_dashboard', pin });
        if (res.status === 401) setStoredAdminPin('');
        return res;
      }
      return localFetch('/api/admin/dashboard', { method: 'GET' });
    },

    async addEntry(payload) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        return scriptPost({ action: 'add_entry', pin: getStoredAdminPin(), ...payload });
      }
      return localFetch('/api/admin/entries', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    async updateEntry(id, payload) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        return scriptPost({ action: 'update_entry', pin: getStoredAdminPin(), id, ...payload });
      }
      return localFetch(`/api/admin/entries/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },

    async deleteEntry(id) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        return scriptPost({ action: 'delete_entry', pin: getStoredAdminPin(), id });
      }
      return localFetch(`/api/admin/entries/${id}`, { method: 'DELETE' });
    },

    async updateSettings(payload) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        return scriptPost({ action: 'update_settings', pin: getStoredAdminPin(), ...payload });
      }
      return localFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },

    async deleteBallot(id) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        return scriptPost({ action: 'delete_ballot', pin: getStoredAdminPin(), id });
      }
      return localFetch(`/api/admin/ballots/${id}`, { method: 'DELETE' });
    },

    async resetBallots(confirmText) {
      const mode = getMode();
      if (mode === 'unconfigured') return unconfiguredResponse();
      if (mode === 'apps_script') {
        return scriptPost({ action: 'reset_ballots', pin: getStoredAdminPin(), confirm: confirmText });
      }
      return localFetch('/api/admin/ballots/reset', {
        method: 'POST',
        body: JSON.stringify({ confirm: confirmText }),
      });
    },
  };
})();
