(function () {
  /**
   * Reusable interactive product search dropdown with keyboard navigation.
   * Supports instant prefix/substring matching + debounced server search for large catalogs.
   */
  function initProductSearch({
    container,
    placeholder = 'Ketik nama produk atau barcode...',
    emptyMessage = 'Tidak ada produk yang cocok.',
    getCatalog,
    onSelect,
    renderMeta,
    isDisabled,
    initialLabel = '',
  }) {
    if (!container) return null;

    const uid = `ps-${Math.random().toString(36).slice(2, 8)}`;
    container.innerHTML = `
      <div class="product-search">
        <input
          type="text"
          id="${uid}-input"
          class="input"
          placeholder="${window.HDD.escapeHtml(placeholder)}"
          autocomplete="off"
          role="combobox"
          aria-expanded="false"
          aria-controls="${uid}-list"
          aria-autocomplete="list"
          value="${window.HDD.escapeHtml(initialLabel)}"
        />
        <div id="${uid}-list" class="ps-dropdown" role="listbox" hidden></div>
      </div>
    `;

    const input = container.querySelector(`#${uid}-input`);
    const dropdown = container.querySelector(`#${uid}-list`);
    let items = [];
    let activeIdx = -1;
    let debounceTimer = null;
    let reqSeq = 0;

    function close() {
      dropdown.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      activeIdx = -1;
    }

    function open() {
      dropdown.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    }

    function rankMatches(list, q) {
      const lower = q.toLowerCase();
      return list
        .filter((p) => {
          const name = (p.nama || '').toLowerCase();
          const bc = (p.barcode || '').toLowerCase();
          return name.includes(lower) || bc.includes(lower);
        })
        .sort((a, b) => {
          const aStarts = (a.nama || '').toLowerCase().startsWith(lower) ? 0 : 1;
          const bStarts = (b.nama || '').toLowerCase().startsWith(lower) ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
          return (a.nama || '').localeCompare(b.nama || '');
        });
    }

    function render() {
      if (!items.length) {
        dropdown.innerHTML = `<div class="ps-empty">${window.HDD.escapeHtml(emptyMessage)}</div>`;
        open();
        return;
      }

      dropdown.innerHTML = items
        .map((p, i) => {
          const disabled = isDisabled ? isDisabled(p) : false;
          const meta = renderMeta
            ? renderMeta(p)
            : {
                subtitle: p.barcode ? `Barcode: ${p.barcode}` : p.kategori || '',
                rightTop: window.HDD.formatRupiah(p.hargaJual),
                rightBottom: `Stok: ${p.totalStock} ${p.satuan}`,
                badge: p.isAllExpired ? window.HDD.statusBadge('kedaluwarsa') : window.HDD.statusBadge(p.stockStatus),
              };
          return `
            <button
              type="button"
              role="option"
              class="ps-item ${i === activeIdx ? 'active' : ''} ${disabled ? 'is-disabled' : ''}"
              data-idx="${i}"
              aria-selected="${i === activeIdx}"
            >
              <div class="ps-item-meta">
                <strong>${window.HDD.escapeHtml(p.nama)}</strong>
                <span>${window.HDD.escapeHtml(meta.subtitle || '')}</span>
              </div>
              <div class="ps-item-right">
                <span class="num" style="font-weight:700;">${window.HDD.escapeHtml(meta.rightTop || '')}</span>
                <span>${meta.badge || ''} <span class="field-hint">${window.HDD.escapeHtml(meta.rightBottom || '')}</span></span>
              </div>
            </button>
          `;
        })
        .join('');

      dropdown.querySelectorAll('.ps-item').forEach((btn) => {
        btn.addEventListener('mousedown', (e) => {
          // Use mousedown so selection happens before blur closes dropdown
          e.preventDefault();
          const idx = Number(btn.dataset.idx);
          selectIndex(idx);
        });
      });

      open();
    }

    function selectIndex(idx) {
      const item = items[idx];
      if (!item) return;
      onSelect?.(item, { setInputValue: (v) => (input.value = v) });
      close();
    }

    async function performSearch(query) {
      const clean = String(query || '').trim();
      const seq = ++reqSeq;
      const localCatalog = typeof getCatalog === 'function' ? getCatalog() || [] : [];

      // Instant local match first so typing feels immediate
      if (localCatalog.length) {
        items = clean ? rankMatches(localCatalog, clean).slice(0, 15) : localCatalog.slice(0, 15);
        activeIdx = items.length ? 0 : -1;
        render();
      }

      // Sync with backend for larger catalogs (>100 items) or fresh prices/stocks
      if (!clean && localCatalog.length) return;
      try {
        const res = await window.SoftSmithAPI.request(
          `/api/products?search=${encodeURIComponent(clean)}&limit=15`,
          { skipRedirect: true }
        );
        if (seq !== reqSeq) return;
        items = clean ? rankMatches(res.items || [], clean) : res.items || [];
        activeIdx = items.length ? 0 : -1;
        render();
      } catch {
        // Keep local results if network hiccups
      }
    }

    input.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      const q = input.value;
      debounceTimer = setTimeout(() => performSearch(q), 120);
    });

    input.addEventListener('focus', () => {
      performSearch(input.value);
    });

    input.addEventListener('keydown', (e) => {
      if (dropdown.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        performSearch(input.value);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (items.length) {
          activeIdx = (activeIdx + 1) % items.length;
          render();
          dropdown.querySelector('.ps-item.active')?.scrollIntoView({ block: 'nearest' });
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (items.length) {
          activeIdx = (activeIdx - 1 + items.length) % items.length;
          render();
          dropdown.querySelector('.ps-item.active')?.scrollIntoView({ block: 'nearest' });
        }
      } else if (e.key === 'Enter') {
        if (!dropdown.hidden && activeIdx >= 0 && items[activeIdx]) {
          e.preventDefault();
          selectIndex(activeIdx);
        }
      } else if (e.key === 'Escape') {
        close();
      }
    });

    document.addEventListener('click', (e) => {
      if (!container.contains(e.target)) close();
    });

    return {
      input,
      close,
      clear: () => {
        input.value = '';
        close();
      },
      setValue: (v) => {
        input.value = v || '';
      },
    };
  }

  window.SoftSmithProductSearch = { initProductSearch };
})();
