// Zero-dependency Code-128B barcode SVG generator, PNG downloader, and label printer.
(function () {
  // Standard Code 128 bar/space width patterns (index 0..106)
  const PATTERNS = [
    '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
    '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
    '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
    '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
    '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
    '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
    '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
    '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
    '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
    '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
    '114131','311141','411131','211412','211214','211232','2331112',
  ];

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function encodeCode128B(text) {
    const str = String(text || '').trim();
    if (!str) throw new Error('Kode barcode kosong.');
    const codes = [104]; // Start Code B
    let checksum = 104;
    for (let i = 0; i < str.length; i++) {
      const cc = str.charCodeAt(i);
      if (cc < 32 || cc > 126) {
        throw new Error('Barcode Code-128 hanya mendukung karakter ASCII standar.');
      }
      const val = cc - 32;
      codes.push(val);
      checksum += val * (i + 1);
    }
    codes.push(checksum % 103);
    codes.push(106); // Stop
    return codes;
  }

  function renderCode128Svg(value, opts = {}) {
    const {
      moduleWidth = 2,
      barHeight = 68,
      quietZone = 12,
      productName = '',
      priceText = '',
      showText = true,
    } = opts;

    const codes = encodeCode128B(value);
    const pattern = codes.map((c) => PATTERNS[c]).join('');
    let totalModules = 0;
    for (let i = 0; i < pattern.length; i++) totalModules += Number(pattern[i]);

    const width = totalModules * moduleWidth + quietZone * 2;
    const topPad = productName ? 26 : 10;
    const textHeight = showText ? 20 : 0;
    const priceHeight = priceText ? 18 : 0;
    const height = topPad + barHeight + textHeight + priceHeight + 10;

    let x = quietZone;
    const rects = [];
    for (let i = 0; i < pattern.length; i++) {
      const w = Number(pattern[i]) * moduleWidth;
      if (i % 2 === 0) {
        rects.push(`<rect x="${x}" y="${topPad}" width="${w}" height="${barHeight}" fill="#000000"/>`);
      }
      x += w;
    }

    const nameEl = productName
      ? `<text x="${width / 2}" y="18" text-anchor="middle" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#111111">${esc(productName.slice(0, 34))}</text>`
      : '';
    const codeEl = showText
      ? `<text x="${width / 2}" y="${topPad + barHeight + 15}" text-anchor="middle" font-family="monospace" font-size="13" font-weight="700" letter-spacing="1.2" fill="#000000">${esc(value)}</text>`
      : '';
    const priceEl = priceText
      ? `<text x="${width / 2}" y="${topPad + barHeight + textHeight + 13}" text-anchor="middle" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#111111">${esc(priceText)}</text>`
      : '';

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges"><rect width="${width}" height="${height}" fill="#ffffff"/>${nameEl}${rects.join('')}${codeEl}${priceEl}</svg>`;
  }

  function downloadBarcodePng(value, opts = {}) {
    const svgStr = renderCode128Svg(value, { ...opts, moduleWidth: 3, barHeight: 90, quietZone: 18 });
    const img = new Image();
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = `barcode-${String(value).replace(/[^a-zA-Z0-9_-]/g, '')}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    };
    img.src = url;
  }

  function printBarcodes(value, opts = {}, qty = 1) {
    const count = Math.min(60, Math.max(1, Number.parseInt(qty, 10) || 1));
    const svg = renderCode128Svg(value, { ...opts, moduleWidth: 2, barHeight: 68, quietZone: 12 });
    const labels = Array.from({ length: count }, () => `<div class="label">${svg}</div>`).join('');
    const win = window.open('', '_blank', 'width=820,height=640');
    if (!win) {
      window.HDD?.toast('Pop-up diblokir browser. Izinkan pop-up untuk mencetak barcode.', 'warn');
      return;
    }
    win.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Cetak Barcode ${esc(value)}</title>
      <style>
        body { margin: 16px; font-family: Arial, sans-serif; background: #fff; color: #000; }
        .grid { display: flex; flex-wrap: wrap; gap: 12px; }
        .label { border: 1px dashed #ccc; padding: 8px; border-radius: 4px; page-break-inside: avoid; }
        @media print { body { margin: 6mm; } .label { border-color: #ddd; } }
      </style>
    </head><body><div class="grid">${labels}</div><script>window.onload=function(){window.print();};<\/script></body></html>`);
    win.document.close();
  }

  window.SoftSmithBarcode = { renderCode128Svg, downloadBarcodePng, printBarcodes };
})();
