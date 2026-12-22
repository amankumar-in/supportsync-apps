// Saves rows already on screen as a CSV file. A value a spreadsheet would run as a formula is written as text.
const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); const formula = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s); return /[",\n]/.test(s) || formula ? `"${formula ? "'" : ''}${s.replace(/"/g, '""')}"` : s; };
export function saveCsv(name: string, columns: string[], rows: unknown[][]) {
  const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([[columns, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })); link.download = `${name}.csv`; link.click(); URL.revokeObjectURL(link.href);
}
