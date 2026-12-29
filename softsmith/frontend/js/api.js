(function () {
  const ACCESS_KEY = 'ss_access_token';
  const REFRESH_KEY = 'ss_refresh_token';
  const USER_KEY = 'ss_user';

  let coldTimer = null;
  let coldBanner = null;
  let activeRequests = 0;

  function showColdBanner() {
    if (coldBanner) return;
    coldBanner = document.createElement('div');
    coldBanner.className = 'server-banner';
    coldBanner.setAttribute('role', 'status');
    coldBanner.textContent = 'Menghubungkan ke server... mohon tunggu sebentar.';
    document.body.prepend(coldBanner);
  }

  function hideColdBanner() {
    if (coldBanner) {
      coldBanner.remove();
      coldBanner = null;
    }
  }

  function startColdTimer() {
    activeRequests += 1;
    if (!coldTimer) {
      coldTimer = setTimeout(showColdBanner, 2500);
    }
  }

  function stopColdTimer() {
    activeRequests = Math.max(0, activeRequests - 1);
    if (activeRequests === 0) {
      clearTimeout(coldTimer);
      coldTimer = null;
      hideColdBanner();
    }
  }

  function getAccessToken() {
    return localStorage.getItem(ACCESS_KEY);
  }
  function getRefreshToken() {
    return localStorage.getItem(REFRESH_KEY);
  }
  function getStoredUser() {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) || 'null');
    } catch {
      return null;
    }
  }
  function saveSession({ accessToken, refreshToken, user }) {
    if (accessToken) localStorage.setItem(ACCESS_KEY, accessToken);
    if (refreshToken) localStorage.setItem(REFRESH_KEY, refreshToken);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  }
  function clearSession() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem('ss_cart');
  }

  function loginUrl() {
    return location.pathname.includes('/pages/') ? 'login.html' : 'pages/login.html';
  }

  async function refreshSession() {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return false;
    try {
      const res = await fetch(`${window.SOFTSMITH_API_URL}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      saveSession(data);
      return true;
    } catch {
      return false;
    }
  }

  async function request(path, options = {}, retried = false) {
    const token = getAccessToken();
    const headers = {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    };

    startColdTimer();
    try {
      const res = await fetch(`${window.SOFTSMITH_API_URL}${path}`, {
        ...options,
        headers,
      });

      if (res.status === 401 && !retried && !path.startsWith('/api/auth/')) {
        const ok = await refreshSession();
        if (ok) return request(path, options, true);
        clearSession();
        if (!options.skipRedirect) {
          location.href = loginUrl();
        }
      }

      const contentType = res.headers.get('content-type') || '';
      const payload = contentType.includes('application/json') ? await res.json() : await res.text();
      if (!res.ok) {
        const err = new Error(payload?.error || `Permintaan gagal (HTTP ${res.status}).`);
        err.status = res.status;
        err.payload = payload;
        throw err;
      }
      return payload;
    } finally {
      stopColdTimer();
    }
  }

  async function downloadFile(path, filename) {
    const token = getAccessToken();
    startColdTimer();
    try {
      const res = await fetch(`${window.SOFTSMITH_API_URL}${path}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Gagal mengunduh laporan.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      stopColdTimer();
    }
  }

  window.SoftSmithAPI = {
    request,
    downloadFile,
    downloadCsv: downloadFile,
    getAccessToken,
    getRefreshToken,
    getStoredUser,
    saveSession,
    clearSession,
  };
})();
