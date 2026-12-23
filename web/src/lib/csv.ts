// Saves rows already on screen as a CSV file. A value a spreadsheet would run as a formula is written as text.
const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); const formula = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s); return /[",\n]/.test(s) || formula ? `"${formula ? "'" : ''}${s.replace(/"/g, '""')}"` : s; };
export function saveCsv(name: string, columns: string[], rows: unknown[][]) {
  const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([[columns, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })); link.download = `${name}.csv`; link.click(); URL.revokeObjectURL(link.href);
}

/** Reads a CSV file: quoted cells, commas and line breaks inside quotes, and a leading byte-order mark. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quoted) {
      if (ch === '"') { if (input[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}
