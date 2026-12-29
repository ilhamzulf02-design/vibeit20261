(function () {
  const api = window.SoftSmithAPI;

  async function requireAuth() {
    if (!api.getAccessToken()) {
      location.href = location.pathname.includes('/pages/') ? 'login.html' : 'pages/login.html';
      return null;
    }
    try {
      const data = await api.request('/api/auth/me');
      api.saveSession({ user: data.user });
      return data.user;
    } catch {
      api.clearSession();
      location.href = location.pathname.includes('/pages/') ? 'login.html' : 'pages/login.html';
      return null;
    }
  }

  async function redirectIfAuthenticated(target = 'pages/dashboard.html') {
    if (!api.getAccessToken()) return;
    try {
      await api.request('/api/auth/me', { skipRedirect: true });
      location.href = target;
    } catch {
      api.clearSession();
    }
  }

  window.AuthGuard = { requireAuth, redirectIfAuthenticated };
})();
