// What counts as stuck, for every queue and link, and the plain words for each cause. The database sorts the rows, so the figures are right however many there are, and
// no text of an error leaves it: some vendors put an address or a word of the message into their answer. Precedents: Sidekiq's retry and dead sets, and Stripe's list of failed events.
import { registerDdl } from '../../../platform/ddl.js';

registerDdl(
  // What an Operator set aside: the job stays as it is, it only leaves the list until something happens to it again.
  `create table if not exists pc_stuck_aside (kind text not null, job_id uuid not null, agency_id uuid not null references agency(id) on delete cascade, reason text not null, by_name text not null, at timestamptz not null, primary key (kind, job_id))`,
  `create index if not exists pc_stuck_aside_agency_idx on pc_stuck_aside (agency_id)`,
);

export const KINDS = { messages: 'Texts and emails', webhooks: 'Events for webhooks', reports: 'Scheduled reports', exports: 'Data exports', imports: 'Imports', migrations: 'Migrations', api_loads: 'Load jobs of the API', calendars: 'Calendar sync', plan_files: 'Files for health plans', claims: 'Claims' } as const;
export type Kind = keyof typeof KINDS;
/** One of them, for a sentence: "12 messages". */
export const ONE: Record<Kind, [string, string]> = { messages: ['message', 'messages'], webhooks: ['event', 'events'], reports: ['scheduled report', 'scheduled reports'], exports: ['data export', 'data exports'], imports: ['import', 'imports'], migrations: ['migration run', 'migration runs'], api_loads: ['load job', 'load jobs'], calendars: ['calendar', 'calendars'], plan_files: ['plan file', 'plan files'], claims: ['claim', 'claims'] };

/** `retry`: another try cannot send anything twice. Everything else says who can help instead. */
export interface Cause { title: string; why: string; help: string; retry?: true; /** Where an Operator can look or change something. */ to?: { path: string; label: string } }
const HEALTH = { path: '/console/health', label: 'Open System health' };
export const CAUSES: Record<string, Cause> = {
  late: { title: 'Nothing has picked it up', why: 'Its time has come, and no server has started it.', help: 'Check in System health that the servers run. It starts by itself as soon as one is free.', to: HEALTH },
  worker_gone: { title: 'The server stopped in the middle', why: 'The server that worked on it has not been heard from since.', help: 'Release it: another server goes on where it stopped.' },
  // Messages
  may_have_gone: { title: 'It may have gone out', why: 'The server stopped while it was handing the message over, so nobody knows whether it was sent.', help: 'It is not sent again from here. The agency asks the person first, then writes again from the conversation.' },
  undelivered: { title: 'Sent, but not delivered', why: 'The carrier or mail service took it and could not deliver it.', help: 'The agency checks the number or address, then writes again.' },
  refused: { title: 'The carrier or mail service refused it', why: 'It was handed over and not accepted, or not answered after several tries.', help: 'Look at the connection in System health. The agency writes again from the conversation when it works.', to: HEALTH },
  code_gone: { title: 'It carried a code or link that is used up', why: 'Sign-in codes and links are removed from the record, so nothing useful is left to send.', help: 'The person asks for a new one.' },
  too_late: { title: 'The appointment is over', why: 'The message was about a time that has passed.', help: 'Set it aside. Sending it now would confuse the person.' },
  no_address: { title: 'No phone number or email address', why: 'There was nowhere to send it.', help: 'The agency adds one, then writes again.' },
  file_missing: { title: 'An attached file is missing', why: 'The file was removed before the message left.', help: 'The agency attaches it again and sends.' },
  file_unread: { title: 'An attached file could not be read', why: 'The file storage did not answer at that moment.', help: 'Check in System health that files can be saved and opened, then try again.', retry: true, to: HEALTH },
  not_connected: { title: 'Texting or email is not connected', why: 'The service was not connected, or its agreement was not on record.', help: 'Set up the connection or record the agreement first, then try again.', retry: true },
  switched_off: { title: 'An off switch holds it', why: 'Texting, email or changes are switched off, so it waits.', help: 'It goes out by itself once the switch is turned back.', to: { path: '/console/controls', label: 'Open off switches' } },
  service_away: { title: 'The service does not answer', why: 'Each try failed so far. The next one comes by itself, later each time.', help: 'Check the connection in System health. Try again once it works.', retry: true, to: HEALTH },
  not_sent: { title: 'It stopped before it was sent', why: 'Something failed in SupportSync before the message was handed over.', help: 'Try again. If it stops again, look for the error in System health.', retry: true, to: HEALTH },
  // Webhooks
  hook_paused: { title: 'The webhook is paused', why: 'Its address took nothing for three days, or the agency paused it.', help: 'The agency repairs the address and turns the webhook on again.' },
  hook_address: { title: 'The address is wrong', why: 'Nothing is at the address, or it cannot be reached safely.', help: 'The agency corrects the address under Integrations. Then try again: the event keeps its ID, so nothing is counted twice.', retry: true },
  hook_refused: { title: 'The other system refused the event', why: 'It did not accept the signature or the content.', help: 'The people who run the other system check its secret and what it expects. Then try again: the event keeps its ID.', retry: true },
  hook_away: { title: 'The other system had a fault', why: 'It was too busy, did not answer in time, or reported an error of its own.', help: 'Try again once it works. The event keeps its ID, so nothing is counted twice.', retry: true },
  // Scheduled reports
  owner_gone: { title: 'Its owner no longer works there', why: 'A scheduled report runs with the access of the person who set it up.', help: 'Someone at the agency takes it over under Reports, Schedules.' },
  owner_role: { title: 'Its owner may no longer send reports', why: 'The role of the person who set it up has changed.', help: 'Someone at the agency with the right role takes it over under Reports, Schedules.' },
  report_failed: { title: 'The report could not be made', why: 'The last run failed, and nobody got a copy.', help: 'Try again. If it fails again, the agency opens the report and corrects it.', retry: true },
  report_partly: { title: 'Some people may have their copy', why: 'The last run stopped after it had begun to send.', help: 'It is not run again from here, because some would get it twice. The next run comes at its usual time.' },
  // Exports, imports, migrations, API
  export_failed: { title: 'The export stopped', why: 'It ended with an error, and its files were removed.', help: 'Try again: it starts from the beginning. The agency’s approval still stands.', retry: true },
  export_system: { title: 'The export for another system stopped', why: 'It was asked for by a connected system.', help: 'The other system asks for it again.' },
  import_failed: { title: 'The import stopped', why: 'It ended with an error. Rows that were saved stay, and can be undone.', help: 'The agency opens the import, corrects the file and starts a new one.' },
  migration_failed: { title: 'The migration run stopped', why: 'It ended with an error.', help: 'The migration lead opens the run and starts it again.' },
  load_failed: { title: 'The load job stopped', why: 'It ended with an error, and its content was removed.', help: 'The other system sends the records again.' },
  // Links
  sign_in_again: { title: 'They have to sign in again', why: 'The calendar service no longer accepts the sign-in.', help: 'Only the person can do it: Settings, Connected accounts.' },
  calendar_away: { title: 'The calendar service does not answer', why: 'Several tries in a row failed. Nothing was lost.', help: 'Try again once the service works.', retry: true },
  file_unsure: { title: 'The file may have arrived', why: 'The connection broke while the file was going out.', help: 'The agency asks the plan, then records the answer on the file’s page: Billing, Files.' },
  file_failed: { title: 'The file could not be sent', why: 'The plan’s server did not take it.', help: 'The agency checks the connection and sends it from the file’s page: Billing, Files.' },
  file_lost: { title: 'The plan did not get the file', why: 'The agency recorded that it never arrived.', help: 'The agency sends it again from the file’s page: Billing, Files.' },
  claim_rejected: { title: 'The claim was rejected', why: 'The payer or clearinghouse did not take it, and nobody has corrected it yet.', help: 'The agency corrects the claim and sends it: Billing, Claims.' },
};

/** Minutes after which something waits too long. The same as in System health (health.ts); stuck.db.test.ts holds the two together. */
export const LATE: Partial<Record<Kind, number>> = { messages: 15, webhooks: 15, reports: 30, exports: 60, imports: 60, api_loads: 60, migrations: 60 };
/** An export says every few seconds that it works. After this long without a word its server is gone (agency-export.ts puts it back in line after the same time). */
export const EXPORT_SILENT = 30;
export const TRIES = 3; const min = (n: number) => `$2::timestamptz - interval '${n} minutes'`; const late = (k: Kind) => min(LATE[k]!);
/** Codes and links that were removed from the record, or are of no use to anybody later. */
const SPENT = `(o.kind in ('password_reset', 'booking_code') or o.meta->>'secret' = 'true')`;

/** Each gives: id, agency_id, cause, since, tries, next_at, moved (when something last happened to it), live (it can still be stopped), dead (its server is gone).
 *  $1 the agency or null, $2 now, $3 how far back ended ones are shown. Nothing about a person, a text or an address is selected. */
export const ROWS: Record<Kind, string> = {
  messages: `select o.id, o.agency_id, case
      when o.status = 'queued' and o.error is null then 'late' when o.status = 'queued' and o.attempts = 0 then 'switched_off' when o.status = 'queued' then 'service_away'
      when o.error like 'It may or may not have been sent%' or o.error like 'Unknown, check before sending again%' then 'may_have_gone' when o.provider_id is not null then 'undelivered' when o.meta ? 'handed_over' then 'refused' when ${SPENT} then 'code_gone'
      when exists (select 1 from o_calendar_event e where e.id = coalesce(o.related_event_id, case when o.related_object = 'calendar_event' then o.related_id end) and e.start_at < $2) then 'too_late'
      when o.error like 'There’s no phone number%' then 'no_address' when o.error like 'A file in this message is missing%' then 'file_missing' when o.error like 'A file in this message couldn’t be read%' then 'file_unread' when o.status = 'blocked' then 'not_connected' else 'not_sent' end as cause,
      coalesce(o.scheduled_at, o.created_at) as since, o.attempts as tries, case when o.status = 'queued' then o.next_attempt_at end as next_at, coalesce(o.next_attempt_at - interval '5 minutes', o.created_at) as moved, o.status = 'queued' as live, false as dead
    from outbox_message o where ($1::uuid is null or o.agency_id = $1) and ((o.status = 'queued' and (coalesce(o.next_attempt_at, o.scheduled_at, o.created_at) < ${late('messages')} or (o.error is not null and coalesce(o.scheduled_at, o.created_at) < ${late('messages')})))
      or (o.status = 'failed' and o.created_at > $3) or (o.status = 'blocked' and o.created_at > $3 and o.error ~ '(is not connected yet|is not turned on for your agency|register of approved services|is not approved for members)'))`,
  webhooks: `select d.id, d.agency_id, case when d.state = 'waiting' and w.state <> 'on' then 'hook_paused' when d.state = 'waiting' and d.tries = 0 then 'late' when d.status between 300 and 399 or d.status in (404, 410) or d.problem ~ '(private network|was not found|certificate)' then 'hook_address' when d.status is null or d.status = 429 or d.status >= 500 then 'hook_away' else 'hook_refused' end as cause,
      d.created_at as since, d.tries, case when d.state = 'waiting' and w.state = 'on' then d.next_at end as next_at, coalesce(d.finished_at, d.created_at) as moved, d.state = 'waiting' as live, false as dead
    from api_delivery d join api_webhook w on w.id = d.webhook_id and w.deleted_at is null where ($1::uuid is null or d.agency_id = $1) and ((d.state = 'waiting' and (d.next_at < ${late('webhooks')} or d.tries >= ${TRIES})) or (d.state = 'failed' and d.created_at > $3))`,
  reports: `select s.id, s.agency_id, case when r.status = 'running' then 'report_partly' when s.last_status = 'failed' and exists (select 1 from report_run_copy c where c.run_id = r.id and c.status = 'sent') then 'report_partly' when s.last_status = 'failed' and r.message like 'The person who set up this schedule is no longer active%' then 'owner_gone' when s.last_status = 'failed' and r.message like 'The owner’s role can no longer%' then 'owner_role' when s.last_status = 'failed' then 'report_failed' else 'late' end as cause,
      coalesce(r.started_at, s.next_run_at) as since, null::int as tries, s.next_run_at as next_at, coalesce(r.started_at, s.next_run_at) as moved, true as live, false as dead
    from report_schedule s left join lateral (select id, status, message, started_at from report_run r where r.schedule_id = s.id order by r.started_at desc limit 1) r on true
    where ($1::uuid is null or s.agency_id = $1) and s.deleted_at is null and not s.paused and (s.last_status = 'failed' or s.next_run_at < ${late('reports')} or (r.status = 'running' and r.started_at < ${min(60)}))`,
  exports: `select e.id, e.agency_id, case when e.state = 'failed' and e.kind = 'agency' then 'export_failed' when e.state = 'failed' then 'export_system' when e.state = 'running' then 'worker_gone' else 'late' end as cause, e.requested_at as since, null::int as tries, null::timestamptz as next_at, coalesce(e.finished_at, e.started_at, e.requested_at) as moved, e.state in ('queued', 'running') as live, e.state = 'running' as dead
    from data_export e where ($1::uuid is null or e.agency_id = $1) and ((e.state = 'queued' and coalesce(e.started_at, e.decided_at, e.requested_at) < ${late('exports')}) or (e.state = 'running' and e.started_at < ${min(EXPORT_SILENT)}) or (e.state = 'failed' and e.finished_at > $3))`,
  imports: `select b.id, b.agency_id, case when b.status = 'failed' then 'import_failed' else 'worker_gone' end as cause, coalesce(b.started_at, b.created_at) as since, null::int as tries, null::timestamptz as next_at, coalesce(b.finished_at, b.lease_until, b.created_at) as moved, b.status in ('checking', 'running') as live, b.status <> 'failed' as dead
    from import_batch b where ($1::uuid is null or b.agency_id = $1) and ((b.status in ('running', 'undoing', 'checking') and b.lease_until < ${late('imports')}) or (b.status = 'failed' and coalesce(b.finished_at, b.created_at) > $3))`,
  migrations: `select r.id, r.agency_id, case when r.status = 'failed' then 'migration_failed' else 'worker_gone' end as cause, r.started_at as since, null::int as tries, null::timestamptz as next_at, coalesce(r.finished_at, r.lease_until, r.started_at) as moved, false as live, r.status <> 'failed' as dead
    from mig_run r where ($1::uuid is null or r.agency_id = $1) and ((r.status in ('running', 'undoing') and coalesce(r.lease_until, r.started_at) < ${late('migrations')}) or (r.status = 'failed' and coalesce(r.finished_at, r.started_at) > $3))`,
  api_loads: `select j.id, j.agency_id, case when j.state = 'failed' then 'load_failed' when j.state = 'running' then 'worker_gone' else 'late' end as cause, j.created_at as since, null::int as tries, null::timestamptz as next_at, coalesce(j.finished_at, j.lease_until, j.created_at) as moved, j.state in ('queued', 'running') as live, j.state = 'running' as dead
    from api_job j where ($1::uuid is null or j.agency_id = $1) and ((j.state = 'queued' and j.created_at < ${late('api_loads')}) or (j.state = 'running' and j.created_at < ${late('api_loads')} and j.lease_until < $2) or (j.state = 'failed' and j.created_at > $3))`,
  calendars: `select c.id, c.agency_id, case when c.needs_sign_in then 'sign_in_again' else 'calendar_away' end as cause, coalesce(c.last_synced_at, c.created_at) as since, c.failures as tries, case when not c.needs_sign_in then c.retry_at end as next_at, c.updated_at as moved, false as live, false as dead
    from calendar_connection c join membership m on m.agency_id = c.agency_id and m.user_id = c.user_id and m.status = 'active' where ($1::uuid is null or c.agency_id = $1) and c.status = 'active' and (c.needs_sign_in or c.failures >= ${TRIES})`,
  plan_files: `select x.id, x.agency_id, case x.state when 'failed' then 'file_failed' when 'lost' then 'file_lost' when 'waiting' then 'late' else 'file_unsure' end as cause, x.recorded_at as since, x.tries, case when x.state = 'waiting' then x.next_try_at end as next_at, coalesce(x.next_try_at, x.recorded_at) as moved, false as live, false as dead
    from exchange_send x where ($1::uuid is null or x.agency_id = $1) and (x.state in ('failed', 'unsure', 'lost') or (x.state in ('waiting', 'sending') and x.next_try_at < ${min(60)}))`,
  claims: `select s.id, s.agency_id, 'claim_rejected' as cause, coalesce(s.sent_at, s.created_at) as since, null::int as tries, null::timestamptz as next_at, s.updated_at as moved, false as live, false as dead
    from o_claim_submission s join o_claim c on c.id = s.claim_id and c.deleted_at is null and c.status = 'rejected' where ($1::uuid is null or s.agency_id = $1) and s.deleted_at is null and s.status = 'rejected'
      and not exists (select 1 from o_claim_submission n where n.claim_id = s.claim_id and n.deleted_at is null and n.created_at > s.created_at)`,
};
/** The rows of a kind that are not set aside, at agencies that are still there. Not every kind needs all three values, and the database wants to know the type of each. */
export const rowsOf = (kind: Kind): string => `select j.* from (${ROWS[kind]}) j join agency a on a.id = j.agency_id and a.status <> 'closed' where $2::timestamptz is not null and $3::timestamptz is not null and not exists (select 1 from pc_stuck_aside p where p.kind = '${kind}' and p.job_id = j.id and p.at >= j.moved)`;
