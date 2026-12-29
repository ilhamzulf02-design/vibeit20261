(function () {
  'use strict';

  // === Mobile menu ===
  const menuBtn = document.getElementById('landingMenuBtn');
  const links = document.getElementById('landingLinks');
  if (menuBtn && links) {
    function closeMenu() {
      links.classList.remove('open');
      menuBtn.setAttribute('aria-expanded', 'false');
    }
    menuBtn.addEventListener('click', () => {
      const open = !links.classList.contains('open');
      links.classList.toggle('open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
    });
    links.addEventListener('click', (e) => {
      if (e.target.closest('a')) closeMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && links.classList.contains('open')) {
        closeMenu();
        menuBtn.focus();
      }
    });
    document.addEventListener('click', (e) => {
      if (!links.classList.contains('open')) return;
      if (links.contains(e.target) || menuBtn.contains(e.target)) return;
      closeMenu();
    });
  }

  // === Wire semua [data-open-signup] ke modal global ===
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-open-signup]');
    if (!trigger) return;
    if (typeof window.openSignupModal === 'function') {
      window.openSignupModal();
    }
  });

  // === Back to top ===
  const backToTop = document.getElementById('backToTop');
  if (backToTop) {
    let ticking = false;
    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const show = window.scrollY > 480;
        backToTop.hidden = !show;
        ticking = false;
      });
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    backToTop.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      const skipTarget = document.getElementById('main-content');
      if (skipTarget) skipTarget.focus();
    });
  }

  // === Cookie banner ===
  const COOKIE_KEY = 'ss_cookie_consent';
  const banner = document.getElementById('cookieBanner');
  if (banner) {
    const saved = localStorage.getItem(COOKIE_KEY);
    if (!saved) banner.hidden = false;
    banner.addEventListener('click', (e) => {
      const accept = e.target.closest('[data-cookie-accept]');
      const deny = e.target.closest('[data-cookie-deny]');
      if (accept) {
        localStorage.setItem(COOKIE_KEY, 'accepted');
        banner.hidden = true;
        if (typeof window.enableAnalytics === 'function') window.enableAnalytics();
      } else if (deny) {
        localStorage.setItem(COOKIE_KEY, 'denied');
        banner.hidden = true;
      }
    });
  }

  // === Footer year ===
  const yearEl = document.getElementById('footerYear');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());
})();