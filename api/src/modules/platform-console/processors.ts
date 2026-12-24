// The register of outside services that may carry or work on members' information: who they are, what they do for us, where, and the
// agreement behind it. Operators keep it; every agency can read it. A service that is not approved here never receives a real member's
// data, whatever is switched on elsewhere. Made-up agencies need no agreement. Precedents: subprocessor lists of Zoom and Twilio.
import { dayIn, DEFAULT_ZONE } from '../../lib/agency-date.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit, type Operator } from './access.js';
import { CALIFORNIA_ONLY } from '../../platform/sensitive.js';
import { isFictionalOnly } from './tenant-info.js';

registerDdl(`create table if not exists pc_processor (
  id uuid primary key, service text not null, provider text not null, name text not null, purpose text not null, countries text[] not null default '{}', baa_reference text, baa_signed_on date, baa_ends_on date,
  no_training boolean not null default false, terms text, approved_at timestamptz, approved_by_name text, removed_at timestamptz, created_at timestamptz not null, updated_at timestamptz not null)`,
  `alter table pc_processor add column if not exists keeps_nothing boolean not null default false`,
`create unique index if not exists pc_processor_one on pc_processor (service, provider) where removed_at is null`,
`alter table pc_processor add column if not exists data text[] not null default '{}'`, `alter table pc_processor add column if not exists region text`, `alter table pc_processor add column if not exists in_california boolean not null default false`,
// The list as it stands in the agreement with one agency, and when somebody last compared it with the register.
`create table if not exists pc_processor_list (agency_id uuid primary key references agency(id) on delete cascade, services jsonb not null, attached_on date not null, by_name text not null, compared_at timestamptz not null, compared_by_name text not null)`);

export const SERVICES = { hosting: 'Servers, database and files', backups: 'Backups', texting: 'Texts and calls', email: 'Email', fax: 'Fax', clearinghouse: 'Claims and eligibility', prescribing: 'Electronic prescribing', media: 'Video and sound of visits', speech: 'Speech to text', ai: 'AI writing and questions', monitoring: 'Monitoring and support tools', identity: 'Identity checks of signers', seal: 'Digital seals on signed copies' } as const;
/** Kinds of data a service touches. */
export const DATA = { contact: 'Names and contact details', health: 'Health records', billing: 'Coverage and billing', messages: 'Messages', media: 'Pictures and sound', files: 'Documents', staff: 'Staff accounts' } as const;
export type Service = keyof typeof SERVICES;
export interface Processor {
  id: string; service: Service; provider: string; name: string; purpose: string; countries: string[]; baa_reference: string | null; baa_signed_on: string | null; baa_ends_on: string | null;
  data: Array<keyof typeof DATA>; region: string | null; /** Everything it keeps and processes stays in California. */ in_california: boolean; no_training: boolean; /** It drops what it received once the answer is sent. */ keeps_nothing: boolean; terms: string | null; created_at: Date; approved_at: Date | null; approved_by_name: string | null; updated_at: Date;
}
const COLUMNS = `id, service, provider, name, purpose, countries, baa_reference, baa_signed_on::text as baa_signed_on, baa_ends_on::text as baa_ends_on, no_training, keeps_nothing, terms, data, region, in_california, created_at, approved_at, approved_by_name, updated_at`;
export const listProcessors = () => query<Processor>(`select ${COLUMNS} from pc_processor where removed_at is null order by service, name`);

export type ProcessorInput = Omit<Processor, 'id' | 'created_at' | 'approved_at' | 'approved_by_name' | 'updated_at'> & { id?: string | null; approved: boolean };
/** Services that could learn from what they receive. */
const LEARNS: Service[] = ['media', 'speech', 'ai'];
/** What still stands between a service and "approved for member data". */
export function approvalProblem(p: Pick<Processor, 'service' | 'data' | 'region' | 'terms' | 'countries' | 'baa_reference' | 'baa_signed_on' | 'baa_ends_on' | 'no_training' | 'keeps_nothing'>, today: string): { field: string; text: string } | null {
  if (!p.baa_reference?.trim()) return { field: 'baa_reference', text: 'Agreement reference is required.' };
  if (!p.baa_signed_on || p.baa_signed_on > today) return { field: 'baa_signed_on', text: 'Signed date is required.' };
  if (p.baa_ends_on && p.baa_ends_on < today) return { field: 'baa_ends_on', text: 'The agreement has ended.' };
  if (!p.data.length) return { field: 'data', text: 'Data is required.' };
  if (!p.region?.trim()) return { field: 'region', text: 'Hosting region is required.' };
  if (LEARNS.includes(p.service) && !p.terms?.trim()) return { field: 'terms', text: 'Contract terms are required: how long the service keeps what it receives.' };
  if (LEARNS.includes(p.service) && !p.no_training) return { field: 'no_training', text: 'The contract must state that member information is never used to train or tune a model.' };
  if ((p.service === 'ai' || p.service === 'speech') && !p.keeps_nothing) return { field: 'keeps_nothing', text: 'The contract must state that the service keeps nothing once it has answered.' };
  if (p.countries.length !== 1 || p.countries[0] !== 'US') return { field: 'countries', text: 'Members’ information may be stored and processed in the United States only.' };
  return null;
}
export async function saveProcessor(o: Operator, i: ProcessorInput): Promise<string> {
  const at = now(); const today = dayIn(DEFAULT_ZONE, at);
  const [before] = i.id ? await query<Processor>(`select ${COLUMNS} from pc_processor where id = $1 and removed_at is null`, [i.id]) : [];
  if (i.id && !before) throw notFound('Service');
  const [same] = await query(`select 1 from pc_processor where service = $1 and provider = $2 and removed_at is null and id is distinct from $3`, [i.service, i.provider, i.id ?? null]);
  if (same) throw fieldError('provider', 'This service is already listed.');
  if (i.approved) { const problem = approvalProblem(i, today); if (problem) throw fieldError(problem.field, problem.text); }
  const id = i.id ?? randomUUID();
  const approvedAt = i.approved ? before?.approved_at ?? at : null; const approvedBy = i.approved ? before?.approved_by_name ?? o.user.name : null;
  await query(
    `insert into pc_processor (id, service, provider, name, purpose, countries, baa_reference, baa_signed_on, baa_ends_on, no_training, terms, approved_at, approved_by_name, created_at, updated_at, data, region, in_california, keeps_nothing) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14,$15,$16,$17,$18)
     on conflict (id) do update set service = excluded.service, provider = excluded.provider, name = excluded.name, purpose = excluded.purpose, countries = excluded.countries, baa_reference = excluded.baa_reference, baa_signed_on = excluded.baa_signed_on,
       baa_ends_on = excluded.baa_ends_on, no_training = excluded.no_training, terms = excluded.terms, approved_at = excluded.approved_at, approved_by_name = excluded.approved_by_name, updated_at = excluded.updated_at, data = excluded.data, region = excluded.region, in_california = excluded.in_california, keeps_nothing = excluded.keeps_nothing`,
    [id, i.service, i.provider, i.name, i.purpose, i.countries, i.baa_reference || null, i.baa_signed_on || null, i.baa_ends_on || null, i.no_training, i.terms || null, approvedAt, approvedBy, at, i.data, i.region || null, i.in_california, i.keeps_nothing]);
  await consoleAudit(o, { action: before ? 'processor.change' : 'processor.add', area: 'operations', target: id, summary: `${i.name}: ${before ? 'changed' : 'added'} in the service register${i.approved && !before?.approved_at ? ' and approved for member data' : !i.approved && before?.approved_at ? ', approval revoked' : ''}.`, before: before ?? null, after: { ...i, id } });
  return id;
}
export async function removeProcessor(o: Operator, id: string, reason: string): Promise<void> {
  const [row] = await query<{ name: string }>(`update pc_processor set removed_at = $2, updated_at = $2 where id = $1 and removed_at is null returning name`, [id, now()]);
  if (!row) throw notFound('Service');
  await consoleAudit(o, { action: 'processor.remove', area: 'operations', target: id, summary: `${row.name} was removed from the service register.`, reason });
}

const WHAT: Record<Service, string> = { hosting: 'The hosting service', backups: 'The backup service', texting: 'The texting service', email: 'The email service', fax: 'The fax service', clearinghouse: 'The clearinghouse', prescribing: 'The prescribing network', media: 'The video and audio service for visits', speech: 'The speech-to-text service', ai: 'The AI service', monitoring: 'The monitoring service', identity: 'The identity check service', seal: 'The seal service' };
/** Why this service may not receive this agency's data now, or null when it may. */
export async function processorProblem(agency: Pick<AgencyRow, 'settings'>, service: Service, provider: string): Promise<string | null> {
  if (isFictionalOnly(agency)) return null;
  const [p] = await query<Processor>(`select ${COLUMNS} from pc_processor where service = $1 and provider = $2 and removed_at is null`, [service, provider]);
  const what = WHAT[service];
  if (!p) return `${what} is not in the register of approved services.`;
  const problem = p.approved_at ? approvalProblem(p, dayIn(DEFAULT_ZONE)) : { text: '' };
  return problem ? `${what} (${p.name}) is not approved for members’ information.${problem.text ? ` ${problem.text}` : ''}` : null;
}

/** Records of a sensitive service or an abortion go to no company that keeps them outside California, or where nobody recorded that it does not (Civil Code 56.101(c), COMP-172). */
export async function taggedProblem(agency: Pick<AgencyRow, 'settings'>, service: Service, provider: string, tags: readonly string[]): Promise<string | null> {
  if (isFictionalOnly(agency) || !tags.some((t) => (CALIFORNIA_ONLY as string[]).includes(t))) return null;
  const [p] = await query<{ in_california: boolean }>(`select in_california from pc_processor where service = $1 and provider = $2 and removed_at is null`, [service, provider.trim().toLowerCase()]);
  return p?.in_california ? null : `${WHAT[service]} is not recorded as keeping its data in California, and this record may not leave the state.`;
}

// ---------- What stands in the agreement with an agency ----------
const QUARTER_DAYS = 92; type Named = { service: Service; provider: string; name: string };
/** The services in use for members' information that the agreement does not list, and listed ones that are no longer used. Null when no list is on record. */
export async function listDifference(agencyId: string): Promise<{ attached_on: string; compared_at: Date; compared_by_name: string; added: string[]; gone: string[] } | null> {
  const [l] = await query<{ services: Named[]; attached_on: string; compared_at: Date; compared_by_name: string }>(`select services, attached_on::text, compared_at, compared_by_name from pc_processor_list where agency_id = $1`, [agencyId]); if (!l) return null;
  const now_ = (await listProcessors()).filter((p) => p.approved_at); const same = (a: Named, b: Named) => a.service === b.service && a.provider === b.provider;
  return { attached_on: l.attached_on, compared_at: l.compared_at, compared_by_name: l.compared_by_name, added: now_.filter((p) => !l.services.some((x) => same(x, p))).map((p) => p.name), gone: l.services.filter((x) => !now_.some((p) => same(x, p))).map((x) => x.name) };
}
/** `attached`: the list as it is today was attached to the agreement on this day. Without it, somebody compared the two and nothing changed. */
export async function saveList(o: Operator, agencyId: string, attached: string | null): Promise<void> {
  const at = now(); const today = dayIn(DEFAULT_ZONE, at); if (attached && attached > today) throw fieldError('attached_on', 'The date cannot be in the future.');
  if (attached) await query(`insert into pc_processor_list (agency_id, services, attached_on, by_name, compared_at, compared_by_name) values ($1, $2, $3, $4, $5, $4) on conflict (agency_id) do update set services = excluded.services, attached_on = excluded.attached_on, by_name = excluded.by_name, compared_at = excluded.compared_at, compared_by_name = excluded.compared_by_name`,
    [agencyId, JSON.stringify((await listProcessors()).filter((p) => p.approved_at).map(({ service, provider, name }) => ({ service, provider, name }))), attached, o.user.name, at]);
  else { const d = await listDifference(agencyId); if (!d) throw fieldError('attached_on', 'Date is required.'); if (d.added.length || d.gone.length) throw conflict('The two lists differ. Send the agency the new list, and then record the date it was attached.'); await query(`update pc_processor_list set compared_at = $2, compared_by_name = $3 where agency_id = $1`, [agencyId, at, o.user.name]); }
  await consoleAudit(o, { action: 'processor.list', area: 'operations', agencyId, summary: attached ? `The list of outside services was attached to the agreement on ${attached}.` : 'The register was compared with the list in the agreement: no difference.', agencySummary: attached ? 'SupportSync recorded the list of outside services attached to the agreement.' : undefined });
}
/** Real agencies whose list differs, is missing, or was not compared in the last quarter: one alert each (health.ts). */
export async function listsToCompare(): Promise<Array<{ agency: string; title: string }>> {
  const out: Array<{ agency: string; title: string }> = []; const old = now().getTime() - QUARTER_DAYS * 86_400_000;
  for (const a of await query<{ id: string }>(`select id from agency where status <> 'closed' and settings->'platform'->>'kind' = 'production' and coalesce(settings->'platform'->>'company', 'false') <> 'true'`)) {
    const d = await listDifference(a.id); if (!d) out.push({ agency: a.id, title: 'No list of outside services is on record with the agreement' }); else if (d.added.length || d.gone.length) out.push({ agency: a.id, title: 'The outside services differ from the list in the agreement' }); else if (new Date(d.compared_at).getTime() < old) out.push({ agency: a.id, title: 'The list of outside services was not compared this quarter' });
  }
  return out;
}
/** The register as an agency reads it. */
export async function servicesFor(agencyId: string) {
  const list = await listDifference(agencyId);
  return { attached_on: list?.attached_on ?? null, compared_at: list?.compared_at ?? null, services: (await listProcessors()).map((p) => ({ id: p.id, service: SERVICES[p.service], name: p.name, purpose: p.purpose, data: p.data.map((d) => DATA[d]), region: p.region, countries: p.countries, in_california: p.in_california, agreement: p.baa_reference ? p.baa_signed_on : null, approved: Boolean(p.approved_at), added: p.created_at  })) };
}
defineAction({
  name: 'list_outside_services', title: 'List outside services', effect: 'read', permission: ['setup.agency'], description: 'Every outside service that may touch this agency’s data: what it does, which data, where it is, its agreement, and whether it is approved for member information.', input: z.object({}),
  run: (ctx) => servicesFor(ctx.agency.id),
});
