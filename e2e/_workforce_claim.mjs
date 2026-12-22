// The staff flow's last stretch: a note the signed-in provider signs becomes a charge, a claim, a batch and an 837P
// file, and the file names the provider as the staff record has them. Fictional member; the file is made, never sent.
// The person who prepared a claim cannot approve it. Locally a second person is invited and approves it. On live the
// script stops there and reads the claim's 837 preview, which needs no approval.
//   node --env-file=.env e2e/_workforce_claim.mjs --live --case=EP-000007
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
const live = process.argv.includes('--live');
const wanted = process.argv.find((a) => a.startsWith('--case='))?.slice(7);
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(20000);
const pageErrors = []; p.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await p.waitForTimeout(1500);
const call = (method, path, json) => p.evaluate(async ({ apiBase, method, path, json }) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { 'content-type': 'application/json', ...(agency ? { 'x-agency-id': agency } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) });
  const text = await r.text(); let body = text; try { body = JSON.parse(text); } catch { /* a file */ }
  return { status: r.status, body };
}, { apiBase, method, path, json });
const step = (label, r, detail = '') => { console.log(`${r.status < 300 ? 'ok  ' : 'FAIL'} ${label}: ${r.status} ${r.status < 300 ? detail : JSON.stringify(r.body).slice(0, 400)}`); if (r.status >= 300) { throw new Error(`stopped at: ${label}`); } return r.body; };
const findings = (x) => (x.check_results?.findings ?? x.findings ?? []).map((f) => `${f.code}:${f.level}`).join(' ') || 'none';
try {
  const meta = (await call('GET', '/api/meta')).body; const myId = meta.user?.id ?? meta.me?.id;
  let me = (await call('GET', `/api/workforce/staff/${myId}`)).body.person;
  if (!me.npi) { step('0 add the published test NPI to the staff profile', await call('PATCH', `/api/o/staff_profile/${me.profile_id}`, { npi: '1234567893' })); me = (await call('GET', `/api/workforce/staff/${myId}`)).body.person; }
  console.log('     provider:', me.name, '| NPI on the staff record:', me.npi ?? 'none');
  const ep = (await call('POST', '/api/o/episode/query', { pageSize: 1, filters: [{ field: 'number', op: 'eq', value: wanted }] })).body.records[0];
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
  const made = step('1 write a billable note', await call('POST', '/api/clinical/notes', { member_id: ep.member_id, episode_id: ep.id, type: 'outreach', contact_method: 'phone', place_of_service: '02', service_date: today, duration_minutes: 14, narrative: `ZZTEST ${Date.now()}: called the member about their housing application.`, billable: true }));
  const noteId = made.note?.id ?? made.id;
  step('2 sign the note', await call('POST', `/api/clinical/notes/${noteId}/sign`, {}));
  let charge = (await call('POST', '/api/o/service_line/query', { pageSize: 1, filters: [{ field: 'note_id', op: 'eq', value: noteId }] })).body.records[0];
  if (!charge) throw new Error('no charge was made from the note');
  console.log(`     3 charge ${charge.number}: ${charge.service_code} ${[charge.modifier_1, charge.modifier_2].filter(Boolean).join(' ')} | ${charge.minutes} min, ${charge.units} unit(s), $${charge.charge} | ${charge.status} ${charge.hold_reason ?? ''} | findings: ${findings(charge)}`);
  if (charge.status !== 'ready') throw new Error('the charge is not ready to bill');
  const built = step('4 create the claim', await call('POST', '/api/billing/claims/build', { lineIds: [charge.id] }));
  charge = (await call('GET', `/api/o/service_line/${charge.id}`)).body;
  const claimId = charge.claim_id ?? built.claims?.[0]?.id;
  const scrubbed = step('5 scrub the claim', await call('POST', `/api/billing/claims/${claimId}/scrub`, {}));
  console.log('     5 scrub result:', JSON.stringify(scrubbed.result).slice(0, 700));
  const approval = { acknowledgeWarnings: true, reason: 'ZZTEST walk-through on a fictional member' };
  const own = await call('POST', `/api/billing/claims/${claimId}/approve`, approval);
  console.log(`${own.status === 403 && /someone else must approve/.test(JSON.stringify(own.body)) ? 'ok  ' : 'FAIL'} 6 the person who prepared the claim cannot approve it: ${own.status} ${own.body.message ?? ''}`);
  let file; let batch = null;
  if (live) {
    file = step('7 read the 837 preview (the batch file waits for a second person)', await call('GET', `/api/billing/claims/${claimId}/837`)).text;
  } else {
    const roles = (await call('GET', '/api/setup/roles')).body; const list = roles.roles ?? roles;
    const email = `zztest.approver.${Date.now()}@example.test`; const password = `Zz-${randomBytes(12).toString('hex')}`;
    const invite = step('6 invite a second person', await call('POST', '/api/setup/invitations', { email, name: 'ZZTEST Claim Approver', roleId: list.find((r) => r.key === 'agency_admin').id }));
    const other = await (await b.newContext()).newPage(); other.setDefaultTimeout(20000);
    const accepted = await other.request.post(`${base}/api/invitations/${invite.token}/accept`, { data: { name: 'ZZTEST Claim Approver', password } });
    if (accepted.status() >= 300) throw new Error(`invitation not accepted: ${accepted.status()}`);
    await other.goto(`${base}/sign-in`); await other.getByLabel('Work email').fill(email); await other.getByLabel('Password').fill(password); await other.getByRole('button', { name: 'Sign in' }).click();
    await other.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await other.waitForTimeout(1500);
    const second = await other.evaluate(async ({ id, approval }) => { const a = localStorage.getItem('supportsync.agencyId'); const r = await fetch(`/api/billing/claims/${id}/approve`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', ...(a ? { 'x-agency-id': a } : {}) }, body: JSON.stringify(approval) }); return { status: r.status, body: await r.json() }; }, { id: claimId, approval });
    step('6 the second person approves it', second);
    batch = step('7 create the batch', await call('POST', '/api/billing/batches', { claimIds: [claimId], transport: 'download', idempotencyKey: `zztest-${claimId}` })).batch;
    file = step('8 read the 837 file', await call('GET', `/api/billing/batches/${batch.id}/file`), batch.file_name);
  }
  const claim = (await call('GET', `/api/billing/claims/${claimId}`)).body.claim;
  const seg = String(file).split('~').map((s) => s.trim()).filter(Boolean);
  const has = (re) => seg.find((s) => re.test(s)) ?? 'MISSING';
  console.log(`     claim ${claim.number} ${claim.status}${batch ? `, batch ${batch.number} ${batch.status}` : ''}, ${seg.length} segments`);
  for (const [label, re] of [['envelope (ISA15 P or T)', /^ISA/], ['transaction', /^ST\*837/], ['billing provider', /^NM1\*85/], ['rendering provider', /^NM1\*82/], ['subscriber', /^NM1\*IL/], ['payer', /^NM1\*PR/], ['claim', /^CLM/], ['diagnosis', /^HI/], ['service line', /^SV1/], ['date of service', /^DTP\*472/], ['end', /^IEA/]]) console.log(`       ${label}: ${has(re)}`);
  const st = seg.findIndex((s) => s.startsWith('ST*')); const se = seg.findIndex((s) => s.startsWith('SE*'));
  console.log(`${Number(seg[se].split('*')[1]) === se - st + 1 ? 'ok  ' : 'FAIL'} 9 SE segment count matches: ${seg[se]} (counted ${se - st + 1})`);
  const rendering = seg.find((s) => s.startsWith('NM1*82')); // the billing provider can share the test NPI, so only this loop counts
  console.log(`${rendering?.endsWith(`*XX*${me.npi}`) ? 'ok  ' : 'FAIL'} 9 the rendering provider loop names the staff member: ${rendering ?? 'MISSING'}`);
  await p.goto(`${base}/billing/claims/${claimId}`); await p.waitForTimeout(3500);
  console.log('     claim page:', (await p.locator('#ss-main').innerText()).split('\n').map((l) => l.trim()).filter(Boolean).join(' | ').slice(0, 420));
} catch (e) { console.log('STOPPED', String(e.message ?? e)); }
console.log('page errors:', pageErrors.length ? pageErrors : 'none');
await b.close();
