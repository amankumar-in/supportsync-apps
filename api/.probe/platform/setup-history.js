// One history for everything an agency sets up: fields, layouts, lists, names, checks, roles, workflows and rules (precedent: Salesforce Setup Audit
// Trail, with the old and the new state of the item, so that an earlier state can be put back). It is apart from the audit trail of member data.
// Whoever changes setup calls `recordSetupChange` after the change. A kind that can be put back from here registers how it is read and applied.
import { query as run, transaction } from '../db/client.js';
import { now } from '../lib/clock.js';
import { assertCan } from '../lib/context.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { registerDdl } from './ddl.js';
registerDdl(`create table if not exists setup_change (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, kind text not null, item text not null, label text not null, number int not null, before jsonb, after jsonb, note text, source text not null default 'change', user_id text, user_name text, at timestamptz not null, unique (agency_id, kind, item, number))`, `create index if not exists setup_change_at_idx on setup_change (agency_id, at desc)`, 
// A line of the history is never rewritten, not even by a script.
`create or replace function setup_change_fixed() returns trigger language plpgsql as $$ begin raise exception 'The setup history cannot be changed'; end $$`, `create or replace trigger setup_change_fixed before update on setup_change for each row execute function setup_change_fixed()`, `create table if not exists setup_draft (agency_id uuid not null references agency(id) on delete cascade, kind text not null, item text not null, body jsonb not null, based_on int not null, updated_at timestamptz not null, updated_by text, updated_by_name text, primary key (agency_id, kind, item))`);
const whoOf = (by) => ('agencyId' in by ? by : { agencyId: by.agency.id, userId: by.user.id, userName: by.user.name });
const SECRET = /(pass(word|phrase|code)|secret|token|api_?key|private_?key|credential(?!s?_suffix)|authorization_header|^auth$)/i;
/** Keys, passwords and tokens never enter the history. Only that one was there, and whether it changed. */
export function withoutSecrets(value, other) {
    if (Array.isArray(value))
        return value.map((v, i) => withoutSecrets(v, Array.isArray(other) ? other[i] : undefined));
    if (!value || typeof value !== 'object')
        return value;
    const beside = (other && typeof other === 'object' ? other : {});
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET.test(k) && v !== null && v !== '' && typeof v !== 'boolean' ? (other !== undefined && JSON.stringify(beside[k]) !== JSON.stringify(v) ? '(secret, changed)' : '(secret)') : withoutSecrets(v, beside[k])]));
}
/** The same state with its keys in one order, so that a save that changed nothing is not a change. */
const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, stable(x)])) : v);
export const sameState = (a, b) => JSON.stringify(stable(a ?? null)) === JSON.stringify(stable(b ?? null));
/** Writes one line of the setup history and answers with its number, or null when nothing changed. Pass `q` inside a transaction. */
export async function recordSetupChange(by, change, q) {
    if (sameState(change.before, change.after))
        return null;
    if (!q)
        return transaction((inside) => recordSetupChange(by, change, inside));
    const who = whoOf(by);
    await q(`select pg_advisory_xact_lock(hashtext($1))`, [`${who.agencyId}:${change.kind}:${change.item}`]);
    const [row] = await q(`insert into setup_change (agency_id, kind, item, label, number, before, after, note, source, user_id, user_name, at)
     select $1, $2, $3, $4, coalesce(max(number), 0) + 1, $5, $6, $7, $8, $9, $10, $11 from setup_change where agency_id = $1 and kind = $2 and item = $3 returning number`, [who.agencyId, change.kind, change.item, change.label, JSON.stringify(withoutSecrets(change.before)), JSON.stringify(withoutSecrets(change.after, change.before ?? {})), change.note ?? null, change.source ?? 'change', who.userId, who.userName, now()]);
    return row.number;
}
const items = new Map();
export function registerSetupItem(item) {
    if (items.has(item.kind))
        throw new Error(`Setup item ${item.kind} is registered twice`);
    items.set(item.kind, item);
}
export const setupItem = (kind) => items.get(kind);
export const setupItems = () => [...items.values()];
/** A kind that nobody registered (a module that only writes lines) is read with the general permission for setup. */
export const permissionOfKind = (kind) => items.get(kind)?.permission ?? 'setup.customize';
export async function latestNumber(agencyId, kind, item, q = run) {
    const [row] = await q(`select number, user_name from setup_change where agency_id = $1 and kind = $2 and item = $3 order by number desc limit 1`, [agencyId, kind, item]);
    return { number: row?.number ?? 0, by: row?.user_name ?? null };
}
/** Refuses a save that started from an older state than the one in place (two administrators in the same item). */
export async function refuseStale(agencyId, kind, item, basedOn) {
    if (basedOn === null || basedOn === undefined)
        return;
    const live = await latestNumber(agencyId, kind, item);
    if (live.number !== basedOn)
        throw conflict(`${live.by ?? 'Someone'} changed this since you opened it. Reload to see their change, then make yours again.`);
}
/** Puts back the state after a change, or the one before it. The permission is the one that changing the item needs. */
export async function restoreSetup(ctx, changeId, which) {
    const [row] = await run(`select * from setup_change where id = $1 and agency_id = $2`, [changeId, ctx.agency.id]);
    if (!row)
        throw notFound('Change');
    assertCan(ctx, permissionOfKind(row.kind));
    const item = items.get(row.kind);
    if (!item?.apply || !item.read)
        throw badRequest(`${item?.label ?? 'This'} is put back on its own page.`);
    const state = which === 'before' ? row.before : row.after;
    if (/"\(secret(, changed)?\)"/.test(JSON.stringify(state)))
        throw badRequest('This state holds a password or key, which the history does not keep. Change the item on its own page.');
    if (sameState(await item.read(ctx, row.item), state))
        throw badRequest('This is how it is set up now.');
    await item.apply(ctx, row.item, state, { source: 'restore', note: which === 'before' ? `Took back change ${row.number}` : `Put back version ${row.number}` });
    return { kind: row.kind, item: row.item, label: row.label };
}
export async function draftOf(ctx, kind, item) {
    const [row] = await run(`select body, based_on, updated_at, updated_by_name from setup_draft where agency_id = $1 and kind = $2 and item = $3`, [ctx.agency.id, kind, item]);
    return row ?? null;
}
/** Keeps a draft. It starts from the state in place and changes nothing until it is published. `seen` is the draft's time the person last saw. */
export async function saveDraftOf(ctx, kind, item, body, seen) {
    assertCan(ctx, permissionOfKind(kind));
    const was = await draftOf(ctx, kind, item);
    if (was && seen !== undefined && (seen === null || new Date(seen).getTime() !== new Date(was.updated_at).getTime()))
        throw conflict(`${was.updated_by_name ?? 'Someone'} changed this draft since you opened it. Reload to see their change, then make yours again.`);
    const base = was?.based_on ?? (await latestNumber(ctx.agency.id, kind, item)).number;
    await run(`insert into setup_draft (agency_id, kind, item, body, based_on, updated_at, updated_by, updated_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (agency_id, kind, item) do update set body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name`, [ctx.agency.id, kind, item, JSON.stringify(body), base, now(), ctx.user.id, ctx.user.name]);
    return (await draftOf(ctx, kind, item));
}
export async function discardDraftOf(ctx, kind, item) {
    assertCan(ctx, permissionOfKind(kind));
    await run(`delete from setup_draft where agency_id = $1 and kind = $2 and item = $3`, [ctx.agency.id, kind, item]);
}
/** Puts a draft in place. Refused when the live item moved on since the draft was started, unless the person has seen that and says so. */
export async function publishDraftOf(ctx, kind, item, options = {}) {
    const def = items.get(kind);
    if (!def?.apply)
        throw badRequest('This has no drafts.');
    assertCan(ctx, def.permission);
    const draft = await draftOf(ctx, kind, item);
    if (!draft)
        throw badRequest('There is no draft to publish.');
    const live = await latestNumber(ctx.agency.id, kind, item);
    if (live.number !== draft.based_on && !options.anyway)
        throw conflict(`${live.by ?? 'Someone'} changed the live version since this draft was started. Publishing replaces that change.`);
    await def.apply(ctx, item, draft.body, { source: 'publish', note: options.note ?? null });
    await discardDraftOf(ctx, kind, item);
}
