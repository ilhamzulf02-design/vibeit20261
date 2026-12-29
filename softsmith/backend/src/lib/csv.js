export function toCsv(headers, rows, delimiter = ',') {
  const escape = (val) => {
    if (val === null || val === undefined) return '""';
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    const str = String(val);
    // Neutralize formula injection in spreadsheet apps for non-numeric strings
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [headers.map(escape).join(delimiter)];
  for (const row of rows) {
    lines.push(row.map(escape).join(delimiter));
  }
  // Prepend UTF-8 BOM so Microsoft Excel reads UTF-8 characters cleanly
  return `\uFEFF${lines.join('\r\n')}`;
}

export function formatDateOnly(date) {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}
