// Fresh case, part 1 (phase 1): the plan's weekly member file arrives with one new fictional member and is applied.
// Usage: node --env-file=../.env _fresh1.mjs --live
import { readFileSync } from 'node:fs';
import { open, state, save, live } from './_fresh_lib.mjs';
const SRC = '/private/tmp/claude-501/s/469923223601/scratchpad/mif/MIF_1234567893_HARBORCOMMUNITYCARESERVICESFICTIONAL_W_122026_12222026080000.csv';
const parse = (line) => { const out = []; let cur = ''; let q = false; for (const ch of line) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
const quote = (v) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
const lines = readFileSync(SRC, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const head = parse(lines[0]); const rows = lines.slice(1).map(parse);
const col = (name) => { const i = head.findIndex((h) => h.trim() === name); if (i < 0) throw new Error('no column ' + name); return i; };
const tag = process.argv.find((a) => a.startsWith('--tag='))?.slice(6) ?? '11';
const fresh = [...rows[0]];
const set = (name, value) => { fresh[col(name)] = value; };
set('Medi-Cal Member Client Index Number (CIN)', `990882${tag}Z`); set('Member First Name', 'ZZTEST Marisol'); set('Member Last Name', `Quintero${tag === '11' ? '' : tag}`);
set('Member Date of Birth (MM/DD/YYYY)', '03/15/1975'); set('Member Primary Phone Number', `80555502${tag}`); set('Member Email', ''); set('Member ECM Authorization Number', `A77123${tag}`);
set('Member Residential Address', '77 N Depot St'); set('Member Mailing Address', '77 N Depot St'); set('Emergency/Alternate Contact Name', ''); set('Emergency/Alternate Contact Relation', ''); set('Emergency/Alternate Contact Phone Number', '');
set('ECM Member Record: New/Continuing/Returned/Termed (final report)', 'New');
const keep = rows.map((r) => { const c = [...r]; c[col('ECM Member Record: New/Continuing/Returned/Termed (final report)')] = 'Continuing'; return c; });
const csv = [head, ...keep, fresh].map((r) => r.map(quote).join(',')).join('\r\n') + '\r\n';
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14); const name = `MIF_1234567893_HARBORCOMMUNITYCARESERVICESFICTIONAL_W_122026_${stamp.slice(4, 8)}${stamp.slice(0, 4)}${stamp.slice(8)}.csv`;

const { b, p, ok, shot, errs } = await open();
const payers = await ok('POST', '/api/o/payer/query', { pageSize: 50 });
const cencal = payers.records.find((r) => r.payer_id === '95386'); if (!cencal) throw new Error('no CenCal payer');
// The file goes in through the Receive screen's own upload.
const up = await p.evaluate(async ({ apiBase, csv, name, payerId }) => {
  const agency = localStorage.getItem('supportsync.agencyId'); const form = new FormData();
  form.append('kind', 'MIF'); form.append('payerId', payerId); form.append('scope', 'auto'); form.append('file', new Blob([csv], { type: 'text/csv' }), name);
  const r = await fetch(apiBase + '/api/exchange/inbound', { credentials: 'include', method: 'POST', headers: { 'x-agency-id': agency }, body: form });
  return { status: r.status, json: await r.json() };
}, { apiBase: live ? process.env.LIVE_API_URL : '', csv, name, payerId: cencal.id });
if (up.status >= 400) throw new Error('upload: ' + JSON.stringify(up.json).slice(0, 500));
const file = up.json.file ?? up.json; console.log('file', file.number, file.status, 'duplicate', up.json.duplicate, 'summary', JSON.stringify(up.json.summary ?? up.json.counts ?? {}).slice(0, 300));
state.fileId = file.id; state.tag = tag; state.cin = `990882${tag}Z`; save();
await p.goto(`${process.env.LIVE_WEB_URL && live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'}/exchange/files/${file.id}`); await shot('01-file-before-apply');
const applied = await ok('POST', `/api/exchange/files/${file.id}/apply`, { acknowledgeNotConfirmed: true }); // the screen's tick box: the plan has not confirmed its layout
console.log('applied', JSON.stringify(applied.appliedNow ?? applied.file?.status).slice(0, 400));
const members = await ok('POST', '/api/o/member/query', { pageSize: 5, filters: [{ field: 'cin', op: 'eq', value: state.cin }] });
const member = members.records[0]; if (!member) throw new Error('the member was not created');
const eps = await ok('POST', '/api/o/episode/query', { pageSize: 5, filters: [{ field: 'member_id', op: 'eq', value: member.id }] });
const refs = await ok('POST', '/api/o/referral/query', { pageSize: 5, filters: [{ field: 'member_id', op: 'eq', value: member.id }] });
state.memberId = member.id; state.memberName = member._name; state.episodeId = eps.records[0]?.id ?? null; state.referralId = refs.records[0]?.id ?? null; save();
console.log('member', member.number, member._name, '| episode', eps.records[0]?.number, eps.records[0]?.stage, '| referral', refs.records[0]?.number, refs.records[0]?.status, 'source org', refs.records[0]?._labels?.source_organization_id ?? null, 'ack by', refs.records[0]?.acknowledge_by ?? null);
console.log('errors', errs.join(' | ') || 'none'); await b.close();
