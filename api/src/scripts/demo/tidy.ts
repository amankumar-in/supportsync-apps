// Makes the filled agency look like a well-run one on an ordinary day, by the app's own steps: care plans go through
// approval, late work is done or given a new day, and claims move on to the payer and back. Run: scripts/demo.sh --tidy
/* eslint-disable @typescript-eslint/no-explicit-any */
import { at, call, day, find, goNow, goTo, ok, patch, state, who } from './lib.js';

const refused = new Map<string, number>();
async function attempt<T>(step: string, run: () => Promise<T>): Promise<T | undefined> {
  try { return await run(); } catch (error) { const why = `${step}: ${(error as Error).message.slice(0, 260)}`; refused.set(why, (refused.get(why) ?? 0) + 1); return undefined; }
}

async function carePlans(q: (sql: string, v?: unknown[]) => Promise<any[]>, byId: Map<string, string>) {
  const plans = await q(`select id, created_by, greatest(created_at, updated_at) as at from o_care_plan where agency_id = $1 and deleted_at is null and status = 'draft' order by created_at, id`, [state.agency]);
  let approved = 0; let waiting = 0; const want = { approved: 24, waiting: 3 };
  for (const [i, plan] of plans.entries()) {
    if (approved >= want.approved && waiting >= want.waiting) break;
    const cm = byId.get(plan.created_by) ?? 'supervisor';
    const wait = approved >= want.approved;
    // Spread over the past weeks, never before the draft was made; those still waiting were sent in the last days.
    const offset = wait ? -1 - waiting * 2 : -Math.max(3, 34 - approved - (approved % 3));
    goTo(new Date(Math.max(at(offset, 10, i % 50).getTime(), new Date(plan.at).getTime() + 3_600_000)));
    await attempt('care plan', async () => {
      const goals = await find(cm, 'care_plan_goal', 'care_plan_id', plan.id);
      const found = goals.find((g) => g.found_in?.length)?.found_in;
      for (const g of goals) {
        const fix = { ...(g.found_in?.length || !found ? {} : { found_in: found }), ...(String(g.member_words ?? '').trim() ? {} : { member_words: 'I want to feel steadier day to day.' }) };
        if (Object.keys(fix).length) await patch(cm, 'care_plan_goal', g.id, fix);
      }
      const { now } = await import('../../lib/clock.js');
      await patch(cm, 'care_plan', plan.id, { member_participated: true, participation_method: i % 4 === 3 ? 'phone' : 'in_person', participation_date: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now()) });
      await ok(cm, 'POST', `/api/clinical/care-plans/${plan.id}/submit`, { reviewerId: who.supervisor!.id });
      if (wait) { waiting++; return; }
      await ok('supervisor', 'POST', `/api/clinical/care-plans/${plan.id}/review`, { decision: 'approved' });
      approved++;
    });
  }
  goNow();
  console.log(`care plans approved ${approved}, waiting ${waiting}`);
}

/** A member whose care plan is approved has had the assessment reviewed too; two still wait for the reviewer. */
async function assessments(q: (sql: string, v?: unknown[]) => Promise<any[]>, byId: Map<string, string>) {
  const signed = await q(`select r.id, r.created_by, r.updated_at as at from o_form_response r where r.agency_id = $1 and r.deleted_at is null and r.status = 'signed'
    and exists (select 1 from o_care_plan p where p.agency_id = $1 and p.member_id = r.member_id and p.deleted_at is null and p.status <> 'draft') order by r.updated_at, r.id`, [state.agency]);
  let approved = 0; let waiting = 0;
  for (const [i, r] of signed.entries()) {
    goTo(new Date(new Date(r.at).getTime() + 86_400_000));
    await attempt('assessment review', async () => {
      await ok(byId.get(r.created_by) ?? 'supervisor', 'POST', `/api/clinical/responses/${r.id}/submit-for-review`, { reviewerId: who.supervisor!.id });
      if (i >= signed.length - 2) { waiting++; return; }
      await ok('supervisor', 'POST', `/api/clinical/responses/${r.id}/review`, { decision: 'approved' }); approved++;
    });
  }
  goNow();
  console.log(`assessments approved ${approved}, waiting ${waiting}`);
}

/** How many late tasks each person keeps. The rest were either done or moved to a coming day. */
const LATE: Record<string, number> = { care_manager: 4, care_manager2: 3, care_manager3: 3, supervisor: 7, clinician: 3, intake: 3, billing: 2, privacy: 2, admin: 2, nurse: 1 };
const WHY = ['Member asked to meet after the holidays.', 'Waiting for papers from the clinic.', 'Moved to the next home visit.', 'The plan has not answered yet.', 'Member was in the hospital this week.', 'Agreed with the supervisor.'];

async function tasks(q: (sql: string, v?: unknown[]) => Promise<any[]>, byId: Map<string, string>) {
  const late = await q(`select id, assignee_id from o_task where agency_id = $1 and deleted_at is null and status not in ('done', 'cancelled') and due_date < $2
    -- Holds, crisis and safety work, incidents, grievances, privacy work and anything urgent stay exactly as they are.
    and coalesce(priority, '') <> 'urgent' and coalesce(subject, '') || ' ' || coalesce(source_key, '') !~* 'safety|crisis|incident|grievance|privacy|records_request|hold'
    and not exists (select 1 from o_member m where m.id = o_task.member_id and m.safety_hold)
    order by assignee_id, due_date desc, id`, [state.agency, day(0)]);
  const seen = new Map<string, number>(); let done = 0; let moved = 0;
  for (const [i, t] of late.entries()) {
    const as = byId.get(t.assignee_id) ?? 'supervisor';
    const n = (seen.get(as) ?? 0) + 1; seen.set(as, n);
    if (n <= (LATE[as] ?? 2)) continue;
    const change = n % 2 ? { status: 'done' } : { due_date: day(1 + ((i * 3) % 24)), extension_reason: WHY[i % WHY.length] };
    const by = async (person: string) => { const r = await call(person, 'PATCH', `/api/o/task/${t.id}`, change); if (r.s >= 300) throw new Error(`${r.s} ${JSON.stringify(r.b)}`); };
    const went = await attempt('task', async () => { await by(as).catch(() => by('admin')); return true; });
    if (went) { if (n % 2) done++; else moved++; }
  }
  console.log(`late tasks ${late.length}: done ${done}, moved ${moved}`);
}

async function claims(q: (sql: string, v?: unknown[]) => Promise<any[]>) {
  const payer = (await q(`select id from o_payer where agency_id = $1 and name = 'CenCal Health' and deleted_at is null`, [state.agency]))[0].id;
  const drafts = await q(`select id from o_claim where agency_id = $1 and deleted_at is null and status = 'draft' and payer_id = $2 order by service_from, number`, [state.agency, payer]);
  const ready: string[] = [];
  // Eight stay as drafts.
  for (const c of drafts.slice(0, Math.max(0, drafts.length - 8))) await attempt('claim approve', async () => { await ok('admin', 'POST', `/api/billing/claims/${c.id}/approve`, { acknowledgeWarnings: true, reason: 'Warnings checked against the note.' }); ready.push(c.id); });
  const approved = await q(`select id from o_claim where agency_id = $1 and deleted_at is null and status = 'approved' and payer_id = $2 order by service_from, number`, [state.agency, payer]);
  const send = approved.slice(0, Math.max(0, approved.length - 6)).map((c) => c.id);
  if (send.length) await attempt('batch', async () => { const b = await ok('billing', 'POST', '/api/billing/batches', { claimIds: send }); await ok('billing', 'POST', `/api/billing/batches/${b.id ?? b.batch?.id}/transmit`, {}); });
  console.log(`claims approved ${ready.length}, sent ${send.length}`);
  // The payer answers for some of what was sent: most are paid, a few are denied or paid short.
  const out = await q(`select id from o_claim where agency_id = $1 and deleted_at is null and status = 'submitted' and payer_id = $2 order by service_from, number`, [state.agency, payer]);
  const body: string[] = []; let total = 0; let n = 0; const control = 301;
  for (const [i, c] of out.entries()) {
    if (i % 2) continue;
    const claim = await ok('billing', 'GET', `/api/o/claim/${c.id}`); const record = claim.record ?? claim;
    const lines = await find('billing', 'service_line', 'claim_id', c.id);
    const denied = i % 8 === 4; const short = i % 10 === 6;
    const billed = lines.reduce((s: number, l: any) => s + Number(l.charge ?? 0), 0);
    const paid = denied ? 0 : short ? Math.round(billed * 60) / 100 : billed; total += paid; n++;
    body.push(`CLP*${record.number}*${denied ? 4 : 1}*${billed}*${paid}*0*MC*PCN-${control}-${i}*11*1~`);
    for (const l of lines) {
      const charge = Number(l.charge ?? 0); const linePaid = denied ? 0 : short ? Math.round(charge * 60) / 100 : charge;
      body.push(`SVC*HC:${[l.service_code, l.modifier_1, l.modifier_2].filter(Boolean).join(':')}*${charge}*${linePaid}**${l.units}~`, `DTM*472*${String(l.service_date).slice(0, 10).replace(/-/g, '')}~`);
      if (charge > linePaid) body.push(`CAS*CO*${denied ? [197, 16, 29][i % 3] : 45}*${Math.round((charge - linePaid) * 100) / 100}~`);
      body.push(`REF*6R*${l.number}~`);
    }
  }
  await rejections(q, out.filter((_, i) => i % 2).slice(0, 3).map((c) => c.id), payer);
  if (!n) return;
  const d = day(0).replace(/-/g, '');
  const file = [`ISA*00*          *00*          *ZZ*953865941      *ZZ*HARBORCARE     *${d.slice(2)}*0900*^*00501*${String(control).padStart(9, '0')}*0*T*:~`, `GS*HP*953865941*HARBORCARE*${d}*0900*${control}*X*005010X221A1~`, 'ST*835*0001~', `BPR*I*${Math.round(total * 100) / 100}*C*ACH*CCP*01*999999992*DA*123456*1953865941**01*999988880*DA*98765*${d}~`, `TRN*1*EFT-${control}*1953865941~`, `DTM*405*${d}~`, 'N1*PR*CENCAL HEALTH~', 'REF*2U*95386~', 'N1*PE*HARBOR COMMUNITY CARE*XX*1234567893~', 'LX*1~', ...body, 'SE*0*0001~', `GE*1*${control}~`, `IEA*1*${String(control).padStart(9, '0')}~`].join('\n');
  await attempt('remittance', () => ok('billing', 'POST', '/api/billing/edi/import', { content: file, fileName: `cencal-${d}.835`, payerId: payer, post: true }));
  console.log(`claims answered ${n}`);
}

/** The plan's claim acknowledgement: it turns a few claims away before processing, so billing has something to fix. */
async function rejections(q: (sql: string, v?: unknown[]) => Promise<any[]>, ids: string[], payer: string) {
  const d = day(0).replace(/-/g, ''); const body: string[] = [];
  for (const [i, id] of ids.entries()) {
    const claim = await ok('billing', 'GET', `/api/o/claim/${id}`); const record = claim.record ?? claim;
    const [m] = await q(`select last_name, first_name from o_member where id = $1`, [record.member_id]);
    body.push(`HL*${4 + i}*3*PT~`, `NM1*QC*1*${m.last_name}*${m.first_name}~`, `TRN*2*${record.number}~`, `STC*A7:${[562, 33, 153][i % 3]}*${d}*U*${record.total_charge}~`);
  }
  const file = [`ISA*00*          *00*          *ZZ*953865941      *ZZ*HARBORCARE     *${d.slice(2)}*0900*^*00501*000000401*0*T*:~`, `GS*HN*953865941*HARBORCARE*${d}*0900*401*X*005010X214~`, 'ST*277*0001*005010X214~', `BHT*0085*08*ACK401*${d}*0900*TH~`,
    'HL*1**20*1~', 'NM1*PR*2*CENCAL HEALTH*****PI*95386~', 'HL*2*1*21*1~', 'NM1*41*2*HARBOR COMMUNITY CARE*****46*HARBORCARE~', 'HL*3*2*19*1~', 'NM1*85*2*HARBOR COMMUNITY CARE*****XX*1234567893~', ...body, 'SE*0*0001~', 'GE*1*401~', 'IEA*1*000000401~'].join('\n');
  await attempt('acknowledgement', () => ok('billing', 'POST', '/api/billing/edi/import', { content: file, fileName: `cencal-${d}.277`, payerId: payer, post: true }));
}

export async function tidy(q: (sql: string, v?: unknown[]) => Promise<any[]>) {
  const staff = await q(`select u.id, u.email from "user" u where u.email like '%@harbor.example.test'`);
  for (const s of staff) { const key = String(s.email).split('@')[0]!; if (!key.includes('.')) who[key] = { key, id: s.id, name: key, email: s.email, role: key, headers: {}, used: 0 }; }
  const byId = new Map(Object.values(who).map((p) => [p.id, p.key]));
  const only = process.env.DEMO_TIDY_ONLY;
  if (!only || only === 'plans') await carePlans(q, byId);
  if (!only || only === 'plans') await assessments(q, byId);
  if (!only || only === 'claims') await claims(q);
  if (!only || only === 'tasks') await tasks(q, byId);
  goNow();
  for (const [why, n] of refused) console.log(`  refused ${n}x  ${why}`);
}
