// What went through each connection to the outside: one line of SQL per connection gives every exchange with its time, whether it worked and why not. The Operator's
// System health counts from it over all agencies, and an agency's own page (Admin, Integrations) from the same lines. No name, address or message is in it: `why` is cleaned.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';

/** `at` when, `ok` whether it worked (null: still waiting), `sim` true when nothing really left, `what` in a few words, `why` it failed, `ref` the record it went through. */
const line = (at: string, ok: string, sim: string, what: string, why: string, ref: string, from: string) => `select x.agency_id, ${at} as at, ${ok} as ok, ${sim} as sim, ${what} as what, ${why} as why, ${ref} as ref from ${from}`;
/** $1 one agency or null for all, $2 the first moment that counts, $3 now. */
const mine = '($1::uuid is null or x.agency_id = $1) and $3::timestamptz is not null and';
const outbox = (channel: string) => line('coalesce(x.sent_at, x.created_at)', `case x.status when 'failed' then false when 'queued' then null else true end`, `coalesce(x.provider_id, '') like 'SIM-%'`, `case when x.member_id is null then 'To staff or an outside person' else 'To a member' end`, 'x.error', 'null::text',
  `outbox_message x where ${mine} x.channel = '${channel}' and x.created_at > $2 and (x.status in ('sent', 'delivered', 'failed') or (x.status = 'queued' and coalesce(x.next_attempt_at, x.send_after, x.scheduled_at, x.created_at) <= $3))`);
export interface LinkDef { key: string; name: string; sql: string; /** Few exchanges a day: one that failed with none that worked since is already trouble. */ rare?: true }
export const LINKS: LinkDef[] = [
  { key: 'email', name: 'Email', sql: outbox('email') },
  { key: 'sms', name: 'Texting', sql: outbox('sms') },
  // An answer by hand is no exchange. A payer that does not know the member did answer.
  { key: 'eligibility', name: 'Eligibility', sql: line('coalesce(x.run_at, x.created_at)', `case when x.status in ('error', 'payer_unavailable') then false when x.status = 'pending' then null else true end`, `x.method = 'simulator'`, `coalesce(p.name, 'Payer')`, 'x.reject_reason', 'x.payer_id::text',
    `o_eligibility_check x left join o_payer p on p.id = x.payer_id where ${mine} x.deleted_at is null and x.created_at > $2 and coalesce(x.method, '') not like 'manual%'`) },
  { key: 'claims', name: 'Claims', sql: line('coalesce(x.sent_at, x.created_at)', `case when x.status = 'rejected' then false else true end`, 'false', `coalesce(p.name, 'Payer')`, `'The file was not accepted.'`, 'x.payer_id::text',
    `o_claim_submission x left join o_payer p on p.id = x.payer_id where ${mine} x.deleted_at is null and x.created_at > $2 and x.status in ('transmitted', 'received', 'accepted', 'rejected') and coalesce(x.transport, '') not in ('manual', 'download')`) },
  { key: 'plan_files', name: 'Plan files', rare: true, sql: line(`case when x.status in ('approved', 'generated', 'rejected') then x.updated_at else coalesce(x.delivered_at, x.updated_at) end`, `case when x.status = 'rejected' then false when x.status in ('approved', 'generated') then null else true end`, 'false', `coalesce(p.name, 'Health plan')`, `'The plan rejected the file.'`, 'x.payer_id::text',
    `o_exchange_file x left join o_payer p on p.id = x.payer_id where ${mine} x.direction = 'outbound' and x.deleted_at is null and x.created_at > $2 and x.status in ('approved', 'generated', 'rejected', 'sent', 'acknowledged', 'accepted')`) },
  { key: 'partners', name: 'Trading partner connections', rare: true, sql: line('x.at', 'x.ok', 'false', `case x.direction when 'in' then 'Received ' else 'Sent ' end || upper(x.transaction)`, 'x.message', 'x.connection_id::text', `edi_transfer x where ${mine} x.at > $2 and x.route not in ('manual', 'import')`) },
  { key: 'calendars', name: 'Outside calendars', sql: `${line('x.last_synced_at', 'true', 'false', `'Synced'`, 'null::text', 'x.provider', `calendar_connection x where ${mine} x.last_synced_at > $2`)} union all ${line('x.updated_at', 'false', 'false', `'Sync'`, `case when x.needs_sign_in then 'The person has to sign in again.' else x.last_error end`, 'x.provider', `calendar_connection x where ${mine} (x.failures > 0 or x.needs_sign_in) and x.updated_at > $2`)}` },
  { key: 'immunizations', name: 'Immunization registry', rare: true, sql: `${line('x.sent_at', 'x.problem is null and x.code is not null', 'false', `'Vaccine report'`, `coalesce(x.problem, 'No answer')`, 'null::text', `immunization_message x where ${mine} x.sent_at > $2`)} union all ${line('x.changed_at', 'null::boolean', 'false', `'Vaccine report'`, 'null::text', 'null::text', `immunization_report x where ${mine} x.state = 'ready' and x.changed_at > $2`)}` },
  { key: 'health_apps', name: 'Health record apps', sql: line('x.at', 'x.status < 400', 'false', `coalesce(a.name, 'App')`, `'Answered with status ' || x.status`, 'x.app_id::text', `fhir_request x left join fhir_app a on a.id = x.app_id where ${mine} x.at > $2 and x.status <> 404`) },
  // What hospitals, laboratories and exchanges send as it happens (PLAT-232): each delivery of HL7 version 2 messages, kept or refused.
  { key: 'hl7', name: 'HL7 message feeds', rare: true, sql: line('x.at', 'x.status < 400', 'false', `'Messages from ' || coalesce(a.name, 'a partner system')`, `'The messages were not saved (' || x.status || ')'`, 'x.app_id::text', `fhir_request x left join fhir_app a on a.id = x.app_id where ${mine} x.at > $2 and x.resource = 'HL7'`) },
  { key: 'rule_calls', name: 'Calls of automation rules', sql: line('x.started_at', `s.step->>'status' = 'done'`, 'false', `'Automation rule'`, `s.step->>'detail'`, 'x.rule_id::text', `auto_run x cross join lateral jsonb_array_elements(x.steps) s(step) where ${mine} x.started_at > $2 and not x.dry_run and s.step->>'type' = 'webhook' and s.step->>'status' in ('done', 'failed')`) },
  { key: 'webhooks', name: 'Webhooks', sql: line('x.at', 'x.problem is null', 'false', `w.name`, 'x.problem', 'w.id::text', `api_attempt x join api_delivery d on d.id = x.delivery_id join api_webhook w on w.id = d.webhook_id where ${mine} x.at > $2`) },
  // A refused call is a matter of the other system. Only a fault on our side counts as one that did not work.
  { key: 'api', name: 'API', sql: line('x.at', 'x.status < 500', 'false', 'k.name', `'Answered with status ' || x.status`, 'k.id::text', `api_call x join api_key k on k.id = x.key_id where ${mine} x.at > $2 and k.kind = 'key'`) },
  { key: 'phone_line', name: 'Agency phone line', rare: true, sql: line('x.created_at', `case x.status when 'failed' then false when 'ringing' then null else true end`, `x.status = 'simulated'`, `'Call'`, `'The call did not connect.'`, 'null::text', `visit_call x where ${mine} x.created_at > $2`) },
  { key: 'speech', name: 'Speech-to-text', rare: true, sql: line('coalesce(x.transcribed_at, x.created_at)', `case x.transcript_status when 'done' then true when 'failed' then false else null end`, `x.transcript_source = 'simulator'`, `'Transcript'`, 'x.transcript_error', 'null::text', `visit_recording x where ${mine} x.created_at > $2 and x.transcript_status is not null`) },
  { key: 'assistant', name: 'Assistant', sql: line('coalesce(x.ended_at, x.started_at)', `x.status <> 'failed'`, 'false', `'Answer in the chat'`, `'The AI service did not answer.'`, 'null::text', `assistant_run x where ${mine} x.started_at > $2 and x.status in ('done', 'failed')`) },
];

const DAY = 24 * 60 * 60_000; const ago = (days: number) => new Date(now().getTime() - days * DAY);
/** How far back an exchange still counts, in days. */
export const LOOK_BACK = 90;
/** This many failures in a day are trouble on any connection, unless more went well: a few wrong numbers among many texts are not. */
export const TOO_MANY = 5;
export interface LinkRow { key: string; name: string; agency_id: string; good: Date | null; simulated: Date | null; last_failed: Date | null; failed: number; worked: number; waiting: number }
const COUNTS = `max(at) filter (where ok and not sim) as good, max(at) filter (where ok and sim) as simulated, max(at) filter (where not ok) as last_failed, count(*) filter (where not ok and at > $4)::int as failed, count(*) filter (where ok and at > $4)::int as worked, count(*) filter (where ok is null)::int as waiting`;
const values = (agencyId: string | null) => [agencyId, ago(LOOK_BACK), now(), ago(1)];
export async function links(agencyId: string | null = null): Promise<LinkRow[]> {
  const all = await Promise.all(LINKS.map(async (l) => (await query<Omit<LinkRow, 'key' | 'name'>>(`select agency_id, ${COUNTS} from (${l.sql}) e group by 1`, values(agencyId))).map((r) => ({ key: l.key, name: l.name, ...r }))));
  return all.flat();
}
/** The same for each thing one connection goes through: a payer, a provider, an app. */
export async function linksByRef(agencyId: string, key: string): Promise<Map<string, Omit<LinkRow, 'key' | 'name' | 'agency_id'>>> {
  const l = LINKS.find((x) => x.key === key)!; return new Map((await query<{ ref: string } & LinkRow>(`select ref, ${COUNTS} from (${l.sql}) e where ref is not null group by 1`, values(agencyId))).map((r) => [r.ref, r]));
}
/** Failing now: too often in the last day, or the last try on a connection that is seldom used. */
export const failing = (r: Pick<LinkRow, 'good' | 'last_failed' | 'failed' | 'worked'>, rare = false): boolean => (r.failed >= TOO_MANY && r.failed >= r.worked) || Boolean(rare && r.last_failed && (!r.good || r.last_failed > r.good));
export const isRare = (key: string) => Boolean(LINKS.find((l) => l.key === key)?.rare);

/** A message of an outside service without what could point to a person: addresses, phone numbers, IDs and dates. */
export const clean = (s: string | null): string | null => s?.replace(/[^\s@<>"']+@[^\s@<>"']+/g, '(address)').replace(/\+?\d[\d\s().-]{5,}\d/g, '(number)').replace(/\b\d{6,}\b/g, '(number)').trim().slice(0, 300) || null;
export interface Exchange { at: Date; ok: boolean | null; simulated: boolean; what: string; why: string | null }
export async function recent(agencyId: string, key: string, ref: string | null, onlyFailed = false): Promise<Exchange[]> {
  const l = LINKS.find((x) => x.key === key); if (!l) return [];
  const rows = await query<{ at: Date; ok: boolean | null; sim: boolean; what: string; why: string | null }>(`select at, ok, sim, what, why from (${l.sql}) e where ($4::text is null or ref = $4) and (not $5::boolean or ok is false) order by at desc limit 25`, [agencyId, ago(LOOK_BACK), now(), ref, onlyFailed]);
  return rows.map((r) => ({ at: r.at, ok: r.ok, simulated: r.sim, what: r.what, why: r.ok === false ? clean(r.why) : null }));
}
