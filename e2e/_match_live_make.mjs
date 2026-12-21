// Makes one fictional referral on the demo agency that resembles a member already on file, to check the match dialog.
import { chromium } from 'playwright';
const base = process.env.LIVE_WEB_URL; const apiBase = process.env.LIVE_API_URL;
const b = await chromium.launch(); const p = await b.newPage();
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(process.env.LIVE_ADMIN_EMAIL); await p.getByLabel('Password').fill(process.env.LIVE_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
const out = await p.evaluate(async (api) => {
  const call = async (path, init = {}) => { const r = await fetch(api + path, { credentials: 'include', ...init, headers: { 'content-type': 'application/json', ...(window.__ag ? { 'x-agency-id': window.__ag } : {}) } }); return r.json(); };
  const meta = await call('/api/meta'); window.__ag = meta.agency.id;
  const members = await call('/api/o/member/query', { method: 'POST', body: JSON.stringify({ pageSize: 25 }) });
  const m = (members.rows ?? members.records ?? []).find((x) => x.first_name && x.date_of_birth && x.phone);
  const program = (await call('/api/o/program/query', { method: 'POST', body: JSON.stringify({ pageSize: 20 }) })); const ecm = (program.rows ?? program.records ?? []).find((x) => x.type === 'ecm');
  if (!m || !ecm) return { error: 'no member or program', keys: Object.keys(members), msg: members.message, fields: members.fields };
  const r = await call('/api/o/referral', { method: 'POST', body: JSON.stringify({ direction: 'in', status: 'new', program_id: ecm.id, origin: 'hospital', person_first_name: m.first_name, person_last_name: m.last_name, person_dob: String(m.date_of_birth).slice(0, 10), person_phone: '8055550199', referrer_name: 'ZZTEST fictional referrer', reason: 'ZZTEST: fictional referral to check the match dialog.' }) });
  return { id: r.id, message: r.message };
}, apiBase);
console.log(JSON.stringify(out));
await b.close();
