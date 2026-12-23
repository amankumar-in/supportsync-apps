// An agency's own words for the four nouns that stand on every page: member, care manager, episode and site. Three are the names of a record type and are kept there (record-types.ts); the care manager is a person and is kept in the agency's settings.
// Precedent: Salesforce Setup, "Rename tabs and labels": one place, singular and plural, and every page follows.
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldErrors } from '../../lib/errors.js';
import { NOUNS, type Noun, type NounKey } from '../../lib/nouns.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { agencyObjects, agencyWords, invalidateAgencySetup } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { recordSetupChange, registerSetupItem, type SetupSource, type SetupState } from '../../platform/setup-history.js';
import { applyLook, configOf, lookOf } from './record-types.js';

const KEYS = Object.keys(NOUNS) as NounKey[]; const LABEL: Record<NounKey, string> = { member: 'Member', care_manager: 'Care manager', episode: 'Episode', site: 'Site' };
const standardOf = (key: NounKey): Noun => { const o = key === 'care_manager' ? null : getObject(key)!; return o ? { one: o.label, many: o.plural } : { one: 'Care manager', many: 'Care managers' }; };
const same = (a: Noun, b: Noun) => a.one === b.one && a.many === b.many;

async function applyCareManager(ctx: Ctx, _item: string, state: SetupState, how: { source: SetupSource; note?: string | null }): Promise<void> {
  const next = state?.one && state.many ? { one: String(state.one), many: String(state.many) } : null;
  await transaction(async (q) => {
    const [row] = await q<{ was: Noun | null }>(`select settings #> '{words,care_manager}' as was from agency where id = $1 for update`, [ctx.agency.id]);
    await q(`update agency set settings = settings || jsonb_build_object('words', coalesce(settings -> 'words', '{}'::jsonb) || jsonb_build_object('care_manager', $2::jsonb)), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    await recordSetupChange(ctx, { kind: 'names', item: 'care_manager', label: 'Care manager', before: (row?.was ?? null) as SetupState, after: next as SetupState, ...how }, q);
  });
  invalidateAgencySetup(ctx.agency.id); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: 'Changed the name for care managers', ip: ctx.ip });
}
registerSetupItem({ kind: 'names', label: 'Names', permission: 'setup.customize', read: async (ctx) => ((await query<{ was: Noun | null }>(`select settings #> '{words,care_manager}' as was from agency where id = $1`, [ctx.agency.id]))[0]?.was ?? null) as SetupState, apply: applyCareManager });

const read = async (ctx: Ctx) => { const words = await agencyWords(ctx.agency.id); return KEYS.map((key) => ({ key, standard: standardOf(key), now: words?.nouns[key] ?? standardOf(key) })); };
const word = (what: string) => z.string().trim().max(40, 'Use 40 characters or fewer.').describe(what);
const noun = (what: string) => z.object({ one: word('The word for one'), many: word('The word for more than one') }).optional().describe(what);

defineAction({
  name: 'get_names', title: 'View the agency’s own words', effect: 'read', permission: ['setup.customize'], description: 'What this agency calls members, care managers, episodes and sites, with the standard words, and the other record types it renamed.', input: z.object({}),
  run: async (ctx) => { const renamed = new Set((await query<{ object: string }>(`select object from object_override where agency_id = $1 and (config ? 'label' or config ? 'plural')`, [ctx.agency.id])).map((r) => r.object)); return { names: await read(ctx), others: (await agencyObjects(ctx.agency.id)).filter((o) => !(o.key in NOUNS) && renamed.has(o.key)).map((o) => ({ key: o.key, standard: o.base.plural, now: o.plural })) }; },
});
defineAction({
  name: 'save_names', title: 'Change the agency’s own words', effect: 'change', permission: ['setup.customize'], description: 'Changes what this agency calls members, care managers, episodes or sites. Menus, pages, new tasks, notifications, emails and copies follow. A noun left out stays as it is; the standard words put the standard back.',
  input: z.object({ names: z.object({ member: noun('Members, for example Client and Clients'), care_manager: noun('Care managers, for example Navigator and Navigators'), episode: noun('Episodes, for example Case and Cases'), site: noun('Sites, for example Office and Offices') }).describe('The nouns to change'), seen: z.record(z.string(), z.string()).optional().describe('The words the person had open, singular by noun, so that nobody else’s change is overwritten.') }),
  run: async (ctx, input) => {
    const live = await read(ctx); if (input.seen && live.some((n) => input.seen![n.key] !== undefined && input.seen![n.key] !== n.now.one)) throw badRequest('Someone else changed these names since you opened the page. Open it again.');
    const wrong: Array<{ path: string; message: string }> = []; const next = live.map((n) => ({ ...n, next: input.names[n.key] ?? n.now })); const say = (path: string, message: string) => { if (!wrong.some((x) => x.path === path)) wrong.push({ path, message }); };
    const objects = await agencyObjects(ctx.agency.id);
    for (const n of next) for (const form of ['one', 'many'] as const) {
      const w = n.next[form]; const path = `names.${n.key}.${form}`; if (w === n.now[form]) continue; if (!w) { say(path, `${form === 'one' ? 'Singular' : 'Plural'} name is required.`); continue; }
      if (!/^\p{L}[\p{L}\p{M}\d '’&-]*$/u.test(w)) say(path, 'Use letters, numbers and spaces.');
      const twin = next.find((x) => x.key !== n.key && [x.next.one, x.next.many].some((y) => y.toLowerCase() === w.toLowerCase())); if (twin) say(path, `This is already the name for ${standardOf(twin.key).many.toLowerCase()}.`);
      const other = objects.find((o) => !(o.key in NOUNS) && [o.label, o.plural].some((y) => y.toLowerCase() === w.toLowerCase())); if (other) say(path, `“${other.plural}” is already the name of another record type.`);
    }
    if (wrong.length) throw fieldErrors(wrong.length === 1 ? wrong[0]!.message : 'Correct the marked fields.', wrong);
    const changed = next.filter((n) => !same(n.next, n.now)); if (!changed.length) throw badRequest('Nothing to change.');
    for (const n of changed) { const up = (t: string) => t.charAt(0).toUpperCase() + t.slice(1); const own = { one: up(n.next.one), many: up(n.next.many) };
      if (n.key === 'care_manager') await applyCareManager(ctx, n.key, same(own, n.standard) ? null : own as unknown as SetupState, { source: 'change' }); else await applyLook('record_type', ctx, n.key, { ...lookOf(await configOf(ctx.agency.id, n.key), 'record_type'), label: own.one, plural: own.many } as SetupState, { source: 'change' }); }
    return { changed: changed.map((n) => LABEL[n.key]) };
  },
});
