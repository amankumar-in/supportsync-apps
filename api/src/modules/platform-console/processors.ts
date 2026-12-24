// The register of outside services that may carry or work on members' information: who they are, what they do for us, where, and the
// agreement behind it. Operators keep it; every agency can read it. A service that is not approved here never receives a real member's
// data, whatever is switched on elsewhere. Made-up agencies need no agreement. Precedents: subprocessor lists of Zoom and Twilio.
import { dayIn, DEFAULT_ZONE } from '../../lib/agency-date.js';
import { randomUUID } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit, type Operator } from './access.js';
import { isFictionalOnly } from './tenant-info.js';

registerDdl(`create table if not exists pc_processor (
  id uuid primary key, service text not null, provider text not null, name text not null, purpose text not null, countries text[] not null default '{}', baa_reference text, baa_signed_on date, baa_ends_on date,
  no_training boolean not null default false, terms text, approved_at timestamptz, approved_by_name text, removed_at timestamptz, created_at timestamptz not null, updated_at timestamptz not null)`,
`create unique index if not exists pc_processor_one on pc_processor (service, provider) where removed_at is null`);

export const SERVICES = { media: 'Video and sound of visits', speech: 'Speech to text', ai: 'AI writing and questions', phone: 'Phone calls' } as const;
export type Service = keyof typeof SERVICES;
export interface Processor {
  id: string; service: Service; provider: string; name: string; purpose: string; countries: string[]; baa_reference: string | null; baa_signed_on: string | null; baa_ends_on: string | null;
  no_training: boolean; terms: string | null; approved_at: Date | null; approved_by_name: string | null; updated_at: Date;
}
const COLUMNS = `id, service, provider, name, purpose, countries, baa_reference, baa_signed_on::text as baa_signed_on, baa_ends_on::text as baa_ends_on, no_training, terms, approved_at, approved_by_name, updated_at`;
export const listProcessors = () => query<Processor>(`select ${COLUMNS} from pc_processor where removed_at is null order by service, name`);

export type ProcessorInput = Omit<Processor, 'id' | 'approved_at' | 'approved_by_name' | 'updated_at'> & { id?: string | null; approved: boolean };
/** What still stands between a service and "approved for member data". */
export function approvalProblem(p: Pick<Processor, 'countries' | 'baa_reference' | 'baa_signed_on' | 'baa_ends_on' | 'no_training'>, today: string): { field: string; text: string } | null {
  if (!p.baa_reference?.trim()) return { field: 'baa_reference', text: 'Agreement reference is required.' };
  if (!p.baa_signed_on || p.baa_signed_on > today) return { field: 'baa_signed_on', text: 'Signed date is required.' };
  if (p.baa_ends_on && p.baa_ends_on < today) return { field: 'baa_ends_on', text: 'The agreement has ended.' };
  if (!p.no_training) return { field: 'no_training', text: 'The contract must say that members’ information is never used to train or tune a model.' };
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
    `insert into pc_processor (id, service, provider, name, purpose, countries, baa_reference, baa_signed_on, baa_ends_on, no_training, terms, approved_at, approved_by_name, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14)
     on conflict (id) do update set service = excluded.service, provider = excluded.provider, name = excluded.name, purpose = excluded.purpose, countries = excluded.countries, baa_reference = excluded.baa_reference, baa_signed_on = excluded.baa_signed_on,
       baa_ends_on = excluded.baa_ends_on, no_training = excluded.no_training, terms = excluded.terms, approved_at = excluded.approved_at, approved_by_name = excluded.approved_by_name, updated_at = excluded.updated_at`,
    [id, i.service, i.provider, i.name, i.purpose, i.countries, i.baa_reference || null, i.baa_signed_on || null, i.baa_ends_on || null, i.no_training, i.terms || null, approvedAt, approvedBy, at]);
  await consoleAudit(o, { action: before ? 'processor.change' : 'processor.add', area: 'operations', target: id, summary: `${i.name}: ${before ? 'changed' : 'added'} in the service register${i.approved && !before?.approved_at ? ' and approved for member data' : !i.approved && before?.approved_at ? ', approval taken back' : ''}.`, before: before ?? null, after: { ...i, id } });
  return id;
}
export async function removeProcessor(o: Operator, id: string, reason: string): Promise<void> {
  const [row] = await query<{ name: string }>(`update pc_processor set removed_at = $2, updated_at = $2 where id = $1 and removed_at is null returning name`, [id, now()]);
  if (!row) throw notFound('Service');
  await consoleAudit(o, { action: 'processor.remove', area: 'operations', target: id, summary: `${row.name} was removed from the service register.`, reason });
}

/** Why this service may not receive this agency's data now, or null when it may. */
export async function processorProblem(agency: Pick<AgencyRow, 'settings'>, service: Service, provider: string): Promise<string | null> {
  if (isFictionalOnly(agency)) return null;
  const [p] = await query<Processor>(`select ${COLUMNS} from pc_processor where service = $1 and provider = $2 and removed_at is null`, [service, provider]);
  const what = { media: 'The service that carries the video and sound', speech: 'The speech-to-text service', ai: 'The AI service', phone: 'The phone service' }[service];
  if (!p) return `${what} is not in the register of approved services.`;
  const problem = p.approved_at ? approvalProblem(p, dayIn(DEFAULT_ZONE)) : { text: '' };
  return problem ? `${what} (${p.name}) is not approved for members’ information.${problem.text ? ` ${problem.text}` : ''}` : null;
}
