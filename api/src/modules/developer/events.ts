// Events: one shared way for every module to say that something happened. Other modules listen with `onPublished`, the agency's own systems through a webhook or by asking
// for the newest events. An event holds its name, the record type, the record's ID and the time, and nothing about anybody. Precedent: Salesforce platform events and
// change data capture; Stripe's event list beside its webhooks.
//
// To publish from a module, one line after the save:   await publish(agencyId, 'authorization.lapsed', { object: 'authorization', id });
// A new event is one line in EVENTS. Records that are added, changed, deleted or restored publish by themselves.
import { query } from '../../db/client.js';
import { closedTags, inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { logFailure } from '../../lib/errors.js';
import { rehearsing } from '../../db/client.js';
import { tableOf } from '../../platform/ddl.js';
import { onRecordEvent } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { isAboutMember } from '../messaging/wording.js';

export interface EventDef { event: string; group: string; label: string; /** The record types whose ID it can carry. */ objects: string[]; when: string }
/** Events with a name of their own, beside those of each record type. */
export const EVENTS: EventDef[] = [
  { event: 'eligibility.recorded', group: 'Eligibility and authorizations', label: 'Eligibility recorded', objects: ['eligibility_check'], when: 'An eligibility check has an answer, from the payer or by hand.' },
  { event: 'coverage.change_found', group: 'Eligibility and authorizations', label: 'Coverage change found', objects: ['coverage_change'], when: 'An answer or a plan file differs from the coverage on file.' },
  { event: 'authorization.recorded', group: 'Eligibility and authorizations', label: 'Authorization recorded', objects: ['authorization'], when: 'An authorization is confirmed on the case.' },
  { event: 'authorization.alert_sent', group: 'Eligibility and authorizations', label: 'Authorization alert sent', objects: ['authorization'], when: 'Staff were told that units or days are running out.' },
  { event: 'authorization.lapsed', group: 'Eligibility and authorizations', label: 'Authorization lapsed', objects: ['authorization'], when: 'The last day passed and no renewal is on file.' },
  { event: 'hold.opened', group: 'Eligibility and authorizations', label: 'Hold opened', objects: ['service_line', 'claim', 'coverage_change', 'authorization', 'episode', 'member'], when: 'Billing for a record stopped until a question is answered.' },
  { event: 'hold.cleared', group: 'Eligibility and authorizations', label: 'Hold cleared', objects: ['service_line', 'claim', 'coverage_change', 'authorization', 'episode', 'member'], when: 'The question is answered and billing goes on.' },
];
export const CHANGES = { created: 'added', updated: 'changed', deleted: 'deleted', restored: 'restored' } as const;
const NAMED = new Map(EVENTS.map((e) => [e.event, e]));
/** The record types behind a subscription such as “member.updated”, “member.*” or a named event. */
export const objectsOf = (event: string): string[] => NAMED.get(event)?.objects ?? [event.slice(0, event.lastIndexOf('.'))];
export const eventAboutMember = (event: string): boolean => objectsOf(event).some(isAboutMember);
export function eventKnown(event: string): boolean { if (NAMED.has(event)) return true; const [object, what, more] = event.split('.'); return more === undefined && Boolean(getObject(object ?? '')) && (what === '*' || (what ?? '') in CHANGES); }

export interface Published { id: string; agency_id: string; event: string; object: string; record_id: string; at: Date }
type Listener = (e: Published) => Promise<void> | void; const listeners: Listener[] = [];
/** Another module of the product hears of events here. It runs after the save, must be safe to run twice and must not fail the work. */
export const onPublished = (listener: Listener): void => { listeners.push(listener); };

/** Whether a record may be spoken of outside: it is there, carries no sensitive tag and is not marked as restricted. Deleted ones count, so that the other system can remove them. */
async function mayTell(agencyId: string, object: string, id: string): Promise<boolean> {
  const def = getObject(object); if (!def || (def.ownAccessRule && !def.everyoneViews)) return false; const tags = def.fields.some((f) => f.key === 'sensitive_tags');
  return closedTags(async () => (await query(`select 1 from ${tableOf(def)} t where t.agency_id = $1 and t.id = $2${tags ? ' and t.sensitive_tags is null' : ''}${def.restrictedField ? ` and t."${def.restrictedField}" is not true` : ''}`, [agencyId, id])).length > 0);
}
/** Whether anybody at this agency would hear of it. Nothing is kept for an agency without a key or a webhook. */
const heard = new Map<string, { at: number; yes: boolean }>(); export const forgetListeners = (agencyId: string): void => { heard.delete(agencyId); };
async function anybody(agencyId: string): Promise<boolean> {
  const known = heard.get(agencyId); if (known && now().getTime() - known.at < 30_000 && now().getTime() >= known.at) return known.yes;
  const yes = (await query(`select 1 where exists (select 1 from api_webhook where agency_id = $1 and deleted_at is null) or exists (select 1 from api_key where agency_id = $1 and state = 'active' and kind = 'key')`, [agencyId])).length > 0; heard.set(agencyId, { at: now().getTime(), yes }); return yes;
}

/** Says that something happened to a record. Called after the save; a failure here is noted and never stops the work that caused it. */
export async function publish(agencyId: string, event: string, about: { object: string; id: string }): Promise<void> {
  if (rehearsing()) return;
  try {
    if (!eventKnown(event)) throw new Error(`The event “${event}” is not in the list`);
    await inAgency(agencyId, async () => {
      if (!(await mayTell(agencyId, about.object, about.id))) return; const at = now(); let e: Published = { id: '', agency_id: agencyId, event, object: about.object, record_id: about.id, at };
      if (await anybody(agencyId)) {
        const [row] = await query<{ id: string }>(`insert into api_event (agency_id, event, object, record_id, at) values ($1,$2,$3,$4,$5) returning id`, [agencyId, event, about.object, about.id, at]); e = { ...e, id: row!.id };
        await query(`insert into api_delivery (agency_id, webhook_id, event_id, event, object, record_id, event_at, next_at, created_at) select $1, w.id, $2, $3::text, $4::text, $5, $6, $6, $6 from api_webhook w where w.agency_id = $1 and w.deleted_at is null and w.events && array[$3::text, $4::text || '.*']`, [agencyId, e.id, event, about.object, about.id, at]);
      }
      for (const l of listeners) await l(e);
    });
  } catch (error) { logFailure(`The event ${event} was not published`)(error); }
}

onRecordEvent(async ({ type, ctx, object, record }) => publish(ctx.agency.id, `${object}.${type}`, { object, id: record.id }));
