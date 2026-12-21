// Makes one fictional care plan with goals for an enrolled demo member who has an approved authorization, and prints
// the episode to open. Demo data only.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage();
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
const out = await p.evaluate(async (api) => {
  const call = async (path, init = {}) => { const r = await fetch(api + path, { credentials: 'include', ...init, headers: { 'content-type': 'application/json', ...(window.__ag ? { 'x-agency-id': window.__ag } : {}) } }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const meta = await call('/api/meta'); window.__ag = meta.body.agency.id;
  const auths = await call('/api/o/authorization/query', { method: 'POST', body: JSON.stringify({ pageSize: 200 }) });
  const list = auths.body.rows ?? auths.body.records ?? [];
  const a = list.find((x) => x.status === 'approved' && /^W\d{7}$/.test(String(x.plan_reference ?? '')) && x.episode_id && x.type !== 'outreach');
  if (!a) return { error: 'no approved authorization with a W number', n: list.length, keys: Object.keys(auths.body ?? {}) };
  const plans = await call(`/api/clinical/episodes/${a.episode_id}/care-plans`);
  let plan = (plans.body.plans ?? plans.body ?? [])[0];
  if (!plan) { const made = await call('/api/clinical/care-plans', { method: 'POST', body: JSON.stringify({ episodeId: a.episode_id }) }); plan = made.body.plan ?? made.body; if (!plan?.id) return { error: 'care plan not made', made }; }
  const goals = [['physical_developmental', 'See the primary care doctor every three months', 'in_progress'], ['housing', 'Move into stable housing', 'not_started'], ['mental_health', 'Attend counseling twice a month', 'in_progress']];
  const made = [];
  for (const [domain, goal, status] of goals) { const g = await call('/api/o/care_plan_goal', { method: 'POST', body: JSON.stringify({ care_plan_id: plan.id, member_id: a.member_id, domain, goal, status, target_date: '2027-03-31' }) }); made.push(g.status); if (g.body?.id) await call('/api/o/care_plan_intervention', { method: 'POST', body: JSON.stringify({ care_plan_id: plan.id, goal_id: g.body.id, member_id: a.member_id, description: 'Fictional: care manager helps book and attend', responsible_type: 'staff' }) }); }
  return { episode: a.episode_id, member: a.member_id, plan: plan.id, goals: made };
}, apiBase);
console.log(JSON.stringify(out).slice(0, 500));
await b.close();
