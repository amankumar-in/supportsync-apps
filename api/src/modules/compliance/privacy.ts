// Privacy and security incidents, from the report to closing: triage, containment, evidence, the breach decision, notices and the review afterwards.
// Precedent: the privacy case in RLDatix and Symplr (steps, clocks and notices of one case on one page), PagerDuty for triage and escalation.
import { endAllSessions } from '../../auth/sessions.js';
import { query, transaction } from '../../db/client.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { area, bool, date, datetime, json, multi, pick, ref, text, user } from '../../objects/helpers.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { setAppStatus } from '../health-exchange/smart.js';
import { dateOf, fromLocal, parseDate, startOfDay, toLocal } from '../scheduling/tz.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { agencySetup, systemCtx } from '../workflow/store.js';
import { addAffected, affectedOf } from './affected.js';
import { writeDisclosure } from './disclosures.js';
import { preserve } from './evidence.js';
import { afterStep, endAllTasks, endTask, giveTask, manages, openActions, tell, type Ask, type Step } from './flow.js';
import { lineName, outsideLines, syncNotices } from './notices.js';
import { addWorkingHours, delayProblem, protectedInfoIn, type ComplianceSettings } from './rules.js';
import { officerFor, settingsFor } from './settings.js';

const PI = 'privacy_incident' as const;
const past = { max: 0 } as const;
const yes = (key: string, label: string, r: RecordRow, extra = {}): Ask => ({ ...pick(key, label, 'compliance_yes_no', { required: true, ...extra }), initial: r[key] === 'undecided' ? undefined : r[key] });
const owns = (r: RecordRow, ctx: Ctx) => manages(ctx) && r.stage !== 'closed';
export const noPhi = (r: RecordRow) => r.phi_involved === 'no';
const responsible = (r: RecordRow, ctx: Ctx) => (r.assigned_to as string | null) ?? ctx.user.id;
export interface ContainmentLine { at: string; kind: string; note: string | null; by_name: string }
const contained = (ctx: Ctx, r: RecordRow, kind: string, note: string | null, at?: unknown): ContainmentLine[] => [...((r.containment_actions as ContainmentLine[] | null) ?? []), { at: at ? String(at) : now().toISOString(), kind, note, by_name: ctx.user.name }];
const FACTORS = [['risk_information', 'Information involved', 'Information risk'], ['risk_recipient', 'Who received or used it', 'Recipient risk'], ['risk_acquired', 'Whether it was viewed or acquired', 'Acquisition risk'], ['risk_mitigation', 'How far the risk was reduced', 'Remaining risk']] as const;
const highFactor = (r: RecordRow) => FACTORS.find(([k]) => r[`${k}_level`] === 'high');

/** When triage is due: an hour while information is exposed or the severity is 1, else hours of the working day. */
async function triageDue(ctx: Ctx, r: RecordRow, from: Date): Promise<Date> {
  const s = await settingsFor(ctx.agency.id); const urgent = r.ongoing === true || r.severity === '1'; if (urgent) return new Date(from.getTime() + s.triage_hours_critical * 3600_000);
  const zone = ctx.agency.timezone; const local = toLocal(from, zone); const w = addWorkingHours(dateOf(local), local.h * 60 + local.mi, s.triage_hours_other, (await agencySetup(ctx.agency.id)).calendar);
  return fromLocal({ ...parseDate(w.day), h: Math.floor(w.minutes / 60), mi: w.minutes % 60 }, zone);
}
/** The apps connected to the agency's records that are on now. */
const appsOn = (ctx: Ctx) => query<{ value: string; label: string }>(`select id::text as value, name as label from fhir_app where agency_id = $1 and status = 'active' order by name`, [ctx.agency.id]);
const reviewDue = async (ctx: Ctx, from: string, s: ComplianceSettings) => addBusinessDays(from, s.review_business_days, (await agencySetup(ctx.agency.id)).calendar);

export const privacySteps: Step[] = [
  {
    key: 'triage', label: 'Triage', primary: true, open: (r, ctx) => r.stage === 'reported' && owns(r, ctx),
    asks: (r) => [
      { ...pick('severity', 'Severity', 'privacy_severity', { required: true }), initial: r.severity }, { ...pick('category', 'Category', 'privacy_category', { required: true }), initial: r.category }, yes('phi_involved', 'Member information involved', r),
      { ...datetime('discovered_at', 'Discovered', { required: true, help: 'When anyone at the agency first knew.', ...past }), initial: r.discovered_at }, { ...pick('california', 'Unencrypted computer data of California residents', 'compliance_yes_no'), initial: r.california === 'undecided' ? undefined : r.california },
      { ...json('payer_ids', 'Health plans involved', { listOf: 'payer', help: 'The plans of the members you list are added automatically.' }), initial: r.payer_ids }, { ...bool('part2', 'Substance use treatment records (Part 2)'), initial: r.part2 },
      { ...ref('vendor_id', 'Vendor', 'organization'), initial: r.vendor_id }, date('vendor_discovered_on', 'Vendor discovery date', past), { ...ref('data_owner_id', 'Owner of the data, if not the agency', 'organization'), initial: r.data_owner_id }, { ...user('subject_user_id', 'Staff member involved'), initial: r.subject_user_id },
    ],
    run: async (ctx, r, v) => {
      if (v.subject_user_id === ctx.user.id) throw badRequest('You are the staff member involved. Assign the incident to someone else first.');
      if (v.vendor_discovered_on && !v.vendor_id) throw badRequest('Choose the vendor.');
      await endTask(ctx, PI, r.id, 'triage'); await endTask(ctx, PI, r.id, 'triage_late');
      await giveTask(ctx, PI, r, 'contain', 'Contain privacy incident', responsible(r, ctx), agencyToday(ctx), v.severity === '1' ? 'urgent' : 'high');
      return { patch: { ...v, california: v.california ?? 'undecided', stage: 'triage', triaged_at: now().toISOString() } };
    },
  },
  {
    key: 'contain', label: 'Record containment', primary: true, open: (r, ctx) => r.stage === 'triage' && owns(r, ctx), asks: (_r, ctx) => [{ ...area('containment', 'Containment', { required: true, help: 'What stopped the exposure.' }), rows: 4 }, date('contained_on', 'Contained date', { required: true, ...past, initial: agencyToday(ctx) } as Partial<Ask>)],
    run: async (ctx, r, v, s) => {
      await endTask(ctx, PI, r.id, 'contain');
      if (!noPhi(r)) await giveTask(ctx, PI, r, 'decide', 'Complete risk assessment for', responsible(r, ctx), null, 'high');
      return { patch: { ...v, stage: 'contained', ongoing: false, review_due: r.severity === '1' ? await reviewDue(ctx, String(v.contained_on), s) : r.review_due } };
    },
  },
  {
    key: 'assess', label: 'Assess risk', primary: (r) => r.stage === 'contained', open: (r, ctx) => ['contained', 'assessment'].includes(String(r.stage)) && !r.decision && !noPhi(r) && owns(r, ctx),
    asks: (r) => FACTORS.flatMap(([k, l, level]) => [{ ...area(k, l, { required: true }), initial: r[k], rows: 3 }, { ...pick(`${k}_level`, level, 'privacy_risk', { required: true }), initial: r[`${k}_level`] }]),
    run: async (_ctx, _r, v) => ({ patch: { ...v, stage: 'assessment' } }),
  },
  {
    key: 'decide', label: 'Record breach decision', primary: true, open: (r, ctx) => r.stage === 'assessment' && !r.decision && owns(r, ctx), warning: 'The decision cannot be changed after you save it.',
    asks: (r) => [
      pick('decision', 'Breach decision', 'privacy_decision', { required: true }), pick('decision_exception', 'Exception', 'privacy_exception', { required: true, visibleWhen: { field: 'decision', in: ['exception'] } }),
      ...(highFactor(r) ? [{ ...area('decision_explain', `Why the probability is low although “${highFactor(r)![1]}” is rated high`, { required: true, visibleWhen: { field: 'decision', in: ['low_probability'] } }), rows: 3 }] : []),
      { ...pick('california', 'Unencrypted computer data of California residents', 'compliance_yes_no', { required: true, visibleWhen: { field: 'decision', in: ['breach'] } }), initial: r.california === 'undecided' ? undefined : r.california, choices: ['yes', 'no'] },
      // A breach goes into each affected member’s accounting of disclosures (45 CFR 164.528), so who got what is asked here.
      text('went_to', 'Who received or saw the information', { required: true, visibleWhen: { field: 'decision', in: ['breach'] }, help: 'When nobody is known, as with a stolen device, write “Not known”.' }),
      multi('went_kinds', 'Kinds of information', 'disclosure_category', { required: true, visibleWhen: { field: 'decision', in: ['breach'] } }),
      { ...area('decision_reason', 'Decision reason', { required: true }), rows: 4 },
    ],
    run: async (ctx, r, v, s) => {
      const breach = v.decision === 'breach'; const affected = await affectedOf(ctx, r.id);
      if (breach && !affected.length && !r.vendor_id) throw badRequest('List the members affected before you record a breach.');
      await endTask(ctx, PI, r.id, 'decide');
      const { decision_explain: explain, went_to: wentTo, went_kinds: wentKinds, ...rest } = v; if (!breach) delete rest.california;
      if (breach) {
        const day = String(r.occurred_on ?? r.discovered_on ?? agencyToday(ctx)).slice(0, 10); const sent = startOfDay(day, ctx.agency.timezone);
        for (const a of affected) await writeDisclosure(ctx, { memberId: a.member_id, recipientName: String(wentTo), purpose: 'mistake', categories: wentKinds as string[], description: `Received or seen without permission (privacy incident ${r.number}).`, legalBasis: 'none', basisDetail: `Breach decision on privacy incident ${r.number}`, at: sent, by: null });
      }
      return { patch: { ...rest, decision_reason: explain ? `${v.decision_reason}\n\n${explain}` : v.decision_reason, stage: breach ? 'notices' : 'review', decided_by: ctx.user.id, decided_at: now().toISOString(), affected_count: affected.length, review_due: breach || r.severity === '1' ? (r.review_due ?? await reviewDue(ctx, String(r.contained_on).slice(0, 10), s)) : null } };
    },
  },
  {
    key: 'outside', label: 'Record outside notice', open: (r, ctx) => r.stage !== 'reported' && !noPhi(r) && owns(r, ctx), warning: 'Records that you sent it. SupportSync does not send it.',
    asks: async (r, ctx) => [
      { ...text('line', 'Sent to', { required: true }), options: [...(await outsideLines(ctx, r)).filter((n) => !n.sent_on).map((n) => ({ value: n.key, label: lineName(n) })), { value: 'other', label: 'Someone else' }] },
      text('name', 'Name', { visibleWhen: { field: 'line', in: ['other'] }, required: true }), pick('method', 'Method sent', 'outside_method', { required: true }), datetime('sent_at', 'Date and time', { required: true, ...past }),
      { ...yes('contains_phi', 'The notice names members or their health information', {} as RecordRow), choices: ['yes', 'no'] }, { ...text('reference', 'Confirmation number, or the person who took the call'), either: 'proof' }, { ...text('proof', 'File, such as the fax report'), file: true, either: 'reference' },
    ],
    run: async (ctx, r, v, s) => {
      if (v.contains_phi === 'yes' && !s.secure_methods.includes(String(v.method))) throw badRequest('Member information may leave only by a method the agency agreed on as secure. Choose the secure method you used, or change the list in Compliance settings.');
      const lines = await outsideLines(ctx, r); const line = lines.find((n) => n.key === v.line); const sentOn = dayIn(ctx.agency.timezone, new Date(String(v.sent_at)));
      const sent = { key: line?.key ?? `other:${now().getTime()}`, to: line?.to ?? 'other', name: line?.name ?? (v.name as string), due: line?.due ?? null, at: line?.at ?? null, basis: line?.basis ?? '', required: line?.required ?? false, sent_on: sentOn, sent_at: v.sent_at, method: v.method, reference: v.reference, document_id: v.proof, by_name: ctx.user.name };
      await endTask(ctx, PI, r.id, `notify:${sent.key}`);
      return { patch: { outside_notices: [...((r.outside_notices as unknown[] | null) ?? []), sent] }, note: lineName(sent) };
    },
  },
  {
    key: 'delay', label: 'Record law enforcement delay', open: (r, ctx) => !noPhi(r) && Boolean(r.discovered_on) && owns(r, ctx),
    asks: () => [text('delay_basis', 'Law enforcement agency', { required: true }), text('delay_official', 'Official', { required: true }), pick('delay_form', 'Request', 'delay_form', { required: true }), date('delay_stated_on', 'Request date', { required: true, ...past }), date('delay_until', 'Delay until', { required: true }), { ...text('delay_document_id', 'Written statement'), file: true }],
    run: async (_ctx, _r, v) => { const problem = delayProblem({ written: v.delay_form === 'written', stated_on: String(v.delay_stated_on), until: String(v.delay_until) }); if (problem) throw badRequest(problem); return { patch: v, note: `${v.delay_official}, ${v.delay_basis}` }; },
  },
  {
    key: 'delay_end', label: 'End law enforcement delay', open: (r, ctx) => Boolean(r.delay_until) && String(r.delay_until).slice(0, 10) > agencyToday(ctx) && owns(r, ctx), asks: () => [text('why', 'Reason', { required: true })],
    run: async (ctx, _r, v) => ({ patch: { delay_until: agencyToday(ctx) }, note: String(v.why) }),
  },
  {
    key: 'review', label: 'Complete post-incident review', primary: true, open: (r, ctx) => ['notices', 'review', 'contained'].includes(String(r.stage)) && !r.reviewed_on && (Boolean(r.decision) || noPhi(r)) && owns(r, ctx),
    asks: () => [{ ...area('timeline', 'Timeline', { required: true }), rows: 5 }, { ...area('root_cause', 'Root cause', { required: true }), rows: 4 }, { ...area('fixes', 'Fixes made', { required: true }), rows: 3 }, { ...area('tests_added', 'Tests and checks added', { required: true }), rows: 3 }, { ...area('lessons', 'Lessons learned', { required: true }), rows: 3 }],
    run: async (ctx, r, v) => ({ patch: { ...v, reviewed_on: agencyToday(ctx), ...(r.stage === 'contained' ? { stage: 'review' } : {}) } }),
  },
  {
    key: 'close', label: 'Close', primary: true, open: (r, ctx) => owns(r, ctx) && (['notices', 'review'].includes(String(r.stage)) || (noPhi(r) && ['triage', 'contained'].includes(String(r.stage)))),
    run: async (ctx, r) => {
      const missing: string[] = []; const affected = await affectedOf(ctx, r.id);
      if (!r.contained_on && r.category !== 'attempt_no_access') missing.push('containment');
      if (r.decision === 'breach') { const unsent = affected.filter((a) => !a.sent_on).length; if (unsent) missing.push(`member notices (${unsent})`); }
      missing.push(...(await outsideLines(ctx, r)).filter((n) => n.required && !n.sent_on).map((n) => `notice to ${lineName(n)}`));
      if ((r.severity === '1' || r.decision === 'breach') && !r.reviewed_on) missing.push('post-incident review');
      const left = await openActions(ctx, 'privacy_incident_id', r.id); if (left) missing.push(`corrective actions (${left})`);
      if (missing.length) throw badRequest(`Not ready to close. Missing: ${missing.join(', ')}.`);
      await endAllTasks(ctx, PI, r.id);
      return { patch: { stage: 'closed', closed_on: agencyToday(ctx) } };
    },
  },
  // ----- What can be done at any time -----
  {
    key: 'containment', label: 'Add containment action', open: (r, ctx) => r.stage !== 'reported' && owns(r, ctx), asks: () => [pick('kind', 'Action', 'containment_action', { required: true }), datetime('at', 'Date and time', { required: true, ...past }), text('note', 'Details')],
    run: async (ctx, r, v) => { const found = protectedInfoIn(String(v.note ?? '')); if (found) throw badRequest(`Remove the ${found} from the details.`); return { patch: { containment_actions: contained(ctx, r, String(v.kind), v.note as string | null, v.at) } }; },
  },
  {
    key: 'sessions', label: 'End all sessions of a person', open: (r, ctx) => owns(r, ctx) && ctx.can('setup.users'), warning: 'Signs the person out on every device now.', asks: (r) => [{ ...user('user_id', 'Staff member', { required: true }), initial: r.subject_user_id }],
    run: async (ctx, r, v) => {
      const id = String(v.user_id); const n = await endAllSessions(id); const [u] = await query<{ name: string }>(`select name from "user" where id = $1`, [id]);
      await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: id, summary: `Ended all sessions (${n}) for ${String(r.number)}`, ip: ctx.ip, userAgent: ctx.userAgent });
      const note = `${u?.name ?? 'Staff'}, ${count(n, 'session')}`; return { patch: { containment_actions: contained(ctx, r, 'sessions_ended', note) }, note };
    },
  },
  {
    key: 'integration', label: 'Turn off a connected app', open: (r, ctx) => owns(r, ctx) && ctx.can('setup.integrations'), warning: 'Everyone connected through this app is disconnected now.', asks: async (_r, ctx) => [{ ...text('app', 'Connected app', { required: true }), options: await appsOn(ctx) }],
    run: async (ctx, r, v) => { const name = (await appsOn(ctx)).find((a) => a.value === v.app)?.label ?? 'App'; await setAppStatus(ctx, String(v.app), false); return { patch: { containment_actions: contained(ctx, r, 'integration_off', name) }, note: name }; },
  },
  {
    key: 'severity', label: 'Change severity', open: (r, ctx) => owns(r, ctx), asks: (r) => [{ ...pick('severity', 'Severity', 'privacy_severity', { required: true }), initial: r.severity }, text('why', 'Reason', { required: true })],
    run: async (ctx, r, v) => ({ patch: { severity: v.severity, ...(r.stage === 'reported' && r.reported_at ? { triage_due: (await triageDue(ctx, { ...r, severity: v.severity } as RecordRow, new Date(String(r.reported_at)))).toISOString() } : {}) }, note: String(v.why) }),
  },
  {
    key: 'link', label: 'Link records', open: (r, ctx) => owns(r, ctx),
    asks: (r) => [{ ...text('device', 'Device', { help: 'Its name or serial number.' }), initial: r.device }, { ...json('disclosure_ids', 'Disclosures', { listOf: 'disclosure' }), initial: r.disclosure_ids }, { ...json('document_ids', 'Documents', { listOf: 'document' }), initial: r.document_ids }, { ...json('related_ids', 'Related incidents', { listOf: PI }), initial: r.related_ids }],
    run: async (_ctx, r, v) => { if (((v.related_ids as string[] | null) ?? []).includes(r.id)) throw badRequest('An incident cannot be linked to itself.'); return { patch: v }; },
  },
  {
    key: 'evidence', label: 'Preserve evidence', open: (r, ctx) => owns(r, ctx), asks: (r, ctx) => [{ ...date('from', 'From date', { required: true, ...past }), initial: r.occurred_on ?? r.discovered_on }, { ...date('to', 'To date', { required: true, ...past }), initial: agencyToday(ctx) }, text('why', 'Reason', { required: true })],
    run: async (ctx, r, v) => {
      if (String(v.from) > String(v.to)) throw badRequest('From date must be before To date.');
      const kept = await preserve(ctx, r, String(v.why), { from: String(v.from), to: String(v.to) }); if (!kept) throw badRequest('Name the staff member involved, a member or a linked record first, so that there is something to preserve.');
      return { note: `${count(kept.events, 'audit entry', 'audit entries')}, ${count(kept.versions, 'record')}` };
    },
  },
  {
    key: 'assign', label: 'Assign owner', open: (r, ctx) => owns(r, ctx), asks: (r) => [{ ...user('assigned_to', 'Owner', { required: true }), initial: r.assigned_to }],
    run: async (ctx, r, v) => {
      if (v.assigned_to === r.subject_user_id) throw badRequest('The owner cannot be the staff member involved.'); await tell(ctx, v.assigned_to as string, PI, r.id);
      if (r.stage === 'reported') { await endAllTasks(ctx, PI, r.id); await giveTask(ctx, PI, r, 'triage', 'Triage privacy incident', v.assigned_to as string, agencyToday(ctx), 'urgent'); } return { patch: { assigned_to: v.assigned_to, owner_id: v.assigned_to } };
    },
  },
  {
    key: 'false_alarm', label: 'Close as false alarm', danger: true, open: (r, ctx) => Boolean(r.rule_key) && !r.decision && owns(r, ctx), warning: 'The incident is closed and can no longer be changed.', asks: () => [{ ...area('false_alarm_reason', 'Reason', { required: true }), rows: 4 }],
    run: async (ctx, r, v) => { await endAllTasks(ctx, PI, r.id); return { patch: { ...v, false_alarm: true, phi_involved: 'no', stage: 'closed', closed_on: agencyToday(ctx) }, note: String(v.false_alarm_reason) }; },
  },
];

/** What a new incident starts: its clock, its owner and task, and the evidence as it stands now. */
export async function onPrivacyIncident(ctx: Ctx, r: RecordRow): Promise<void> {
  if (r.reported_at || r.stage === 'closed') return;
  const at = now(); const due = await triageDue(ctx, r, at); const owner = await officerFor(ctx.agency.id, [r.subject_user_id as string]);
  const saved = await sysUpdate(ctx, PI, r.id, { reported_at: at.toISOString(), triage_due: due.toISOString(), assigned_to: owner, ...(owner ? { owner_id: owner } : {}) });
  await giveTask(ctx, PI, r, 'triage', 'Triage privacy incident', owner, dayIn(ctx.agency.timezone, due), 'urgent');
  await tell(ctx, owner, PI, r.id); await preserve(ctx, saved, 'Incident opened');
}
afterStep.set(PI, syncNotices);

/** "Report a concern", open to everyone who can sign in. The receipt repeats nothing that was typed. */
export interface Concern {
  category: string; what_happened: string; done_so_far?: string | null; occurred_on?: string | null; discovered_at?: string | null; subject_user_id?: string | null; phi_involved?: string | null; ongoing?: boolean | null; device?: string | null; member_ids?: string[] | null; document_ids?: string[] | null;
  reported_from?: string | null; reporter_member_id?: string | null; reporter_name?: string | null; report_method?: string | null;
}
export async function reportConcern(ctx: Ctx, i: Concern, source = 'Staff report'): Promise<{ id: string; number: string }> {
  const found = protectedInfoIn(`${i.what_happened} ${i.done_so_far ?? ''}`); if (found) throw badRequest(`Remove the ${found}. Describe what happened without names, birth dates or ID numbers.`);
  if (i.reported_from === 'member' && !i.reporter_member_id) throw badRequest('Choose the member who reported it.');
  // Only what the reporter may open can be linked.
  for (const id of [...(i.member_ids ?? []), ...(i.reporter_member_id ? [i.reporter_member_id] : [])]) await getRecord(ctx, 'member', id); for (const id of i.document_ids ?? []) await getRecord(ctx, 'document', id);
  const { member_ids, ...fields } = i;
  const made = await sysCreate(ctx, PI, { ...fields, discovered_at: i.discovered_at ?? now().toISOString(), reported_from: i.reported_from ?? 'staff', phi_involved: i.phi_involved ?? 'undecided', ongoing: i.ongoing === true, source });
  if (member_ids?.length) await addAffected(ctx, made.id, member_ids, 'reported', { system: true });
  return { id: made.id, number: String(made.number) };
}

/** Attacks that reached nothing, entered together: one closed line for each, outside the notice steps and the statistics of breaches. */
export async function logAttempts(ctx: Ctx, rows: Array<{ what_happened: string; from: string; to?: string | null; attempts: number }>): Promise<{ added: number }> {
  if (!manages(ctx)) throw forbidden('Your role cannot add attempts.');
  const today = agencyToday(ctx);
  for (const [n, x] of rows.entries()) {
    const found = protectedInfoIn(x.what_happened); if (found) throw badRequest(`Line ${n + 1}: remove the ${found}.`);
    if (x.from > today || (x.to && (x.to > today || x.to < x.from))) throw badRequest(`Line ${n + 1}: check the dates.`);
  }
  const at = now().toISOString();
  for (const x of rows) await sysCreate(ctx, PI, { category: 'attempt_no_access', severity: '4', what_happened: x.what_happened, occurred_on: x.from, attempts_until: x.to ?? x.from, attempts: x.attempts, phi_involved: 'no', source: 'Attempt log', reported_at: at, stage: 'closed', closed_on: today, assigned_to: ctx.user.id });
  return { added: rows.length };
}

export interface Detected {
  /** The rule that fired: a stable key, and its name as people read it. */ rule: string; rule_name: string;
  severity: '1' | '2' | '3' | '4'; /** A value of the list privacy_category. */ category: string;
  /** One plain sentence without a name, birth date or ID number. */ what_happened: string;
  /** What triggered it, as name and value: "Records opened", 214. No names of members. */ facts: Array<{ name: string; value: string | number }>;
  user_id?: string | null; device?: string | null; ip?: string | null; occurred_at?: Date; member_ids?: string[];
  /** What makes two signals the same event, such as the person and the day. While its incident is open, a repeat is added to it. */ same: string;
  /** Fired on fictional data to test the rule. */ practice?: boolean;
}
/** Opens an incident for a signal the product noticed by itself (access checks, audit chain, sign-in). It names the rule and what triggered it, never a member. */
export async function openDetectedIncident(agencyId: string, d: Detected): Promise<{ id: string; number: string; created: boolean }> {
  const found = protectedInfoIn(`${d.what_happened} ${d.facts.map((f) => f.value).join(' ')}`); if (found) throw new Error(`A detected incident must not hold a ${found}`);
  const ctx = await systemCtx(agencyId); const key = `${d.practice ? 'test:' : ''}${d.rule}:${d.same}`; const at = (d.occurred_at ?? now()).toISOString(); const seen = { at, ip: d.ip ?? null, facts: d.facts };
  // One incident for one event, also when two servers notice it at the same time.
  return transaction(async (q) => {
    await q(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`detected:${agencyId}:${key}`]);
    const [open] = await query<{ id: string; number: string; rule_facts: { ip: string | null; seen: unknown[] } | null }>(`select id, number, rule_facts from o_privacy_incident where agency_id = $1 and rule_key = $2 and stage <> 'closed' and deleted_at is null limit 1`, [agencyId, key]);
    if (open) { await sysUpdate(ctx, PI, open.id, { rule_facts: { ip: open.rule_facts?.ip ?? d.ip ?? null, seen: [...(open.rule_facts?.seen ?? []), seen].slice(-50) } }, 'Noticed again'); return { id: open.id, number: open.number, created: false }; }
    const made = await sysCreate(ctx, PI, { category: d.category, severity: d.severity, what_happened: d.what_happened, occurred_on: dayIn(ctx.agency.timezone, new Date(at)), discovered_at: now().toISOString(), phi_involved: 'undecided', subject_user_id: d.user_id ?? null, device: d.device ?? null, practice: d.practice === true, source: 'Detected', rule_key: key, rule_name: d.rule_name, rule_facts: { ip: d.ip ?? null, seen: [seen] } });
    if (d.member_ids?.length) await addAffected(ctx, made.id, d.member_ids, 'detected', { system: true });
    return { id: made.id, number: String(made.number), created: true };
  });
}
