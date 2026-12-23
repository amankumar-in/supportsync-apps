// What a device sends after it was without a connection. Each item has its own number, made on the device, and is received exactly once: the work and its line in the list are one transaction, so a second
// send of the same number finds the line and changes nothing. An item runs the same function as the screen would, with the person's rights of now. What cannot be saved is never dropped:
// a record that changed meanwhile keeps the item for its author beside the newer version, and one the person may no longer change waits for a supervisor. Precedent: Notion offline, Salesforce Field Service.
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, forbidden, HttpError, ifMissing, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { closeTask, createTask, supervisorOf } from '../clinical/common.js';
import { openJson, sealJson } from '../visits/capture.js';
import { deviceInput, myDevice } from './devices.js';

registerDdl(`create table if not exists offline_item (
    id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, user_id text not null, device_id uuid, kind text not null, state text not null, reason text, payload bytea,
    object text, record_id uuid, member_id uuid, version timestamptz, made_at timestamptz not null, received_at timestamptz not null, reviewer_id text, decided_by text, decided_at timestamptz, decision text)`,
  `create index if not exists offline_item_open on offline_item (agency_id, user_id) where state in ('conflict', 'held', 'refused')`);

/** saved: it stands in its record. conflict: the record changed meanwhile, the author chooses. refused: a rule stopped it, the author corrects it. held: the person may no longer do this, a supervisor decides. dropped: somebody decided not to keep it. */
export type ItemState = 'saved' | 'conflict' | 'refused' | 'held' | 'dropped';
export interface OfflineKind<S extends z.ZodType = z.ZodType> {
  key: string; /** What it is called for people, with a small letter: outreach attempt. */ label: string; input: S;
  member: (ctx: Ctx, data: z.output<S>) => Promise<string | null>;
  /** Saves it, or throws like the screen's own request would. `over`: the author read the newer version and wants these words all the same. `author`: who wrote it, also when a supervisor saves it. */
  run: (ctx: Ctx, data: z.output<S>, at: { madeAt: Date; over: boolean; author: string }) => Promise<{ object: string; id: string; /** The record's version after it, for the next words to the same draft. */ version?: string }>;
}
const kinds = new Map<string, OfflineKind>();
/** Who decides when the author has no supervisor: the first other administrator. */
const administrator = async (agencyId: string, not: string) => (await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and 'setup.users' = any(r.permissions) order by m.created_at limit 1`, [agencyId, not]))[0]?.user_id ?? null;
/** The record an earlier item of the same person made, for more words to a draft that began without a connection. */
export const madeBy = async (ctx: Ctx, itemId: string): Promise<{ record_id: string | null; version: Date | null; state: ItemState } | null> => (await query<{ record_id: string | null; version: Date | null; state: ItemState }>(`select record_id, version, state from offline_item where agency_id = $1 and id = $2 and user_id = $3`, [ctx.agency.id, itemId, ctx.user.id]))[0] ?? null;
/** A module names here what may be made without a connection. */
export function registerOfflineKind<S extends z.ZodType>(kind: OfflineKind<S>): void { if (kinds.has(kind.key)) throw new Error(`Offline kind “${kind.key}” is defined twice`); kinds.set(kind.key, kind as unknown as OfflineKind); }
export const offlineKinds = () => [...kinds.values()];

interface Row { id: string; user_id: string; kind: string; state: ItemState; reason: string | null; payload: Buffer | null; object: string | null; record_id: string | null; member_id: string | null; made_at: Date; received_at: Date; reviewer_id: string | null }
interface Answer { id: string; state: ItemState; reason: string | null; object: string | null; record_id: string | null }
const answerOf = (r: Row): Answer => ({ id: r.id, state: r.state, reason: r.reason, object: r.object, record_id: r.record_id });
const stateOf = (e: HttpError): ItemState => (e.statusCode === 409 ? 'conflict' : e.statusCode === 403 || e.statusCode === 404 ? 'held' : 'refused');

export async function receive(ctx: Ctx, deviceId: string | null, item: { id: string; kind: string; made_at: string; data: unknown }): Promise<Answer> {
  const seen = async () => { const [r] = await query<Row>(`select * from offline_item where id = $1 and agency_id = $2`, [item.id, ctx.agency.id]); if (r && r.user_id !== ctx.user.id) throw forbidden(); return r ? answerOf(r) : null; };
  const before = await seen(); if (before) return before;
  const at = now(); const madeAt = new Date(Math.min(Date.parse(item.made_at), at.getTime())); const kind = kinds.get(item.kind); let member: string | null = null; let problem: HttpError;
  const line = (state: ItemState, more: { reason?: string | null; payload?: Buffer; object?: string; record?: string; reviewer?: string | null; version?: string } = {}) => query<Row>(
    `insert into offline_item (id, agency_id, user_id, device_id, kind, state, reason, payload, object, record_id, member_id, made_at, received_at, reviewer_id, version) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) on conflict (id) do nothing returning *`,
    [item.id, ctx.agency.id, ctx.user.id, deviceId, item.kind, state, more.reason ?? null, more.payload ?? null, more.object ?? null, more.record ?? null, member, madeAt, at, more.reviewer ?? null, more.version ?? null]);
  try {
    if (!kind) throw new HttpError(400, 'invalid_input', 'This version of SupportSync does not know this kind of entry.');
    const data = kind.input.parse(item.data); member = await kind.member(ctx, data);
    // Not theirs to open any more: that is for a supervisor, whatever sentence the save itself would give.
    if (member) await getRecord(ctx, 'member', member, { audit: false });
    return await atOnce(async () => {
      // The same number twice at the same moment waits here, and then finds the line.
      await query(`select pg_advisory_xact_lock(hashtext($1))`, [`offline:${item.id}`]); const twice = await seen(); if (twice) return twice;
      const saved = await kind.run(ctx, data, { madeAt, over: false, author: ctx.user.id }); const [r] = await line('saved', { object: saved.object, record: saved.id, version: saved.version });
      await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: saved.object, recordId: saved.id, recordLabel: null, summary: `Received from a device that was offline: ${kind.label}, written ${madeAt.toISOString()}`, ip: ctx.ip });
      return answerOf(r!);
    });
  } catch (error) {
    // Only an answer of ours is a decision. A fault of the server or the database leaves the item on the device, to be sent again.
    if (error instanceof z.ZodError) problem = new HttpError(400, 'invalid_input', error.issues[0]?.message ?? 'Something in this entry is not right.'); else if (error instanceof HttpError && error.statusCode < 500) problem = error; else throw error;
  }
  const state = stateOf(problem); const reviewer = state === 'held' ? ((await supervisorOf(ctx, ctx.user.id)) ?? (await administrator(ctx.agency.id, ctx.user.id))) : null;
  const [r] = await line(state, { reason: state === 'held' ? 'You can no longer change this record. A supervisor decides about what you wrote.' : problem.message, payload: await sealJson(ctx.agency.id, item.data ?? null), reviewer }); if (!r) return (await seen())!;
  await createTask(ctx, { subject: state === 'held' ? 'Decide about an entry that was written offline' : `Check an ${kind?.label ?? 'entry'} that was written offline`, assignee_id: reviewer ?? ctx.user.id, source: 'Offline', source_key: `offline:${item.id}:decide` });
  return answerOf(r);
}

defineAction({
  name: 'send_offline_items', title: 'Send work done offline', effect: 'change', permission: [], description: 'Receives what a device kept while it had no connection. Each item is saved exactly once with the rights the person has now.',
  input: z.object({ ...deviceInput, items: z.array(z.object({ id: z.uuid(), kind: z.string().max(40), made_at: z.iso.datetime({ offset: true }), data: z.unknown() })).min(1).max(50).describe('The items in the order they were made.') }),
  run: async (ctx, i) => { const d = await myDevice(ctx, i.device_id, i.device_token); const items: Answer[] = []; for (const item of i.items) items.push(await receive(ctx, d.id, { ...item, data: item.data })); return { items }; },
});

const OPEN = `state in ('conflict', 'held', 'refused')`;
/** What this person may decide about: their own items, and what waits for them as a supervisor. The words of an item are read by its author; a supervisor needs the right to open the member too. */
async function openItem(ctx: Ctx, id: string): Promise<Row> {
  const [r] = await query<Row>(`select * from offline_item where agency_id = $1 and id = $2 and ${OPEN}`, [ctx.agency.id, id]); if (!r) throw notFound('Entry');
  const mine = r.user_id === ctx.user.id && r.state !== 'held'; if (!mine && !(r.state === 'held' && r.reviewer_id === ctx.user.id)) throw notFound('Entry');
  if (!mine && r.member_id) await getRecord(ctx, 'member', r.member_id); return r;
}

defineAction({
  name: 'list_offline_items', title: 'List offline work to check', effect: 'read', permission: [], description: 'Entries written without a connection that could not be saved by themselves: the person’s own, and those waiting for them as a supervisor.', input: z.object({}),
  run: async (ctx) => {
    const rows = await query<Row & { author: string }>(`select i.*, u.name as author from offline_item i join "user" u on u.id = i.user_id where i.agency_id = $1 and ${OPEN} and (i.user_id = $2 or i.reviewer_id = $2) order by i.received_at desc limit 200`, [ctx.agency.id, ctx.user.id]);
    return { items: rows.map((r) => ({ id: r.id, kind: r.kind, label: kinds.get(r.kind)?.label ?? 'entry', state: r.state, reason: r.reason, author: r.author, mine: r.user_id === ctx.user.id, made_at: r.made_at, received_at: r.received_at, can_decide: r.state === 'held' ? r.reviewer_id === ctx.user.id : r.user_id === ctx.user.id })) };
  },
});

defineAction({
  name: 'get_offline_item', title: 'Open an offline entry', effect: 'read', permission: [], description: 'What was written without a connection, and the member it is about.', input: z.object({ id: z.uuid().describe('The entry.') }),
  run: async (ctx, i) => { const r = await openItem(ctx, i.id); const m = r.member_id ? await getRecord(ctx, 'member', r.member_id).catch(ifMissing(null)) : null; return { id: r.id, kind: r.kind, label: kinds.get(r.kind)?.label ?? 'entry', state: r.state, reason: r.reason, data: r.payload ? await openJson(ctx.agency.id, r.payload) : null, member: m ? { id: m.id, name: m._name } : null, made_at: r.made_at }; },
});

defineAction({
  name: 'decide_offline_item', title: 'Decide about an offline entry', effect: 'change', permission: [], description: 'Saves an entry that was written without a connection, or leaves it out with a reason. An author saves it over the newer version only after reading that one.',
  input: z.object({ id: z.uuid().describe('The entry.'), decision: z.enum(['save', 'leave_out']).describe('save: put it in the record. leave_out: do not keep it.'), data: z.unknown().optional().describe('The corrected entry, when something in it was wrong.'), reason: z.string().trim().max(500).optional().describe('Why it is left out.') }),
  run: async (ctx, i) => {
    const r = await openItem(ctx, i.id); const kind = kinds.get(r.kind); if (i.decision === 'leave_out' && !i.reason) throw new HttpError(400, 'invalid_input', 'Reason is required.');
    const done = await atOnce(async () => {
      const [still] = await query<Row>(`select * from offline_item where id = $1 and ${OPEN} for update`, [r.id]); if (!still) throw conflict('Somebody already decided about this entry.');
      const saved = i.decision === 'save' ? await kind!.run(ctx, kind!.input.parse(i.data ?? (await openJson(ctx.agency.id, r.payload!))), { madeAt: new Date(r.made_at), over: true, author: r.user_id }) : null;
      // The words are in the record now, or were left out on purpose: the list keeps only who decided what.
      await query(`update offline_item set state = $2, payload = null, object = $3, record_id = $4, decided_by = $5, decided_at = $6, decision = $7 where id = $1`, [r.id, saved ? 'saved' : 'dropped', saved?.object ?? null, saved?.id ?? null, ctx.user.id, now(), i.reason ?? null]); return saved;
    });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: done?.object ?? 'offline_item', recordId: done?.id ?? r.id, recordLabel: null, summary: done ? `Saved an entry that was written offline: ${kind!.label}` : `Left out an entry that was written offline: ${i.reason}`, ip: ctx.ip });
    await closeTask(ctx, `offline:${r.id}:decide`); return { saved: done };
  },
});
