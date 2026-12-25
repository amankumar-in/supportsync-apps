// What the prescribing screens read: the work queue, one prescription with what stands in its way, the choices of the
// prescription form, and a member's side of it.
import { allergyLine } from '../meds/safety.js';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { getRecord, listRecords, visibleIds } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { continuedMatches, RESTRICTED_MATCH } from '../meds/chart-check.js';
import { EVENT_LABELS } from './log.js';
import { network } from './network.js';
import { prescriberProblem } from './prescribers.js';
import { controlledProblem, historyConsent, latestWeight, prepares, REQUEST, RX, rxWarnings } from './service.js';
import { agreementProblem, rxSettings } from './settings.js';

export const TABS = ['approval', 'drafts', 'send', 'failed', 'sent', 'canceled', 'all'] as const;
export type Tab = (typeof TABS)[number];
const OF: Record<Tab, string[] | null> = { approval: ['pending'], drafts: ['draft'], send: ['signed'], failed: ['error'], sent: ['sent', 'verified', 'printed', 'faxed', 'on_chart'], canceled: ['cancelled'], all: null };

export const staffWith = (agencyId: string, permission: string) => query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and $2 = any(held_permissions(m.agency_id, m.user_id)) order by u.name`, [agencyId, permission]);
const names = async (ids: unknown[]) => new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [ids.filter(Boolean)])).map((u) => [u.id, u.name]));

export async function status(ctx: Ctx) {
  const s = await rxSettings(ctx.agency.id);
  const problem = s.on ? agreementProblem(s, agencyToday(ctx)) : null;
  return { on: s.on && !problem, problem: s.on ? problem : 'Prescribing is off for this agency.', network_connected: network().connected, pdmp_name: s.pdmp_name, pdmp_url: s.pdmp_url };
}

export async function list(ctx: Ctx, input: { tab: Tab; mine?: boolean; member_id?: string | null; search?: string | null }) {
  const base = [...(input.member_id ? [{ field: 'member_id', op: 'eq' as const, value: input.member_id }] : []), ...(input.mine ? [{ field: 'prescriber_id', op: 'eq' as const, value: ctx.user.id }] : [])];
  const of = (tab: Tab) => [...base, ...(OF[tab] ? [{ field: 'status', op: 'in' as const, value: OF[tab] }] : [])];
  const got = await listRecords(ctx, RX, { q: input.search ?? undefined, filters: of(input.tab), sort: [{ field: 'written_on', dir: input.tab === 'approval' ? 'asc' : 'desc' }], pageSize: 500 });
  const who = await names(got.records.map((r) => r.prescriber_id));
  const counts: Record<string, number> = {};
  for (const tab of ['approval', 'drafts', 'send', 'failed'] as const) counts[tab] = (await listRecords(ctx, RX, { filters: of(tab), pageSize: 1 })).total;
  counts.requests = (await listRecords(ctx, REQUEST, { filters: [{ field: 'status', op: 'eq', value: 'pending' }, ...(input.mine ? [{ field: 'prescriber_id', op: 'eq' as const, value: ctx.user.id }] : []), ...(input.member_id ? [{ field: 'member_id', op: 'eq' as const, value: input.member_id }] : [])], pageSize: 1 })).total;
  return { rows: got.records.map((r) => ({ ...r, prescriber: who.get(String(r.prescriber_id)) ?? '' })), total: got.total, counts, can_prepare: prepares(ctx) && ctx.can('prescription.view'), ...(await status(ctx)) };
}

export async function requests(ctx: Ctx, input: { answered?: boolean; member_id?: string | null }) {
  const got = await listRecords(ctx, REQUEST, { filters: [{ field: 'status', op: 'in', value: input.answered ? ['approved', 'denied', 'replaced'] : ['pending'] }, ...(input.member_id ? [{ field: 'member_id', op: 'eq' as const, value: input.member_id }] : [])], sort: [{ field: 'received_on', dir: input.answered ? 'desc' : 'asc' }], pageSize: 500 });
  const who = await names(got.records.map((r) => r.prescriber_id));
  const meds = new Map((await query<{ id: string; name: string }>(`select id, concat_ws(' ', name, dose) as name from o_medication where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, got.records.map((r) => r.medication_id).filter(Boolean)])).map((m) => [m.id, m.name]));
  return { rows: got.records.map((r) => ({ ...r, prescriber: who.get(String(r.prescriber_id)) ?? '', medication: meds.get(String(r.medication_id)) ?? '', can_answer: ctx.can('rx.prescribe') && r.prescriber_id === ctx.user.id && r.status === 'pending', can_prepare: prepares(ctx) && r.status === 'pending' })) };
}

export async function detail(ctx: Ctx, id: string) {
  const r = await getRecord(ctx, RX, id, { audit: true }); const A = ctx.agency.id; const s = await rxSettings(A); const state = await status(ctx);
  const open = ['draft', 'pending'].includes(String(r.status)); const controlled = Boolean(r.controlled_schedule);
  const [member] = await query<Record<string, unknown>>(`select id, first_name, last_name, date_of_birth::text as date_of_birth from o_member where agency_id = $1 and id = $2`, [A, r.member_id]);
  const [pharmacy] = r.pharmacy_id ? await query<Record<string, unknown>>(`select id, name, phone, fax, street, city, state, zip from o_rx_pharmacy where agency_id = $1 and id = $2`, [A, r.pharmacy_id]) : [];
  const [site] = r.site_id ? await query<{ name: string }>(`select name from o_site where agency_id = $1 and id = $2`, [A, r.site_id]) : [];
  const who = await names([r.prescriber_id, r.prepared_by, r.approved_by, r.pdmp_checked_by]);
  const events = await query<{ id: string; at: Date; kind: string; detail: string; user_name: string }>(`select id, at, kind, detail, user_name from rx_event where agency_id = $1 and prescription_id = $2 order by at desc`, [A, id]);
  const linked = async (x: unknown, object: string) => (x && (await visibleIds(ctx, object, [String(x)])).has(String(x)) ? (await query(`select id, number, status from o_${object} where agency_id = $1 and id = $2`, [A, x]))[0] ?? null : null);
  const mine = ctx.can('rx.prescribe') && r.prescriber_id === ctx.user.id;
  return {
    record: r, member, pharmacy: pharmacy ?? null, allergies: await allergyLine(ctx, String(r.member_id), String(r.name)), location: site?.name ?? null, ...state,
    prescriber: who.get(String(r.prescriber_id)) ?? '', prepared_by: who.get(String(r.prepared_by)) ?? null, approved_by: who.get(String(r.approved_by)) ?? null, pdmp_checked_by: who.get(String(r.pdmp_checked_by)) ?? null,
    warnings: open ? (prepares(ctx) ? await rxWarnings(ctx, s, r as unknown as Parameters<typeof rxWarnings>[2]) : (r.warnings as unknown[] | null) ?? []) : [...((r.warnings as unknown[] | null) ?? []), ...(prepares(ctx) ? (await continuedMatches(A, id)).map((m) => ({ kind: 'restricted', severity: null, text: RESTRICTED_MATCH, reason: m.reason })) : [])],
    blocked: open ? (await prescriberProblem(ctx, String(r.prescriber_id))) ?? (controlled ? await controlledProblem(ctx, r) : null) : null,
    events: events.map((e) => ({ ...e, label: EVENT_LABELS[e.kind] ?? e.kind })),
    replaces: await linked(r.replaces_id, RX), request: await linked(r.request_id, REQUEST),
    series: r.series_id ? await query(`select id, number, status, series_no, earliest_fill_on::text as earliest_fill_on from o_prescription where agency_id = $1 and series_id = $2 and deleted_at is null order by series_no`, [A, r.series_id]) : [],
    can: {
      edit: open && state.on && prepares(ctx), submit: r.status === 'draft' && state.on && prepares(ctx), approve: open && state.on && mine, return: r.status === 'pending' && mine,
      cancel: r.status !== 'cancelled' && (ctx.can('rx.prescribe') || (open && prepares(ctx))), resend: r.status === 'error' && state.on && r.route_chosen === 'electronic' && state.network_connected && prepares(ctx),
      deliver: ['signed', 'error'].includes(String(r.status)) && state.on && prepares(ctx), print: Boolean(r.approved_at) && r.status !== 'cancelled', pdmp: controlled && r.status !== 'cancelled' && state.on && prepares(ctx),
    },
  };
}

/** Everything the prescription form offers. */
export async function form(ctx: Ctx, input: { member_id?: string | null; name?: string | null }) {
  if (!prepares(ctx)) throw forbidden('Your role does not allow you to prepare prescriptions.');
  const A = ctx.agency.id; const s = await rxSettings(A); const member = input.member_id ? await getRecord(ctx, 'member', input.member_id) : null;
  const medications = member && ctx.can('medication.view') ? (await listRecords(ctx, 'medication', { filters: [{ field: 'member_id', op: 'eq', value: member.id }, { field: 'status', op: 'in', value: ['active', 'on_hold'] }], pageSize: 200 })).records : [];
  const prescribers = await staffWith(A, 'rx.prescribe');
  // What the chart says against the medication being written, told while it is typed.
  const warnings = member && input.name?.trim() ? await rxWarnings(ctx, s, { member_id: member.id, name: input.name.trim() }) : [];
  return {
    ...(await status(ctx)), prescribers, weight_days: s.weight_days,
    sites: await query<{ id: string; name: string }>(`select id, name from o_site where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by name`, [A]),
    pharmacies: await query<Record<string, unknown>>(`select id, name, city, zip, phone, fax, open_24_hours, mail_order, specialty from o_rx_pharmacy where agency_id = $1 and deleted_at is null and active is not false order by name limit 2000`, [A]),
    preferred: member ? await query<{ pharmacy_id: string; is_primary: boolean }>(`select pharmacy_id, is_primary from o_rx_member_pharmacy where agency_id = $1 and member_id = $2 and deleted_at is null order by is_primary desc nulls last`, [A, member.id]) : [],
    medications, warnings, allergies: member ? await allergyLine(ctx, member.id, input.name?.trim() || undefined) : null, weight: member ? await latestWeight(A, member.id) : null,
    favorites: (await listRecords(ctx, 'rx_favorite', { sort: [{ field: 'name', dir: 'asc' }], pageSize: 500 })).records,
    drug_database: network().connected,
  };
}

/** A member's prescriptions, requests and preferred pharmacies, for the Medications tab. */
export async function forMember(ctx: Ctx, memberId: string) {
  await getRecord(ctx, 'member', memberId); const A = ctx.agency.id;
  const all = await list(ctx, { tab: 'all', member_id: memberId });
  return {
    on: all.on, can_prepare: all.can_prepare, rows: all.rows, network_connected: all.network_connected,
    pharmacies: await query<{ pharmacy_id: string; name: string; phone: string | null; city: string | null; is_primary: boolean }>(`select mp.pharmacy_id, p.name, p.phone, p.city, mp.is_primary from o_rx_member_pharmacy mp join o_rx_pharmacy p on p.id = mp.pharmacy_id where mp.agency_id = $1 and mp.member_id = $2 and mp.deleted_at is null order by mp.is_primary desc nulls last, p.name`, [A, memberId]),
    all_pharmacies: all.can_prepare || ctx.can('medication.edit') ? await query<{ id: string; name: string; city: string | null }>(`select id, name, city from o_rx_pharmacy where agency_id = $1 and deleted_at is null and active is not false order by name limit 2000`, [A]) : [],
    history_consent: await historyConsent(ctx, memberId),
    prescribers: all.can_prepare ? await staffWith(A, 'rx.prescribe') : [],
  };
}

/** Favorites, agency order sets and this member's own list, searched by at least three letters. No drug database is connected. */
export async function searchDrugs(ctx: Ctx, input: { q: string; member_id?: string | null }) {
  const q = input.q.trim().toLowerCase();
  if (q.length < 3) return { results: [], drug_database: network().connected };
  const data = await form(ctx, { member_id: input.member_id ?? null });
  const hit = (...words: unknown[]) => words.filter(Boolean).join(' ').toLowerCase().includes(q) || q.split(/\s+/).every((w) => words.join(' ').toLowerCase().includes(w));
  return {
    results: [
      ...data.medications.filter((m: RecordRow) => hit(m.name, m.dose)).map((m: RecordRow) => ({ source: 'list' as const, id: m.id, name: String(m.name), detail: String(m.dose ?? '') })),
      ...data.favorites.filter((f: RecordRow) => hit(f.name, f.drug, f.strength, f.set_name)).map((f: RecordRow) => ({ source: f.shared ? 'agency' as const : 'favorite' as const, id: f.id, name: String(f.name), detail: [f.drug, f.strength].filter(Boolean).join(' ') })),
    ].slice(0, 40),
    drug_database: network().connected,
  };
}
