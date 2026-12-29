(function () {
  const NAV_ITEMS = [
    { group: 'Utama', items: [
      { href: 'dashboard.html', label: 'Dashboard' },
      { href: 'products.html', label: 'Produk' },
      { href: 'restock.html', label: 'Restock' },
      { href: 'checkout.html', label: 'Penjualan' },
      { href: 'sales-history.html', label: 'Riwayat Penjualan' },
    ]},
    { group: 'Analisis', items: [
      { href: 'finance.html', label: 'Keuangan' },
      { href: 'statistics.html', label: 'Statistik' },
    ]},
    { group: 'Sistem', items: [
      { href: 'notifications.html', label: 'Notifikasi' },
      { href: 'feedback.html', label: 'Kotak Saran' },
    ]},
  ];

  let pollTimer = null;
  let lastUnread = 0;

  function renderSimpleMarkdown(raw) {
    const escaped = window.HDD.escapeHtml(raw);
    return escaped
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/^[-*]\s+(.+)$/gm, '• $1');
  }

  function buildShell(user) {
    const current = location.pathname.split('/').pop() || 'dashboard.html';
    const root = document.getElementById('app-root');
    if (!root) return null;

    const existingMain = root.innerHTML;
    const navHtml = NAV_ITEMS.map((g) => `
      <div class="nav-group-label">${g.group}</div>
      ${g.items.map((it) => `
        <a class="nav-link" href="${it.href}" ${current === it.href ? 'aria-current="page"' : ''}>
          <span>${it.label}</span>
        </a>
      `).join('')}
    `).join('');

    root.innerHTML = `
      <div class="sidebar-backdrop" data-sidebar-backdrop hidden></div>
      <div class="app-shell">
        <aside class="sidebar" id="app-sidebar" aria-label="Menu navigasi">
          <div class="sidebar-brand">
            <a class="brand" href="dashboard.html">
              <img class="brand-logo brand-logo-light" src="../assets/softsmith.png" width="34" height="34" alt="Logo SoftSmith" />
              <img class="brand-logo brand-logo-dark" src="../assets/softsmith-dark.png" width="34" height="34" alt="Logo SoftSmith" />
              <span>SoftSmith</span>
            </a>
          </div>
          <nav>${navHtml}</nav>
          <div class="sidebar-footer">
            <button type="button" class="btn btn-secondary" style="width:100%;" data-logout-btn>Keluar</button>
          </div>
        </aside>
        <div class="app-main">
          <header class="topbar">
            <div class="topbar-left">
              <button type="button" class="btn-icon mobile-menu-btn" data-menu-toggle aria-label="Buka menu" aria-expanded="false">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
              </button>
              <div class="store-meta">
                <strong>${window.HDD.escapeHtml(user.store?.namaUsaha || 'Toko Saya')}</strong>
                <span>${window.HDD.escapeHtml(user.nama)}</span>
              </div>
            </div>
            <div class="topbar-right">
              <button type="button" class="btn-icon" data-theme-toggle aria-label="Ganti tema terang atau gelap" title="Ganti tema">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2"/></svg>
              </button>
              <button type="button" class="btn-icon" data-notif-toggle aria-label="Notifikasi" aria-expanded="false">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 7h18s-3 0-3-7"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>
                <span class="notif-badge" data-notif-badge hidden>0</span>
              </button>
            </div>
          </header>
          <div class="notif-dropdown" data-notif-dropdown hidden>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
              <strong>Notifikasi</strong>
              <a href="notifications.html" style="font-size:0.82rem;">Lihat semua</a>
            </div>
            <div data-notif-list><p class="field-hint">Memuat...</p></div>
          </div>
          <main class="page-content" id="page-main">${existingMain}</main>
        </div>
      </div>
    `;

    // Wire sidebar mobile drawer
    const sidebar = document.getElementById('app-sidebar');
    const backdrop = root.querySelector('[data-sidebar-backdrop]');
    const menuBtn = root.querySelector('[data-menu-toggle]');
    function setSidebar(open) {
      sidebar.classList.toggle('open', open);
      backdrop.hidden = !open;
      menuBtn.setAttribute('aria-expanded', String(open));
    }
    menuBtn.addEventListener('click', () => setSidebar(!sidebar.classList.contains('open')));
    backdrop.addEventListener('click', () => setSidebar(false));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && sidebar.classList.contains('open')) {
        setSidebar(false);
        menuBtn.focus();
      }
    });

    root.querySelector('[data-theme-toggle]').addEventListener('click', window.HDD.toggleTheme);

    // Notification dropdown
    const notifBtn = root.querySelector('[data-notif-toggle]');
    const notifDropdown = root.querySelector('[data-notif-dropdown]');
    notifBtn.addEventListener('click', () => {
      const willOpen = notifDropdown.hidden;
      notifDropdown.hidden = !willOpen;
      notifBtn.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
      if (!notifDropdown.hidden && !notifDropdown.contains(e.target) && !notifBtn.contains(e.target)) {
        notifDropdown.hidden = true;
        notifBtn.setAttribute('aria-expanded', 'false');
      }
    });

    // Logout
    root.querySelector('[data-logout-btn]').addEventListener('click', async () => {
      window.SoftSmithScanner?.stopAllScanners();
      try {
        await window.SoftSmithAPI.request('/api/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ refreshToken: window.SoftSmithAPI.getRefreshToken() }),
          skipRedirect: true,
        });
      } catch {
        // Proceed with local cleanup even if network fails
      }
      if (pollTimer) clearInterval(pollTimer);
      window.SoftSmithAPI.clearSession();
      location.href = '../index.html';
    });

    initAiWidget();
    pollAlerts(true);
    pollTimer = setInterval(() => pollAlerts(false), 5 * 60 * 1000);

    // Prevent accidental full-text auto-selection inside app pages and modals (landing page untouched)
    const pageMain = document.getElementById('page-main');
    document.addEventListener('pointerdown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        e.target.dataset.pointerDown = '1';
        setTimeout(() => { delete e.target.dataset.pointerDown; }, 250);
      }
    });
    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
      const type = (el.type || 'text').toLowerCase();
      if (!['text', 'search', 'email', 'tel', 'url', 'password'].includes(type)) return;
      if (el.dataset.pointerDown === '1') return;
      if (typeof el.setSelectionRange === 'function') {
        requestAnimationFrame(() => {
          if (
            document.activeElement === el &&
            el.selectionStart === 0 &&
            el.selectionEnd === el.value.length &&
            el.value.length > 0 &&
            el.dataset.pointerDown !== '1'
          ) {
            el.setSelectionRange(el.value.length, el.value.length);
          }
        });
      }
    });

    return pageMain;
  }

  async function pollAlerts(initial) {
    try {
      const data = await window.SoftSmithAPI.request('/api/alerts', { skipRedirect: true });
      const badge = document.querySelector('[data-notif-badge]');
      const list = document.querySelector('[data-notif-list]');
      const totalAttention = (data.summary?.expiredCount || 0) + (data.summary?.expiringSoonCount || 0) + (data.summary?.lowStockCount || 0);
      const unread = data.summary?.unreadCount || totalAttention;

      if (badge) {
        badge.hidden = unread <= 0;
        badge.textContent = unread > 99 ? '99+' : String(unread);
      }

      if (!initial && unread > lastUnread) {
        window.HDD.toast(`Ada ${unread - lastUnread} peringatan stok/kedaluwarsa baru.`, 'warn');
      }
      lastUnread = unread;

      if (list) {
        const items = [
          ...(data.expired || []).slice(0, 3),
          ...(data.expiringSoon || []).slice(0, 3),
          ...(data.lowStock || []).slice(0, 3),
        ];
        if (!items.length) {
          list.innerHTML = `<p class="field-hint" style="margin:6px 0;">Tidak ada peringatan aktif saat ini.</p>`;
        } else {
          list.innerHTML = items
            .map((it) => `<div class="notif-item">${window.HDD.escapeHtml(it.message)}</div>`)
            .join('');
        }
      }
      window.dispatchEvent(new CustomEvent('softsmith:alerts', { detail: data }));
    } catch {
      // silent polling failure
    }
  }

  function initAiWidget() {
    if (document.querySelector('.ai-fab')) return;
    let conversationId = null;

    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'ai-fab no-print';
    fab.setAttribute('aria-expanded', 'false');
    fab.textContent = 'Asisten AI';

    const drawer = document.createElement('section');
    drawer.className = 'ai-drawer no-print';
    drawer.setAttribute('aria-label', 'Asisten AI SoftSmith');
    drawer.hidden = true;
    drawer.innerHTML = `
      <div class="ai-header">
        <strong>Asisten Toko AI</strong>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-secondary btn-sm" data-ai-new>Baru</button>
          <button type="button" class="btn btn-ghost btn-sm" data-ai-close aria-label="Tutup chat AI">x</button>
        </div>
      </div>
      <div class="ai-messages" data-ai-messages>
        <div class="ai-bubble ai-bubble-assistant">Tanyakan kondisi stok, batch mendekati kedaluwarsa, saran diskon, atau ringkasan penjualan toko Anda.</div>
      </div>
      <div class="ai-chips" data-ai-chips>
        <button type="button" class="ai-chip">Berapa stok yang tersedia?</button>
        <button type="button" class="ai-chip">Produk apa yang mau expired?</button>
        <button type="button" class="ai-chip">Saran diskon untuk produk mendekati expired</button>
        <button type="button" class="ai-chip">Saran restock produk</button>
        <button type="button" class="ai-chip">Penjualan bulan ini bagaimana?</button>
      </div>
      <form class="ai-form" data-ai-form>
        <label class="sr-only" for="ai-input">Pesan untuk AI</label>
        <input id="ai-input" class="input" type="text" maxlength="1000" placeholder="Ketik pertanyaan..." required />
        <button type="submit" class="btn btn-primary btn-sm" data-ai-send>Kirim</button>
      </form>
      <div class="ai-disclaimer">AI dapat membuat kesalahan, verifikasi data penting.</div>
    `;

    document.body.append(fab, drawer);

    const messagesEl = drawer.querySelector('[data-ai-messages]');
    const chipsEl = drawer.querySelector('[data-ai-chips]');
    const form = drawer.querySelector('[data-ai-form]');
    const input = drawer.querySelector('#ai-input');
    const sendBtn = drawer.querySelector('[data-ai-send]');

    function appendBubble(role, text, isHtml = false) {
      const div = document.createElement('div');
      div.className = `ai-bubble ${role === 'user' ? 'ai-bubble-user' : 'ai-bubble-assistant'}`;
      if (isHtml) div.innerHTML = renderSimpleMarkdown(text);
      else div.textContent = text;
      messagesEl.appendChild(div);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      return div;
    }

    async function sendMessage(text) {
      const clean = String(text || '').trim();
      if (!clean) return;
      chipsEl.hidden = true;
      appendBubble('user', clean);
      input.value = '';
      sendBtn.disabled = true;
      const typing = appendBubble('assistant', 'Sedang memeriksa data toko...');

      try {
        const res = await window.SoftSmithAPI.request('/api/ai/chat', {
          method: 'POST',
          body: JSON.stringify({ message: clean, conversationId }),
        });
        conversationId = res.conversationId;
        typing.innerHTML = renderSimpleMarkdown(res.reply);
      } catch (err) {
        if (err.status === 429) {
          typing.textContent = 'Batas pertanyaan AI tercapai. Silakan coba lagi nanti.';
        } else {
          typing.textContent = err.message || 'Gagal menghubungi AI.';
          const retry = document.createElement('button');
          retry.type = 'button';
          retry.className = 'btn btn-secondary btn-sm';
          retry.style.marginTop = '8px';
          retry.textContent = 'Coba lagi';
          retry.addEventListener('click', () => {
            typing.remove();
            sendMessage(clean);
          });
          typing.appendChild(document.createElement('br'));
          typing.appendChild(retry);
        }
      } finally {
        sendBtn.disabled = false;
      }
    }

    function toggleDrawer(open) {
      drawer.hidden = !open;
      fab.setAttribute('aria-expanded', String(open));
      if (open) input.focus();
    }

    fab.addEventListener('click', () => toggleDrawer(drawer.hidden));
    drawer.querySelector('[data-ai-close]').addEventListener('click', () => toggleDrawer(false));
    drawer.querySelector('[data-ai-new]').addEventListener('click', () => {
      conversationId = null;
      chipsEl.hidden = false;
      messagesEl.innerHTML = `<div class="ai-bubble ai-bubble-assistant">Percakapan baru dimulai. Silakan tanyakan data toko Anda.</div>`;
    });
    for (const chip of drawer.querySelectorAll('.ai-chip')) {
      chip.addEventListener('click', () => sendMessage(chip.textContent));
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      sendMessage(input.value);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !drawer.hidden) {
        toggleDrawer(false);
        fab.focus();
      }
    });
  }

  window.SoftSmithApp = {
    async bootstrap(onReady) {
      const user = await window.AuthGuard.requireAuth();
      if (!user) return;
      const main = buildShell(user);
      if (onReady) await onReady(user, main);
    },
    refreshAlerts: () => pollAlerts(true),
  };
})();
