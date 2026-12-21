export default async ({ ok, state }) => {
  const files = await ok('GET', '/api/exchange/files?direction=outbound'); const list = files.files ?? files.records ?? files;
  const f = (Array.isArray(list) ? list : []).find((x) => x.number === 'EXF-000004'); if (!f) { console.log('keys', Object.keys(files), JSON.stringify(files).slice(0, 300)); return; }
  const v = await ok('GET', `/api/exchange/files/${f.id}`); console.log('view keys', Object.keys(v).join(','));
  const rr = await ok('GET', `/api/exchange/files/${f.id}/rows?pageSize=200`); const rows = rr.rows ?? rr.records ?? rr; console.log('rows', rows.length, Object.keys(rr).join(','));
  const mine = rows.find((r) => JSON.stringify(r).includes('Quintero') || JSON.stringify(r).includes(state.cin));
  if (mine) { const vals = mine.values ?? mine.data ?? mine.output ?? mine; console.log('row status:', mine.status, '| problems:', JSON.stringify(mine.problems ?? mine.errors ?? []).slice(0, 300)); const label = Object.fromEntries((rr.columns ?? []).map((c) => [c.key ?? c.id ?? c.column, c.label ?? c.name ?? c.title])); for (const [k, val] of Object.entries(vals)) if (/^ECM_RTF/.test(k)) console.log('  ', String(val).slice(0, 40).padEnd(42), '|', String(label[k] ?? k).slice(0, 120)); }
  else console.log('not found in rows; sample row keys:', rows[0] ? Object.keys(rows[0]).join(',') : '');
};
