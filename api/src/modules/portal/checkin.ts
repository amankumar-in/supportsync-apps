// Checking in before a visit: the member looks over what the office holds, a few days ahead, at home (PORT-142).
// Precedent: MyChart's eCheck-In. Nothing here changes the chart: what the member says is kept as theirs, and what they
// say is wrong becomes a task for the care team.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, fits } from '../../lib/errors.js';
import { memberSeesBills } from '../billing/portal-billing.js';
import { agencyHas } from '../platform-console/entitlements.js';
import { formatWhen } from '../scheduling/message-language.js';
import { memberCoverage } from './coverage.js';
import { currentLists } from './health.js';
import { getProfile } from './profile.js';
import { allowed, followUp, listTodos, logEvent, type View } from './service.js';
import { listAppointments, listToSign } from './wired.js';

export const STEPS = ['details', 'coverage', 'medicines', 'papers'] as const;
export type Step = (typeof STEPS)[number];
const WHAT: Record<Step, string> = { details: 'Contact details', coverage: 'Insurance', medicines: 'Medicines and allergies', papers: 'Forms and consents' };

interface Said { step: Step; ok: boolean; note: string | null; at: Date }

/** Only a visit of the member's own list that the agency asks them to get ready for. */
async function visitFor(view: View, id: string) {
  const visit = (await listAppointments(view)).upcoming.find((a) => a.id === id);
  if (!visit?.prepare) throw conflict('Check-in is not open for this visit.');
  return visit;
}

const said = async (view: View, id: string) => new Map((await query<Said>(
  `select detail->>'step' as step, (detail->>'ok')::boolean as ok, detail->>'note' as note, at from portal_event
    where agency_id = $1 and member_id = $2 and action = 'visit_checkin' and detail->>'visit' = $3 order by at`, [view.agency.id, view.member.id, id])).map((s) => [s.step, s]));

/** The steps this person may take: each shows what it asks about, and only what their access allows. */
export async function checkIn(view: View, id: string) {
  const visit = await visitFor(view, id);
  const answers = await said(view, id);
  const step = (key: Step, show: object) => ({ key, ...show, answer: answers.has(key) ? { ok: answers.get(key)!.ok, note: answers.get(key)!.note } : null });
  const steps = [];
  if (view.self) {
    const p = await getProfile(view);
    steps.push(step('details', { phone: p.phone, email: p.email, address: p.address_private ? null : [p.street, p.unit, p.city, p.state, p.zip].filter(Boolean).join(', ') || null }));
  }
  if (allowed(view, { scope: 'coverage' }).allow) steps.push(step('coverage', { plans: (await memberCoverage(view)).coverage.map((c) => ({ name: c.plan ?? c.payer, number: c.member_number })) }));
  if (agencyHas(view.agency, 'clinical') && allowed(view, { scope: 'health' }).allow) steps.push(step('medicines', await currentLists(view)));
  if (allowed(view, { scope: 'todos' }).allow) {
    const open = (await listTodos(view)).open.filter((t) => t.status === 'open' || t.status === 'returned').length + (await listToSign(view)).length;
    // Forms and signatures finish where they are: this step is done when nothing is left.
    steps.push({ key: 'papers' as const, open, answer: open ? null : { ok: true, note: null } });
  }
  return { id: visit.id, start: visit.start, time_zone: visit.time_zone, steps, done: steps.every((s) => s.answer),
    // Only where the agency bills members: a way to the bill, never part of being checked in.
    bill: await memberSeesBills(view) };
}

export async function answerCheckIn(view: View, id: string, input: { step: Exclude<Step, 'papers'>; ok: boolean; note?: string | null }) {
  if (view.preview) throw badRequest('The preview is read-only.');
  const now_ = await checkIn(view, id);
  if (!now_.steps.some((s) => s.key === input.step)) throw badRequest('This step is not part of your check-in.');
  const note = fits(input.note?.trim() ?? '', 1000, 'note') || null;
  if (!input.ok && !note) throw badRequest(view.lang === 'es' ? 'Díganos qué cambió.' : 'Tell us what changed.');
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'visit_checkin', detail: { visit: id, step: input.step, ok: input.ok, note } });
  if (!input.ok) await followUp(view, ['Check what the member reported while checking in', 'Check the check-in answers'], `${WHAT[input.step]}: ${note}\nVisit on ${formatWhen(new Date(now_.start), now_.time_zone).text}.`, 'follow_up', `checkin:${id}:${input.step}:${now().toISOString().slice(0, 16)}`);
  return checkIn(view, id);
}

/** For the staff page: the check-ins for this member's recent and coming visits. */
export const checkInsOf = (agencyId: string, memberId: string) => query<{ visit: string; step: Step; ok: boolean; note: string | null; by: string | null; proxy: boolean; assisted: boolean; at: Date }>(
  `select distinct on (detail->>'visit', detail->>'step') detail->>'visit' as visit, detail->>'step' as step, (detail->>'ok')::boolean as ok, detail->>'note' as note, actor_name as by, actor_kind = 'helper' as proxy, actor_kind = 'staff' as assisted, at
     from portal_event where agency_id = $1 and member_id = $2 and action = 'visit_checkin' and at > $3 order by detail->>'visit', detail->>'step', at desc`, [agencyId, memberId, new Date(now().getTime() - 60 * 86_400_000)]);
