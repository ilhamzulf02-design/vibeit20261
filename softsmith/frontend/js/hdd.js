(function () {
  const THEME_KEY = 'ss_theme';

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    applyTheme(saved === 'dark' ? 'dark' : 'light');
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  }

  initTheme();

  let toastContainer = null;
  function ensureToastContainer() {
    if (!toastContainer) {
      toastContainer = document.createElement('div');
      toastContainer.className = 'toast-container';
      toastContainer.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastContainer);
    }
    return toastContainer;
  }

  function toast(message, type = 'info') {
    const container = ensureToastContainer();
    const el = document.createElement('div');
    el.className = `toast ${type === 'ok' ? 'toast-ok' : type === 'err' ? 'toast-err' : type === 'warn' ? 'toast-warn' : ''}`;
    el.setAttribute('role', 'status');
    const span = document.createElement('span');
    span.textContent = message;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn btn-ghost btn-sm';
    close.style.color = 'inherit';
    close.style.minHeight = '28px';
    close.style.padding = '0 6px';
    close.setAttribute('aria-label', 'Tutup notifikasi');
    close.textContent = 'x';
    close.addEventListener('click', () => el.remove());
    el.append(span, close);
    container.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function openModal({ title, contentHtml, onMount, footerButtons = [] }) {
    const previousFocus = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    const modal = document.createElement('div');
    modal.className = 'modal';

    const header = document.createElement('div');
    header.className = 'modal-header';
    const h2 = document.createElement('h2');
    h2.textContent = title;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-icon';
    closeBtn.setAttribute('aria-label', 'Tutup jendela');
    closeBtn.textContent = 'x';
    header.append(h2, closeBtn);

    const body = document.createElement('div');
    if (typeof contentHtml === 'string') {
      body.innerHTML = contentHtml;
    } else if (contentHtml instanceof Node) {
      body.appendChild(contentHtml);
    }

    modal.append(header, body);

    if (footerButtons.length) {
      const footer = document.createElement('div');
      footer.className = 'modal-footer';
      for (const b of footerButtons) {
        const btn = document.createElement('button');
        btn.type = b.type || 'button';
        btn.className = `btn ${b.className || 'btn-secondary'}`;
        btn.textContent = b.label;
        btn.addEventListener('click', () => b.onClick?.(close, modal));
        footer.appendChild(btn);
      }
      modal.appendChild(footer);
    }

    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    function onKeyDown(e) {
      if (e.key === 'Escape') close();
    }
    function close() {
      document.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    }

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    document.addEventListener('keydown', onKeyDown);
    if (onMount) onMount(modal, close);
    closeBtn.focus();
    return { close, modal };
  }

  function confirmDialog({ title, message, confirmLabel = 'Ya, lanjutkan', danger = false }) {
    return new Promise((resolve) => {
      const { close } = openModal({
        title,
        contentHtml: `<p style="margin:0;color:var(--muted)"></p>`,
        onMount(modal) {
          modal.querySelector('p').textContent = message;
        },
        footerButtons: [
          {
            label: 'Batal',
            className: 'btn-secondary',
            onClick: () => {
              close();
              resolve(false);
            },
          },
          {
            label: confirmLabel,
            className: danger ? 'btn-danger' : 'btn-primary',
            onClick: () => {
              close();
              resolve(true);
            },
          },
        ],
      });
    });
  }

  function formatRupiah(value) {
    const n = Number(value) || 0;
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);
  }

  function formatDate(dateStr) {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return '-';
    return new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function statusBadge(status) {
    const map = {
      aman: { cls: 'badge-ok', label: 'Aman' },
      menipis: { cls: 'badge-warn', label: 'Menipis' },
      segera: { cls: 'badge-warn', label: 'Segera' },
      kedaluwarsa: { cls: 'badge-err', label: 'Kedaluwarsa' },
      habis: { cls: 'badge-err', label: 'Habis' },
    };
    const info = map[status] || { cls: 'badge-neutral', label: status || '-' };
    return `<span class="badge ${info.cls}">${escapeHtml(info.label)}</span>`;
  }

  function todayDateStr() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function computeUnitPricing({ originalPrice, customPrice = null, discountType = null, discountValue = null }) {
    const base = Math.max(0, Math.round(Number(originalPrice) || 0));
    let finalPrice = base;
    let discountAmount = 0;
    let normType = null;
    let normValue = null;

    if (discountType === 'percent') {
      const pct = Math.min(100, Math.max(0, Number(discountValue) || 0));
      discountAmount = Math.round((base * pct) / 100);
      finalPrice = Math.max(0, base - discountAmount);
      normType = pct > 0 ? 'percent' : null;
      normValue = pct > 0 ? Math.round(pct) : null;
    } else if (discountType === 'nominal') {
      const nom = Math.min(base, Math.max(0, Math.round(Number(discountValue) || 0)));
      discountAmount = nom;
      finalPrice = Math.max(0, base - discountAmount);
      normType = nom > 0 ? 'nominal' : null;
      normValue = nom > 0 ? nom : null;
    } else if (customPrice !== null && customPrice !== undefined && customPrice !== '') {
      const cp = Math.max(0, Math.round(Number(customPrice) || 0));
      finalPrice = cp;
      if (cp < base) {
        discountAmount = base - cp;
        normType = 'nominal';
        normValue = discountAmount;
      } else if (cp > base) {
        normType = 'override';
        normValue = cp;
      }
    }

    return { originalPrice: base, finalPrice, discountType: normType, discountValue: normValue, discountAmount };
  }

  const EYE_OPEN_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.58 10.58a2 2 0 1 0 2.83 2.83"/><path d="M9.88 5.09A10.94 10.94 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.17 4.24"/><path d="M6.61 6.61A17.6 17.6 0 0 0 2 12s3.5 7 10 7a10.9 10.9 0 0 0 5.39-1.61"/></svg>';

  function attachPasswordToggles(root = document) {
    root.querySelectorAll('[data-password-toggle]').forEach((btn) => {
      if (btn.dataset.wired) return;
      btn.dataset.wired = '1';
      btn.innerHTML = EYE_OPEN_SVG;
      const target = document.getElementById(btn.dataset.passwordToggle);
      if (!target) return;
      btn.addEventListener('click', () => {
        const show = target.type === 'password';
        target.type = show ? 'text' : 'password';
        btn.setAttribute('aria-pressed', String(show));
        btn.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
        btn.innerHTML = show ? EYE_OFF_SVG : EYE_OPEN_SVG;
      });
    });
  }

  window.HDD = {
    toast,
    openModal,
    confirmDialog,
    toggleTheme,
    formatRupiah,
    formatDate,
    todayDateStr,
    computeUnitPricing,
    attachPasswordToggles,
    escapeHtml,
    statusBadge,
  };
})();
