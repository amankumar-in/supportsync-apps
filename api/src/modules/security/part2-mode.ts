// Part 2 mode: for an agency that runs a substance use treatment program under 42 CFR Part 2. While it is on, the tag for these records can be used,
// every text and email to a member leaves in neutral words (the name of the agency alone can say what somebody is treated for), and no notification in
// the product names such treatment. With real records it needs the clause that makes SupportSync a qualified service organization (42 CFR 2.11, 2.12(c)(4)),
// recorded by an Operator with its date. Whether an agency is a Part 2 program is decided by the agency and its counsel, never by the product.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { allObjects } from '../../platform/registry.js';
import { isFictionalOnly, platformInfo } from '../platform-console/tenant-info.js';

type Settings = Record<string, unknown> | null | undefined;
export const part2Mode = (settings: Settings): boolean => (settings?.compliance as { part2_mode?: boolean } | undefined)?.part2_mode === true;
/** The same in SQL, for a row with this agency. */
export const part2ModeSql = (agency: string): string => `coalesce((select (g.settings->'compliance'->>'part2_mode')::boolean from agency g where g.id = ${agency}), false)`;

export const CLAUSE_MISSING = 'Part 2 mode needs the service organization clause on file. Ask SupportSync to record it before you use real records.';
/** Whether the mode would stand on real records without its clause. Asked when the mode is switched on, and when an agency gets real records or loses the clause. */
export const clauseMissing = (settings: Settings): boolean => { const a = platformInfo({ settings }).agreements; return part2Mode(settings) && !isFictionalOnly({ settings }) && !(a.part2Reference && a.part2SignedOn); };

/** Called with the settings as they would be. */
export async function checkPart2Mode(agencyId: string, before: Settings, after: Settings): Promise<void> {
  if (part2Mode(after) && clauseMissing(after)) throw badRequest(CLAUSE_MISSING);
  if (!part2Mode(before) || part2Mode(after)) return;
  const tables = allObjects().filter((o) => o.fields.some((f) => f.key === 'sensitive_tags')).map((o) => tableOf(o));
  const [kept] = await openTags('tagging', () => query<{ on: boolean }>(`select exists (select 1 from tag_approval where agency_id = $1 and tag = 'part2' and approved and ended_at is null) or ${tables.map((t) => `exists (select 1 from ${t} where agency_id = $1 and 'part2' = any(sensitive_tags) and deleted_at is null)`).join(' or ')} as on`, [agencyId]));
  if (kept?.on) throw conflict('You can’t turn off Part 2 mode while records have the Substance use treatment (Part 2) tag or anyone is approved for it.');
}

/** A record of substance use treatment came in while the agency does not use the mode: one task asks the privacy officer. It names no member. */
export async function part2Arrived(ctx: Ctx): Promise<void> {
  const [a] = await query<{ settings: Settings }>(`select settings from agency where id = $1`, [ctx.agency.id]); if (part2Mode(a?.settings)) return;
  const [{ officerFor }, { createTask }, { systemCtxFor }, { nextBusinessDay }] = await Promise.all([import('../compliance/settings.js'), import('../clinical/common.js'), import('../workflow/store.js'), import('../foster/placements.js')]);
  const officer = await officerFor(ctx.agency.id); if (!officer) return;
  await createTask(await systemCtxFor(ctx.agency), { subject: 'Decide whether your agency needs Part 2 mode', short: 'Decide on Part 2 mode', assignee_id: officer, due_date: await nextBusinessDay(ctx), source: 'Compliance', source_key: `part2_mode:${ctx.agency.id}:decide` });
}

/** Every notification goes through this rule, whichever part of the product writes it, and gets neutral words when it opens a record with a sensitive tag (its title could be the subject of a
 *  conversation or the name of a file), or when it names substance use treatment while the mode is on. The link still opens the work. */
export const TELLS = String.raw`substance|\msuds?\M|\mmat\M|\mmoud\M|opioid|opiate|narcotic|heroin|fentanyl|cocaine|methamphetamine|alcohol|addict|detox|withdrawal management|sober|recovery (residence|program|service)|overdose|naloxone|narcan|buprenorphine|suboxone|subutex|sublocade|methadone|naltrexone|vivitrol|disulfiram|acamprosate|toxicology|drug (screen|test|abuse|use|treatment)|part 2\M|42 cfr`;
registerDdl(`create or replace function ss_link_tagged(link text) returns boolean language plpgsql as $f$ declare id uuid; t text; hit boolean; was text := coalesce(current_setting('app.tags', true), ''); begin
    if link is null then return false; end if; perform set_config('app.tags', '*', true);
    for id in select (regexp_matches(link, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'gi'))[1]::uuid loop
      for t in select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'sensitive_tags' where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and c.relname like 'o\\_%' loop
        execute format('select exists (select 1 from public.%I where id = $1 and sensitive_tags is not null)', t) into hit using id; exit when hit; end loop; exit when hit; end loop;
    perform set_config('app.tags', was, true); return coalesce(hit, false); end $f$`,
  `create or replace function neutral_notice() returns trigger language plpgsql as $f$ begin
    if (concat_ws(' ', new.title, new.body) ~* '${TELLS}' and ${part2ModeSql('new.agency_id')}) or ss_link_tagged(new.link) then new.title := 'Something needs your attention'; new.body := 'Open it to see the details.'; end if; return new; end $f$`,
  `drop trigger if exists neutral_notice on notification`, `create trigger neutral_notice before insert or update of title, body on notification for each row execute function neutral_notice()`);
