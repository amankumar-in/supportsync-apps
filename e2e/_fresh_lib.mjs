// Shared by the fresh-case walk-through: sign in, call the API the way the screens do, and read the case's workflow.
import { chromium, devices } from 'playwright';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
export const live = process.argv.includes('--live');
export const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
export const apiBase = live ? process.env.LIVE_API_URL : '';
export const OUT = '/private/tmp/claude-501/s/963864299358/scratchpad/fresh';
const STATE = `${OUT}/state-${live ? 'live' : 'local'}.json`;
export const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};
export const save = () => writeFileSync(STATE, JSON.stringify(state, null, 1));
export const mask = (s) => String(s).replaceAll(base, '<site>').replaceAll(apiBase || '\u0000', '<api>');
export async function open({ phone = false, role = 'admin' } = {}) {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  // One sign-in per person is kept and reused, as a browser left open would (the file stays in the scratch folder).
  const kept = `${OUT}/session-${live ? 'live' : 'local'}-${role}.json`;
  const ctx = await b.newContext({ ...(phone ? devices['iPhone 13'] : { viewport: { width: 1440, height: 1000 } }), ...(existsSync(kept) ? { storageState: kept } : {}) });
  const p = await ctx.newPage(); p.setDefaultTimeout(25000);
  const errs = []; p.on('pageerror', (e) => errs.push('page: ' + String(e).slice(0, 200)));
  p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session|get-session/.test(r.url())) errs.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 120)); });
  await p.goto(base + '/'); await p.waitForTimeout(2500);
  if (new URL(p.url()).pathname.startsWith('/sign-in')) {
    await p.goto(base + '/sign-in');
    // The demo agency's other staff sign in with their own demo accounts (same demo password as the administrator).
    await p.getByLabel('Work email').fill(role !== 'admin' ? `${role}@demo.supportsync.test` : live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
    await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
    await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
    await ctx.storageState({ path: kept });
  }
  /** Calls the API as the signed-in person, the way the screens do. */
  const call = (method, path, body) => p.evaluate(async ({ apiBase, method, path, body }) => {
    const agency = localStorage.getItem('supportsync.agencyId');
    const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), 'x-agency-id': agency }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, json, text: json ? null : text.slice(0, 300) };
  }, { apiBase, method, path, body });
  const ok = async (method, path, body) => { const r = await call(method, path, body); if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.json ?? r.text).slice(0, 400)}`); return r.json; };
  const shot = async (name) => { await p.waitForTimeout(1200); await p.screenshot({ path: `${OUT}/${name}.png` }); };
  /** Where the case stands in its workflow: phase, and the steps that are open, with what each waits for. */
  const workflow = async (episodeId) => {
    const w = await ok('GET', `/api/workflow/record/episode/${episodeId}`);
    return w;
  };
  return { b, p, call, ok, shot, workflow, errs };
}

/** Prints where the case stands: its open steps, what each waits for and where it sends the person. */
export async function where(ok) {
  const w = await ok('GET', `/api/workflow/record/episode/${state.episodeId}`); const wf = w.workflows[0];
  const steps = wf.phases.flatMap((ph) => (ph.steps ?? []).map((s) => ({ ...s, n: ph.n })));
  const count = {}; for (const s of steps) count[s.status] = (count[s.status] ?? 0) + 1;
  console.log('--- workflow', JSON.stringify(count));
  for (const s of steps.filter((x) => ['available', 'in_progress', 'blocked', 'waiting', 'overdue'].includes(x.status)).slice(0, 12))
    console.log(`  [p${s.n}] ${s.key} ${s.status} ${s.kind} (${s.roleLabel}) | ${String(s.title).slice(0, 90)}\n      mode=${s.completionMode} manual=${s.allowManual} outcomes=${JSON.stringify(s.outcomes)} evidence=${JSON.stringify((s.evidence ?? []).map((e) => `${e.key}:${e.type}${e.required ? '*' : ''}`))}\n      waits: ${s.waitingFor ?? ''}${s.blockedReason ? ' | blocked: ' + s.blockedReason : ''} | open: ${s.open ? s.open.label + ' -> ' + s.open.path.replace(/[0-9a-f-]{36}/g, 'ID') : '(no link)'}`);
  const e = await ok('GET', `/api/o/episode/${state.episodeId}`); const r = e.record ?? e;
  console.log('--- case', r.number, 'stage', r.stage, '| cm', r._labels?.care_manager_id ?? null, '| engagement', r.engagement_status, '| consent', r.consent_status, '| enrolled', r.enrolled_on, '| attempts', r.outreach_attempts);
}
