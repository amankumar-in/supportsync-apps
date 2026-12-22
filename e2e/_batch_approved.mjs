// Makes the batch and the 837P test file for a claim a second person has approved, and checks the file. It is made for
// download and never sent. Stops if the claim was not approved by someone other than the person who prepared it.
//   node --env-file=.env e2e/_batch_approved.mjs --live --claim=CLM-000014
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
const live = process.argv.includes('--live'); const number = process.argv.find((a) => a.startsWith('--claim='))?.slice(8);
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage(); p.setDefaultTimeout(20000);
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await p.waitForTimeout(1500);
const call = (method, path, json) => p.evaluate(async ({ apiBase, method, path, json }) => {
  const a = localStorage.getItem('supportsync.agencyId');
  const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { 'content-type': 'application/json', ...(a ? { 'x-agency-id': a } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) });
  const text = await r.text(); let body = text; try { body = JSON.parse(text); } catch { /* a file */ } return { status: r.status, body };
}, { apiBase, method, path, json });
const claim = (await call('POST', '/api/o/claim/query', { pageSize: 1, filters: [{ field: 'number', op: 'eq', value: number }] })).body.records[0];
const people = new Map((await call('GET', '/api/meta')).body.people.map((x) => [x.id, x.name]));
const detail = (await call('GET', `/api/billing/claims/${claim.id}`)).body.claim;
const preparedBy = detail.prepared_by ?? detail.created_by; const approvedBy = detail.approved_by;
console.log(`${number}: ${detail.status} | prepared by ${people.get(preparedBy) ?? preparedBy} | approved by ${people.get(approvedBy) ?? approvedBy ?? 'nobody'} | ${detail.approved_at ?? ''}`);
console.log('override reasons on the claim:', JSON.stringify(detail.warning_reasons ?? detail.approval_reason ?? detail.acknowledged_warnings ?? null)?.slice(0, 300));
if (detail.status !== 'approved' || !approvedBy || approvedBy === preparedBy) { console.log('STOPPED: not approved by a second person'); await b.close(); process.exit(1); }
const made = await call('POST', '/api/billing/batches', { claimIds: [claim.id], transport: 'download', idempotencyKey: `walk-${claim.id}` });
if (made.status >= 300) { console.log('STOPPED', made.status, JSON.stringify(made.body).slice(0, 400)); await b.close(); process.exit(1); }
const batch = made.body.batch; const file = String((await call('GET', `/api/billing/batches/${batch.id}/file`)).body);
const seg = file.split('~').map((s) => s.trim()).filter(Boolean); const f = (s, i) => s?.split('*')[i];
const one = (id) => seg.find((s) => s.startsWith(id)); const line = (good, label, detail2) => console.log(`${good ? 'ok  ' : 'FAIL'} ${label}: ${detail2}`);
console.log(`batch ${batch.number} ${batch.status}, file ${batch.file_name}, ${seg.length} segments`);
line(f(one('ISA*'), 15) === 'T', 'marked as a test file (ISA15)', f(one('ISA*'), 15));
line(f(one('ISA*'), 13) === f(one('IEA*'), 2) && f(one('GS*'), 6) === f(one('GE*'), 2) && f(one('ST*'), 2) === f(one('SE*'), 2), 'control numbers match in pairs', [f(one('ISA*'), 13), f(one('GS*'), 6), f(one('ST*'), 2)].join(', '));
const count = seg.findIndex((s) => s.startsWith('SE*')) - seg.findIndex((s) => s.startsWith('ST*')) + 1;
line(Number(f(one('SE*'), 1)) === count, 'segment count', `${f(one('SE*'), 1)} of ${count}`);
line(Boolean(one('NM1*82')) && f(one('NM1*82'), 9) !== f(one('NM1*85'), 9), 'rendering provider has their own NPI', `${one('NM1*82')} (billing provider ${f(one('NM1*85'), 9)})`);
line(f(one('CLM*'), 1) === number, 'claim number', one('CLM*'));
line(createHash('sha256').update(file).digest('hex') === batch.file_sha256, 'the file matches its recorded fingerprint', String(batch.file_sha256).slice(0, 12));
const after = (await call('GET', `/api/billing/claims/${claim.id}`)).body.claim; console.log(`${number} is now: ${after.status}; the file was made, not sent`);
await b.close();
