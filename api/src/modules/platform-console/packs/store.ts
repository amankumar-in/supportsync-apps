// Configuration packs: named, versioned bundles of configuration that can be exported from one agency and installed
// into others. Every install shows the differences first, records what it overwrote and can be rolled back.
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, notFound } from '../../../lib/errors.js';
import { audit } from '../../../platform/audit.js';
import { invalidateAgencySetup } from '../../../platform/engine.js';
import { registerDdl } from '../../../platform/ddl.js';
import { allObjects, getObject, slug } from '../../../platform/registry.js';
import { STARTER_PROGRAMS, starterProgram, starterTaskValues, starterValues } from '../../programs/starter-catalog.js';
import { starterRules } from '../../workflow/automation.js';
import { forgetAgencyWorkflows } from '../../workflow/runtime.js';
import { ensureWorkflowTables } from '../../workflow/store.js';
import { templates as workflowTemplates, templateSummary } from '../../workflow/templates/index.js';
import { workflowBodySchema } from '../../workflow/types.js';
import { assertAgencyScope, consoleAudit, type Operator } from '../access.js';
import { isFictionalOnly, loadAgency, platformInfo, TENANT_KINDS, type AgencyRecord } from '../tenant-info.js';
import { CRM_SECTIONS } from './crm-starter.js';
import { FIRST_DAYS, firstMember } from './first-days.js';
import { rulesForType, startOf, ruleEntry } from '../../programs/rule-catalog.js';
import { diffSection, itemHash, previewToken, rollbackDecision, totalsOf, type SectionDiff, type SnapshotEntry } from './diff.js';
import { hashOf, PACK_FORMAT, refusalMessage, scanPack, SECTION_KEYS, SECTION_LABELS, type LeftOut, type ItemSource, type PackContent, type PackItem, type SectionKey } from './safety.js';
import { oneAtATime } from './one-at-a-time.js';
import { APPLY_ORDER, HANDLERS, loadEnv, localize, type Env } from './sections.js';

registerDdl(
  `create table if not exists pc_pack (
     id uuid primary key default gen_random_uuid(), key text not null unique, name text not null, description text,
     kind text not null default 'pack', archived boolean not null default false, created_at timestamptz not null default now(), created_by text, created_by_name text, updated_at timestamptz not null default now())`,
  `create table if not exists pc_pack_version (
     id uuid primary key default gen_random_uuid(), pack_id uuid not null references pc_pack(id) on delete cascade, version int not null, content jsonb not null, hash text not null,
     notes text, source text, source_agency_id uuid, created_at timestamptz not null default now(), created_by text, created_by_name text, unique (pack_id, version))`,
  `create table if not exists pc_pack_install (
     id uuid primary key default gen_random_uuid(), pack_id uuid not null references pc_pack(id) on delete cascade, version_id uuid not null references pc_pack_version(id) on delete cascade, version int not null,
     agency_id uuid not null references agency(id) on delete cascade, sections text[] not null default '{}', status text not null default 'applied', summary jsonb not null default '{}', snapshot jsonb not null default '[]',
     installed_at timestamptz not null default now(), installed_by text, installed_by_name text, rolled_back_at timestamptz, rolled_back_by text, rolled_back_by_name text, rollback_result jsonb)`,
  `create index if not exists pc_pack_install_agency_idx on pc_pack_install (agency_id, installed_at desc)`,
  // The built-in pack that an own one began as, so that whoever opens the built-in one finds the copies that exist.
  `alter table pc_pack add column if not exists copied_from uuid references pc_pack(id) on delete set null`,
  `create table if not exists pc_pack_setting (key text primary key, value jsonb not null, updated_at timestamptz not null default now(), updated_by text)`,
);

export interface PackRow { id: string; key: string; name: string; description: string | null; kind: 'pack' | 'template' | 'starter'; archived: boolean; created_at: Date; created_by_name: string | null; updated_at: Date; copied_from?: string | null }
export interface VersionRow { id: string; pack_id: string; version: number; content: PackContent; hash: string; notes: string | null; source: string | null; source_agency_id: string | null; created_at: Date; created_by_name: string | null }
export interface InstallRow { id: string; pack_id: string; version_id: string; version: number; agency_id: string; sections: SectionKey[]; status: 'applied' | 'rolled_back' | 'partly_rolled_back'; summary: Record<string, unknown>; snapshot: SnapshotEntry[]; installed_at: Date; installed_by_name: string | null; rolled_back_at: Date | null; rolled_back_by_name: string | null; rollback_result: unknown }

const sectionsIn = (content: PackContent) => SECTION_KEYS.filter((k) => (content.sections[k] ?? []).length > 0);
export const contentSummary = (content: PackContent) => sectionsIn(content).map((key) => ({ key, label: SECTION_LABELS[key], count: content.sections[key]!.length }));

// ---------- Agencies an Operator can pick ----------

export async function agencyChoices(operator: Operator) {
  const rows = await query<AgencyRecord>(`select * from agency where settings->'platform'->>'company' is distinct from 'true' ${operator.scopeAgencyId ? 'and id = $1' : ''} order by lower(name)`, operator.scopeAgencyId ? [operator.scopeAgencyId] : []);
  return rows.map((a) => ({ id: a.id, name: a.name, slug: a.slug, status: a.status, kind: platformInfo(a).kind, kindLabel: TENANT_KINDS[platformInfo(a).kind], fictionalOnly: isFictionalOnly(a) }));
}

// ---------- Reading configuration out of an agency ----------

export async function exportContent(env: Env, sections: SectionKey[], name: string, description?: string | null): Promise<PackContent> {
  const content: PackContent = { format: PACK_FORMAT, formatVersion: 1, name, description: description ?? null, sections: {}, leftOut: [] };
  for (const key of SECTION_KEYS) {
    if (!sections.includes(key)) continue;
    const { items: all, leftOut } = await HANDLERS[key].read(env); const standard = await HANDLERS[key].standard?.(env); const items = all.filter((i) => !standard?.has(i.key));
    if (items.length) content.sections[key] = items;
    content.leftOut!.push(...leftOut);
  }
  // The same check an uploaded file gets. An export that fails it is a defect in an allow-list, and nothing is saved.
  const findings = scanPack(content);
  if (findings.length) throw badRequest(refusalMessage(findings));
  return content;
}

/** What each section holds in an agency today, for the export wizard. Counts only. */
export async function agencySections(agencyId: string, operator: Operator) {
  assertAgencyScope(operator, agencyId);
  const env = await loadEnv(await loadAgency(agencyId), operator);
  const out: Array<{ key: SectionKey; label: string; about: string; count: number; leftOut: LeftOut[] }> = [];
  for (const key of SECTION_KEYS) {
    const { items: all, leftOut } = await HANDLERS[key].read(env); const standard = await HANDLERS[key].standard?.(env); const items = all.filter((i) => !standard?.has(i.key));
    out.push({ key, label: SECTION_LABELS[key], about: HANDLERS[key].about, count: items.length, leftOut });
  }
  return out;
}

// ---------- The library ----------

async function uniquePackKey(name: string): Promise<string> {
  const wanted = slug(name).slice(0, 60) || 'pack';
  const taken = new Set((await query<{ key: string }>(`select key from pc_pack where key like $1`, [`${wanted}%`])).map((r) => r.key));
  if (!taken.has(wanted)) return wanted;
  for (let n = 2; n < 1000; n++) if (!taken.has(`${wanted}_${n}`)) return `${wanted}_${n}`;
  throw conflict('Choose a different name for this pack.');
}

export async function getPack(id: string): Promise<PackRow> {
  const [row] = await query<PackRow>(`select * from pc_pack where id::text = $1 or key = $1`, [id]);
  if (!row) throw notFound('Pack');
  return row;
}

export async function getVersionRow(packId: string, version?: number | null): Promise<VersionRow> {
  const [row] = await query<VersionRow>(`select * from pc_pack_version where pack_id = $1 ${version ? 'and version = $2' : ''} order by version desc limit 1`, version ? [packId, version] : [packId]);
  if (!row) throw notFound('Pack version');
  return row;
}

export async function listPacks() {
  const refused = new Set((await ensureStarterPacks()).map((r) => r.key));
  const packs = await query<PackRow & { versions: number; latest: number | null; installs: number }>(
    `select p.*, (select count(*)::int from pc_pack_version v where v.pack_id = p.id) as versions, (select max(version) from pc_pack_version v where v.pack_id = p.id) as latest,
            (select count(distinct i.agency_id)::int from pc_pack_install i where i.pack_id = p.id and i.status <> 'rolled_back') as installs
       from pc_pack p where not p.archived order by (p.kind = 'starter') desc, lower(p.name)`);
  const out = [];
  for (const pack of packs.filter((x) => !refused.has(x.key))) {
    const version = pack.latest ? await getVersionRow(pack.id) : null;
    out.push({ ...pack, latestAt: version?.created_at ?? null, contents: version ? contentSummary(version.content) : [] });
  }
  return out;
}

export async function packDetail(id: string) {
  await ensureStarterPacks();
  const pack = await getPack(id);
  const versions = await query<VersionRow>(`select * from pc_pack_version where pack_id = $1 order by version desc`, [pack.id]);
  const installs = await query<InstallRow & { agency_name: string }>(`select i.id, i.version, i.agency_id, a.name as agency_name, i.sections, i.status, i.summary, i.installed_at, i.installed_by_name, i.rolled_back_at, i.rolled_back_by_name from pc_pack_install i join agency a on a.id = i.agency_id where i.pack_id = $1 order by i.installed_at desc limit 200`, [pack.id]);
  return {
    pack,
    versions: versions.map((v) => ({ id: v.id, version: v.version, hash: v.hash, notes: v.notes, source: v.source, created_at: v.created_at, created_by_name: v.created_by_name, contents: contentSummary(v.content), leftOut: v.content.leftOut ?? [], items: Object.fromEntries(sectionsIn(v.content).map((k) => [k, v.content.sections[k]!.map((i) => ({ key: i.key, label: i.label }))])) })),
    installs,
  };
}

/** Saves content as a new pack, or as the next version of an existing one. The same content twice is not saved twice. */
export async function saveVersion(operator: Operator | null, input: { packId?: string | null; name?: string; description?: string | null; kind?: PackRow['kind']; key?: string; content: PackContent; notes?: string | null; source: string; sourceAgencyId?: string | null }): Promise<{ pack: PackRow; version: VersionRow; created: boolean }> {
  const findings = scanPack(input.content);
  if (findings.length) throw badRequest(refusalMessage(findings));
  if (!sectionsIn(input.content).length) throw badRequest('There is nothing to save: the chosen sections are empty.');
  const at = now(); const hash = hashOf(input.content.sections);
  let pack: PackRow;
  if (input.packId) {
    pack = await getPack(input.packId);
    if (pack.kind === 'starter' && operator) throw badRequest('Starter packs are built in and can’t be edited. Save your own pack instead.');
  } else {
    if (!input.name?.trim()) throw badRequest('Give the pack a name.');
    const key = input.key ?? (await uniquePackKey(input.name));
    [pack] = await query<PackRow>(`insert into pc_pack (key, name, description, kind, created_at, created_by, created_by_name, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$5) returning *`, [key, input.name.trim(), input.description?.trim() || null, input.kind ?? 'pack', at, operator?.user.id ?? null, operator?.user.name ?? 'SupportSync']) as [PackRow];
  }
  const [latest] = await query<VersionRow>(`select * from pc_pack_version where pack_id = $1 order by version desc limit 1`, [pack.id]);
  if (latest && latest.hash === hash) return { pack, version: latest, created: false };
  const content: PackContent = { ...input.content, name: pack.name, description: pack.description };
  const [version] = await query<VersionRow>(
    `insert into pc_pack_version (pack_id, version, content, hash, notes, source, source_agency_id, created_at, created_by, created_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [pack.id, (latest?.version ?? 0) + 1, JSON.stringify(content), hash, input.notes?.trim() || null, input.source, input.sourceAgencyId ?? null, at, operator?.user.id ?? null, operator?.user.name ?? 'SupportSync'],
  ) as [VersionRow];
  await query(`update pc_pack set updated_at = $2 where id = $1`, [pack.id, at]);
  return { pack, version, created: true };
}

export async function exportFromAgency(operator: Operator, input: { agencyId: string; sections: SectionKey[]; packId?: string | null; name?: string; description?: string | null; notes?: string | null; asTemplate?: boolean }) {
  assertAgencyScope(operator, input.agencyId);
  const agency = await loadAgency(input.agencyId);
  const env = await loadEnv(agency, operator);
  const sections = input.asTemplate ? [...SECTION_KEYS] : input.sections;
  if (!sections.length) throw badRequest('Choose at least one section to export.');
  const content = await exportContent(env, sections, input.name ?? agency.name, input.description);
  // The same agency saved under the same name again is the next version, not a second pack.
  const [same] = input.packId || !input.name ? [] : await query<{ id: string }>(`select p.id from pc_pack p where p.name = $1 and p.kind = $2 and not p.archived and exists (select 1 from pc_pack_version v where v.pack_id = p.id and v.source_agency_id = $3) limit 1`, [input.name.trim(), input.asTemplate ? 'template' : 'pack', agency.id]);
  const saved = await saveVersion(operator, { packId: input.packId ?? same?.id, name: input.name, description: input.description, kind: input.asTemplate ? 'template' : 'pack', content, notes: input.notes, source: `Exported from ${agency.name}`, sourceAgencyId: agency.id });
  const counts = contentSummary(content).map((c) => `${c.count} ${c.label.toLowerCase()}`).join(', ');
  await consoleAudit(operator, {
    action: 'pack.export', area: 'packs', agencyId: agency.id, target: saved.pack.key,
    summary: `${input.asTemplate ? 'Saved the whole configuration' : 'Exported configuration'} of ${agency.name} to the pack “${saved.pack.name}” version ${saved.version.version}${saved.created ? '' : ' (no change since that version)'}: ${counts}.`,
    after: { pack: saved.pack.key, version: saved.version.version, hash: saved.version.hash, sections: contentSummary(content), leftOut: (content.leftOut ?? []).length },
    agencySummary: `SupportSync copied this agency’s configuration (${counts}) into a configuration pack. No member records, people or sign-in details were copied.`,
  });
  return { pack: saved.pack, version: saved.version.version, created: saved.created, contents: contentSummary(content), leftOut: content.leftOut ?? [] };
}

/** A pack file someone uploaded. Refused whole when it carries anything but configuration. */
export async function uploadPack(operator: Operator, raw: unknown, input: { packId?: string | null; name?: string; notes?: string | null }) {
  const findings = scanPack(raw);
  if (findings.length) {
    await consoleAudit(operator, { action: 'pack.upload_refused', area: 'packs', summary: `Refused an uploaded pack file: ${[...new Set(findings.map((f) => f.reason))].slice(0, 4).join('; ')}.`, after: { findings: findings.slice(0, 20).map((f) => ({ path: f.path, reason: f.reason })) } });
    throw badRequest(refusalMessage(findings));
  }
  const file = raw as PackContent;
  const unknown = Object.entries(file.sections).flatMap(([, items]) => items ?? []).length;
  if (!unknown) throw badRequest('This pack file is empty.');
  const content: PackContent = { format: PACK_FORMAT, formatVersion: 1, name: input.name?.trim() || String(file.name ?? 'Uploaded pack'), description: typeof file.description === 'string' ? file.description : null, sections: file.sections, leftOut: Array.isArray(file.leftOut) ? file.leftOut : [] };
  const saved = await saveVersion(operator, { packId: input.packId, name: content.name, description: content.description, content, notes: input.notes, source: 'Uploaded file' });
  await consoleAudit(operator, { action: 'pack.upload', area: 'packs', target: saved.pack.key, summary: `Uploaded a pack file as “${saved.pack.name}” version ${saved.version.version}${saved.created ? '' : ' (same content as that version)'}.`, after: { hash: saved.version.hash, sections: contentSummary(content) } });
  return { pack: saved.pack, version: saved.version.version, created: saved.created, contents: contentSummary(content) };
}

/** The downloadable file: the content plus the version and its fingerprint. */
export async function packFile(operator: Operator, packId: string, version?: number | null) {
  const pack = await getPack(packId); const row = await getVersionRow(pack.id, version);
  await consoleAudit(operator, { action: 'pack.download', area: 'packs', target: pack.key, summary: `Downloaded the pack “${pack.name}” version ${row.version} as a file.` });
  return { fileName: `${pack.key}-v${row.version}.json`, body: { ...row.content, name: pack.name, description: pack.description, version: row.version, hash: row.hash } };
}

export async function updatePack(operator: Operator, id: string, patch: { name?: string; description?: string | null; archived?: boolean }) {
  const pack = await getPack(id);
  if (pack.kind === 'starter') throw badRequest('Built-in starter packs can’t be renamed or archived.');
  await query(`update pc_pack set name = $2, description = $3, archived = $4, updated_at = $5 where id = $1`, [pack.id, patch.name?.trim() || pack.name, patch.description === undefined ? pack.description : patch.description?.trim() || null, patch.archived ?? pack.archived, now()]);
  await consoleAudit(operator, { action: 'pack.update', area: 'packs', target: pack.key, summary: patch.archived ? `Archived the pack “${pack.name}”.` : `Changed the name or description of the pack “${pack.name}”.`, before: { name: pack.name, description: pack.description }, after: patch });
  return getPack(pack.id);
}

// ---------- Preview (differences and validation) ----------

export async function buildPreview(env: Env, content: PackContent, sections: SectionKey[]): Promise<{ diffs: SectionDiff[]; current: Partial<Record<SectionKey, PackItem[]>> }> {
  const diffs: SectionDiff[] = []; const current: Partial<Record<SectionKey, PackItem[]>> = {};
  for (const key of APPLY_ORDER) {
    const items = content.sections[key];
    if (!items?.length || !sections.includes(key)) continue;
    const now_ = (await HANDLERS[key].read(env)).items;
    current[key] = now_;
    const diff = diffSection(key, items, now_, (item, existing) => HANDLERS[key].check(item, existing, env, content)); const standard = await HANDLERS[key].standard?.(env); if (standard) diff.wouldRemove = diff.wouldRemove.filter((w) => !standard.has(w.key)); diffs.push(diff);
  }
  return { diffs, current };
}

export async function previewInstall(operator: Operator, packId: string, input: { version?: number | null; agencyId: string; sections?: SectionKey[] }) {
  assertAgencyScope(operator, input.agencyId);
  const pack = await getPack(packId); const version = await getVersionRow(pack.id, input.version);
  const agency = await loadAgency(input.agencyId);
  const env = await loadEnv(agency, operator);
  const sections = input.sections?.length ? input.sections : sectionsIn(version.content);
  const { diffs } = await buildPreview(env, localize(env, version.content).content, sections);
  const totals = totalsOf(diffs);
  return {
    pack: { id: pack.id, key: pack.key, name: pack.name }, version: version.version, agency: { id: agency.id, name: agency.name, kind: platformInfo(agency).kind },
    sections: diffs, totals, token: previewToken(diffs), nothingToDo: totals.added + totals.changed === 0,
    removalNote: totals.wouldRemove ? 'Items only this agency has are shown for reference. Installing never removes anything.' : null,
  };
}

// ---------- Install ----------

export interface InstallResult { agencyId: string; agencyName: string; ok: boolean; installId?: string; applied?: number; skipped?: Array<{ section: string; label: string; reason: string }>; message?: string }

/** An agency that installs a starter package itself: its own setup, written under the person's name, and only the items they chose. */
export interface OwnInstall { env: Env; pack: PackRow; version: VersionRow; /** `<section>:<key>` of each chosen item. */ chosen: Set<string> }
type Installer = Pick<Operator, 'user' | 'ip' | 'scopeAgencyId' | 'reference'>;
export type InstallInput = { own?: OwnInstall; /** Only these items, as `<section>:<key>`; the others stay as they are and are noted. */ chosen?: Set<string>; /** Note the version also when every item that differs was left to the agency, so that it is not offered again. */ note?: boolean; version?: number | null; agencyId: string; sections?: SectionKey[]; token?: string | null; confirm: boolean; /** Only for an agency made a moment ago: starter items its source does not have are taken out. */ exact?: boolean };
export const installIntoAgency = (operator: Installer, packId: string, input: InstallInput): Promise<InstallResult> => { assertAgencyScope(operator as Operator, input.agencyId); return oneAtATime(input.agencyId, () => installOne(operator, packId, input)); };
async function installOne(operator: Installer, packId: string, input: InstallInput): Promise<InstallResult> {
  if (!input.confirm) throw badRequest('Review the differences and confirm before installing.');
  assertAgencyScope(operator as Operator, input.agencyId); const own = input.own;
  const pack = own?.pack ?? await getPack(packId); const version = own?.version ?? await getVersionRow(pack.id, input.version);
  const agency = await loadAgency(input.agencyId);
  const env = own?.env ?? await loadEnv(agency, operator);
  const sections = input.sections?.length ? input.sections : sectionsIn(version.content);
  // An agency that installs a starter package itself chose from the keys of the package.
  const content = own ? version.content : localize(env, version.content).content; const { diffs, current } = await buildPreview(env, content, sections);
  if (input.token && input.token !== previewToken(diffs)) throw conflict(`${agency.name} changed after you reviewed the differences. Review them again before installing.`);
  const chosen = own?.chosen ?? input.chosen; const snapshot: SnapshotEntry[] = []; const skipped: NonNullable<InstallResult['skipped']> = []; const kept: string[] = [];
  for (const diff of diffs) {
    if (diff.section !== 'programs' && snapshot.some((s) => s.section === 'programs')) env.programs = await query(`select id, name, code, type from o_program where agency_id = $1 and deleted_at is null`, [agency.id]);
    const handler = HANDLERS[diff.section];
    for (const item of diff.items) {
      if (item.change === 'unchanged') continue;
      if (chosen && !chosen.has(`${diff.section}:${item.key}`)) { kept.push(`${diff.section}:${item.key}`); continue; }
      if (item.problems.length) { skipped.push({ section: diff.label, label: item.label, reason: item.problems.join(' ') }); continue; }
      const packItem = content.sections[diff.section]!.find((i) => i.key === item.key)!;
      const before = current[diff.section]?.find((i) => i.key === item.key) ?? null;
      try {
        await handler.apply(env, packItem);
        snapshot.push({ section: diff.section, key: item.key, label: item.label, action: item.change === 'added' ? 'added' : 'changed', before, afterHash: '' });
      } catch (error) {
        skipped.push({ section: diff.label, label: item.label, reason: error instanceof Error ? error.message : 'It could not be applied.' });
      }
    }
  }
  if (input.exact) for (const diff of diffs) for (const extra of diff.wouldRemove) await HANDLERS[diff.section].restore(env, extra.key, null).catch((e: Error) => skipped.push({ section: diff.label, label: extra.label, reason: `Not in the source, so it’s kept here: ${e.message}` }));
  invalidateAgencySetup(agency.id); forgetAgencyWorkflows(agency.id);
  // The fingerprint of what the install left behind, read back from the agency, is what a later rollback checks against.
  for (const section of new Set(snapshot.map((s) => s.section))) {
    const after = (await HANDLERS[section].read(env)).items;
    for (const entry of snapshot.filter((s) => s.section === section)) { const item = after.find((i) => i.key === entry.key); entry.afterHash = item ? itemHash(item) : ''; }
  }
  if (!snapshot.length && !(input.note && !skipped.length)) return { agencyId: agency.id, agencyName: agency.name, ok: skipped.length === 0, applied: 0, skipped, message: skipped.length ? 'Nothing was installed. Every item that differs has a problem.' : 'Nothing to install: this agency already matches the pack.' };
  const summary = { ...(chosen ? { kept } : {}), added: snapshot.filter((s) => s.action === 'added').length, changed: snapshot.filter((s) => s.action === 'changed').length, skipped, bySection: Object.fromEntries([...new Set(snapshot.map((s) => s.section))].map((k) => [k, snapshot.filter((s) => s.section === k).length])) };
  const [install] = await query<{ id: string }>(
    `insert into pc_pack_install (pack_id, version_id, version, agency_id, sections, status, summary, snapshot, installed_at, installed_by, installed_by_name) values ($1,$2,$3,$4,$5,'applied',$6,$7,$8,$9,$10) returning id`,
    [pack.id, version.id, version.version, agency.id, sections, JSON.stringify(summary), JSON.stringify(snapshot), now(), operator.user.id, operator.user.name],
  );
  const words = Object.entries(summary.bySection).map(([k, n]) => `${n} ${SECTION_LABELS[k as SectionKey].toLowerCase()}`).join(', ') || 'nothing had to change';
  if (own) await audit({ agencyId: agency.id, userId: operator.user.id, userName: operator.user.name, action: 'setup', object: 'setup_change', summary: `Installed the starter package “${pack.name}” (version ${version.version}): ${words}`, ip: operator.ip });
  else await consoleAudit(operator, {
    action: 'pack.install', area: 'packs', agencyId: agency.id, target: `${pack.key}@${version.version}`,
    summary: `Installed the pack “${pack.name}” version ${version.version} into ${agency.name}: ${summary.added} added, ${summary.changed} changed, ${skipped.length} skipped${kept.length ? `, ${kept.length} left as the agency has them` : ''}.`,
    after: { installId: install!.id, ...summary, hash: version.hash },
    agencySummary: `SupportSync installed the configuration pack “${pack.name}” (version ${version.version}): ${words}. Nothing was removed, and no member record was changed.`,
  });
  return { agencyId: agency.id, agencyName: agency.name, ok: true, installId: install!.id, applied: snapshot.length, skipped };
}

/** The same pack into several agencies. Each agency succeeds or fails on its own; one failure does not stop the others. */
export async function installIntoMany(operator: Operator, packId: string, input: { version?: number | null; agencyIds: string[]; sections?: SectionKey[]; confirm: boolean; tokens?: Record<string, string> }): Promise<InstallResult[]> {
  if (!input.confirm) throw badRequest('Review the differences and confirm before installing.');
  const results: InstallResult[] = [];
  for (const agencyId of [...new Set(input.agencyIds)]) {
    try { results.push(await installIntoAgency(operator, packId, { version: input.version, agencyId, sections: input.sections, token: input.tokens?.[agencyId] ?? null, confirm: true })); } catch (error) {
      const [agency] = await query<{ name: string }>(`select name from agency where id = $1`, [agencyId]);
      results.push({ agencyId, agencyName: agency?.name ?? 'Unknown agency', ok: false, message: error instanceof Error ? error.message : 'The install failed.' });
    }
  }
  return results;
}

// ---------- Install history and rollback ----------

export async function listInstalls(operator: Operator, filter: { agencyId?: string | null; packId?: string | null } = {}) {
  const agencyId = operator.scopeAgencyId ?? filter.agencyId ?? null;
  return query(
    `select i.id, i.pack_id, p.name as pack_name, p.key as pack_key, i.version, i.agency_id, a.name as agency_name, i.sections, i.status, i.summary, i.installed_at, i.installed_by_name, i.rolled_back_at, i.rolled_back_by_name, i.rollback_result,
            jsonb_array_length(i.snapshot) as items
       from pc_pack_install i join pc_pack p on p.id = i.pack_id join agency a on a.id = i.agency_id
      where ($1::uuid is null or i.agency_id = $1) and ($2::uuid is null or i.pack_id = $2) order by i.installed_at desc limit 300`,
    [agencyId, filter.packId ?? null],
  );
}

async function loadInstall(operator: Operator, id: string): Promise<InstallRow> {
  const [row] = await query<InstallRow>(`select * from pc_pack_install where id::text = $1`, [id]);
  if (!row) throw notFound('Install');
  assertAgencyScope(operator, row.agency_id);
  return row;
}

/** What a rollback would do, item by item, without doing it. */
export async function rollbackPreview(operator: Operator, installId: string) {
  const install = await loadInstall(operator, installId);
  const env = await loadEnv(await loadAgency(install.agency_id), operator);
  const items: Array<{ section: SectionKey; sectionLabel: string; key: string; label: string; action: string; ok: boolean; reason: string | null }> = [];
  for (const section of new Set(install.snapshot.map((s) => s.section))) {
    const current = (await HANDLERS[section].read(env)).items;
    for (const entry of install.snapshot.filter((s) => s.section === section)) {
      const decision = rollbackDecision(entry, current.find((i) => i.key === entry.key) ?? null);
      items.push({ section, sectionLabel: SECTION_LABELS[section], key: entry.key, label: entry.label, action: entry.action === 'added' ? 'Remove what the install added' : 'Put back what was there before', ok: decision.ok, reason: decision.ok ? null : decision.reason });
    }
  }
  return { install: { id: install.id, status: install.status, version: install.version, installed_at: install.installed_at }, items, canRollBack: install.status === 'applied' && items.some((i) => i.ok), blocked: items.filter((i) => !i.ok).length };
}

export interface RollbackInput { confirm: boolean; reason: string; own?: { env: Env; pack: PackRow }; /** Also finished when the agency has changed every item since: then all of them stay and are named. */ allMayStay?: boolean }
export async function rollbackInstall(operator: Operator, installId: string, input: RollbackInput) { const { agency_id } = await loadInstall(operator, installId); return oneAtATime(agency_id, () => rollbackOne(operator, installId, input)); }
async function rollbackOne(operator: Operator, installId: string, input: RollbackInput) {
  if (!input.confirm) throw badRequest('Confirm the rollback.');
  if (input.reason.trim().length < 5) throw badRequest('Reason for rolling back is required.');
  const install = await loadInstall(operator, installId);
  if (install.status !== 'applied') throw badRequest('This install has already been rolled back.');
  const agency = await loadAgency(install.agency_id); const pack = input.own?.pack ?? await getPack(install.pack_id);
  const env = input.own?.env ?? await loadEnv(agency, operator);
  const restored: string[] = []; const kept: Array<{ section: string; label: string; reason: string }> = []; let broken = false;
  // Undo in the opposite order to the install, so a layout goes before the field it shows.
  for (const section of [...APPLY_ORDER].reverse()) {
    const entries = install.snapshot.filter((s) => s.section === section);
    if (!entries.length) continue;
    const current = (await HANDLERS[section].read(env)).items;
    for (const entry of entries) {
      const decision = rollbackDecision(entry, current.find((i) => i.key === entry.key) ?? null);
      if (!decision.ok) { kept.push({ section: SECTION_LABELS[section], label: entry.label, reason: decision.reason }); continue; }
      try { await HANDLERS[section].restore(env, entry.key, entry.before); restored.push(`${SECTION_LABELS[section]}: ${entry.label}`); } catch (error) {
        broken = true;
        kept.push({ section: SECTION_LABELS[section], label: entry.label, reason: error instanceof Error ? error.message : 'It could not be restored.' });
      }
    }
  }
  invalidateAgencySetup(agency.id); forgetAgencyWorkflows(agency.id);
  if (!restored.length && (!input.allMayStay || broken)) throw conflict(`Nothing was rolled back. ${kept.map((k) => `${k.label}: ${k.reason}`).slice(0, 5).join(' ')}`);
  const status = kept.length ? 'partly_rolled_back' : 'rolled_back';
  await query(`update pc_pack_install set status = $2, rolled_back_at = $3, rolled_back_by = $4, rolled_back_by_name = $5, rollback_result = $6 where id = $1`, [install.id, status, now(), operator.user.id, operator.user.name, JSON.stringify({ restored, kept, reason: input.reason.trim() })]);
  if (input.own) await audit({ agencyId: agency.id, userId: operator.user.id, userName: operator.user.name, action: 'setup', object: 'setup_change', summary: `Took back the starter package “${pack.name}” (version ${install.version}): ${restored.length} put back, ${kept.length} left because they changed since`, reason: input.reason.trim(), ip: operator.ip });
  else await consoleAudit(operator, {
    action: 'pack.rollback', area: 'packs', agencyId: agency.id, target: `${pack.key}@${install.version}`, reason: input.reason.trim(),
    summary: `Rolled back the install of “${pack.name}” version ${install.version} in ${agency.name}: ${restored.length} restored, ${kept.length} kept because they changed since.`,
    after: { installId: install.id, restored: restored.length, kept },
    agencySummary: `SupportSync rolled back the configuration pack “${pack.name}” (version ${install.version}): ${restored.length} item${restored.length === 1 ? '' : 's'} put back as before${kept.length ? `, ${kept.length} kept because they changed after the install` : ''}.`,
  });
  return { status, restored, kept };
}

// ---------- Starter packs shipped as data ----------

/** The edition of the starter packages. It goes up when their content changes, so that an agency sees what is new. */
export const STARTER_EDITION = '2027.01';
export const OWN: ItemSource = { kind: 'supportsync', document: 'SupportSync practice', edition: STARTER_EDITION, confirmed: true };
/** The rules of a program that apply to every plan, with the document each starting value was read in. Nobody at the agency has confirmed them yet. */
export const ruleItems = (start: { type: string; code: string; name: string }): PackItem[] => rulesForType(start.type).flatMap((e): PackItem[] => {
  const v = startOf(e, start.type); if (!v.value || !v.source) return [];
  return [{ key: `${start.type}:${slug(start.code)}:every_plan:${e.key}`, label: `${start.name}: ${ruleEntry(e.key)!.label}`, data: { rule_key: e.key, value: v.value, source_document: v.source }, refs: { program: { kind: 'program', name: start.name, code: start.code, type: start.type } }, source: { kind: v.label === 'LAW' ? 'law' : v.label === 'PLAN' ? 'plan' : 'supportsync', document: v.source, edition: 'Edition not recorded', confirmed: false } }];
});

const referralRules = () => starterRules.filter((r) => r.object === 'referral').map((r): PackItem => ({ key: r.seedKey, label: r.name, data: { name: r.name, description: r.description, object: r.object, category: r.category, body: r.body as unknown as Record<string, unknown> }, source: OWN }));

function workflowSource(t: (typeof workflowTemplates)[number]): ItemSource {
  const sources = Object.values((t.body as { sources?: Record<string, { publisher: string; title: string }> }).sources ?? {}); const open = templateSummary(t); const steps = open.unconfirmedSteps + open.unconfirmedClocks;
  return { kind: t.payerName ? 'plan' : 'supportsync', document: sources[0] ? `${sources[0].publisher}, ${sources[0].title}${sources.length > 1 ? ` and ${sources.length - 1} more` : ''}` : 'SupportSync practice', edition: t.version, confirmed: steps === 0, ...(steps ? { open: `${open.unconfirmedSteps} of ${open.steps} steps and ${open.unconfirmedClocks} of ${open.clocks} deadlines are not confirmed.` } : {}) };
}
export function workflowItem(key: string): PackItem | null {
  const t = workflowTemplates.find((w) => w.key === key);
  if (!t) return null;
  const parsed = workflowBodySchema.safeParse(t.body);
  if (!parsed.success) return null;
  // An agency of any health plan installs this, so it is named after the program. Where its texts name the plan, a case of another plan reads its own (task-names.ts) and the source says whose rules they are (R-056).
  const name = t.payerName && t.programType === 'ecm' ? 'Enhanced Care Management' : t.name;
  return {
    key: t.key, label: name, source: workflowSource(t), data: { name, description: t.description, subjectObject: t.subject, autoStart: true, body: parsed.data as unknown as Record<string, unknown> },
    // The workflow is tied to the agency's program of this type. The health plan is left for the agency to set.
    ...(t.programType ? { refs: { program: { kind: 'program' as const, name: t.programType === 'ecm' ? 'Enhanced Care Management' : t.programType === 'cs' ? 'Community Supports' : t.programType, type: t.programType } } } : {}),
  };
}

/** Built only from what SupportSync really ships: the workflow template library and the starter automation rules. */
export function starterPackContents(): Array<{ key: string; name: string; description: string; content: PackContent }> {
  const make = (key: string, name: string, description: string, workflowKeys: string[], type?: string) => {
    const start = type ? starterProgram(type) : undefined;
    const workflows = workflowKeys.map(workflowItem).filter((w): w is PackItem => Boolean(w));
    const rules = referralRules();
    const content: PackContent = { format: PACK_FORMAT, formatVersion: 1, name, description, sections: { ...(start ? { programs: [{ key: `${start.type}:${slug(start.code)}`, label: start.name, data: starterValues(start), source: OWN }], program_rules: ruleItems(start), task_templates: [...start.tasks.map((x) => ({ key: slug(x.name), label: x.name, data: starterTaskValues(x), source: OWN })), { ...firstMember(start.name), source: OWN }] } : {}), ...(workflows.length ? { workflows } : {}), ...(rules.length ? { automation_rules: rules } : {}) }, leftOut: [] };
    return { key, name, description, content };
  };
  const plain = (name: string, sections: PackContent['sections']): PackContent => ({ format: PACK_FORMAT, formatVersion: 1, name, description: '', sections: Object.fromEntries(Object.entries(sections).map(([k, list]) => [k, list!.map((i) => ({ ...i, source: OWN }))])), leftOut: [] });
  const crm = plain('CRM and referral development starter', CRM_SECTIONS); const first = plain('First 30 days starter', FIRST_DAYS);
  return [
    { key: 'starter_first_days', name: first.name, description: 'For every agency: task templates with checklists for the kickoff, people and roles, consent forms, training and the first member, views of what waits, and follow-up rules. Rules are installed turned off.', content: first },
    { key: 'starter_crm', name: crm.name, description: 'For staff who work with referral partners and leads: task templates, partner emails, follow-up views, and rules that create a task when a follow-up is due, an opportunity changes stage or a lead has not been answered. Rules are installed turned off. Emails need your approval before use.', content: crm },
    make('starter_ecm', 'ECM starter', 'The ECM program with its closing checklist and task templates, the ECM workflow, the referral-to-enrollment workflow, and referral follow-up rules. Steps and deadlines that nobody has confirmed are marked “to verify”.', ['cencal_ecm', 'cencal-ecm', 'referral_to_enrollment'], 'ecm'),
    make('starter_community_supports', 'Community Supports starter', 'The Community Supports program with its closing checklist and task templates, a housing transition navigation workflow, the referral-to-enrollment workflow, and referral follow-up rules. Check each step marked “to verify” against your contract.', ['cs_housing_navigation', 'referral_to_enrollment'], 'cs'),
    ...STARTER_PROGRAMS.filter((s) => !['ecm', 'cs'].includes(s.type)).map((s) => make(`starter_${s.type}`, `${s.name} starter`, `The ${s.name} program with its closing checklist and task templates, the referral-to-enrollment workflow, and referral follow-up rules. Health plan requirements are blank for you to enter.`, ['referral_to_enrollment'], s.type)),
  ].filter((p) => Object.keys(p.content.sections).length > 0);
}

let starters: Promise<RefusedPack[]> | null = null;
/** Makes sure the starter packs are in the library, and adds a new version when the shipped templates changed. */
/** A shipped package that the safety check refuses is left out and named, so that the others stay where they are. */
export interface RefusedPack { key: string; name: string; reason: string }
export const ensureStarterPacks = (): Promise<RefusedPack[]> => (starters ??= (async () => {
  const refused: RefusedPack[] = [];
  for (const starter of starterPackContents()) {
    const findings = scanPack(starter.content);
    if (findings.length) { const reason = refusalMessage(findings); console.error(`A shipped package was refused: ${starter.key}. ${reason}`); refused.push({ key: starter.key, name: starter.name, reason }); continue; }
    const [existing] = await query<PackRow>(`select * from pc_pack where key = $1`, [starter.key]);
    await saveVersion(null, { packId: existing?.id ?? null, key: starter.key, name: starter.name, description: starter.description, kind: 'starter', content: starter.content, notes: existing ? 'SupportSync’s built-in templates changed.' : 'Shipped with SupportSync.', source: 'Shipped with SupportSync' });
    if (existing && (existing.description !== starter.description || existing.name !== starter.name)) await query(`update pc_pack set name = $2, description = $3 where id = $1`, [existing.id, starter.name, starter.description]);
  }
  return refused;
})().catch((error) => { starters = null; throw error; }));

// ---------- Configuration size against guide limits ----------

export interface Limits { customFieldsPerRecordType: number; activeAutomations: number; activeWorkflows: number; roles: number }
/** Guide values, not hard blocks: nothing stops an agency going over. An Operator can change them. */
export const DEFAULT_LIMITS: Limits = { customFieldsPerRecordType: 100, activeAutomations: 50, activeWorkflows: 25, roles: 40 };
export const LIMIT_LABELS: Record<keyof Limits, string> = { customFieldsPerRecordType: 'Custom fields on one record type', activeAutomations: 'Automation rules switched on', activeWorkflows: 'Published workflows', roles: 'Roles' };

export async function getLimits(): Promise<Limits> {
  const [row] = await query<{ value: Partial<Limits> }>(`select value from pc_pack_setting where key = 'limits'`);
  return { ...DEFAULT_LIMITS, ...(row?.value ?? {}) };
}

export async function saveLimits(operator: Operator, patch: Partial<Limits>): Promise<Limits> {
  const before = await getLimits(); const next = { ...before, ...patch };
  await query(`insert into pc_pack_setting (key, value, updated_at, updated_by) values ('limits', $1, $2, $3) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`, [JSON.stringify(next), now(), operator.user.id]);
  await consoleAudit(operator, { action: 'pack.limits', area: 'packs', summary: 'Changed the configuration guide limits.', before, after: next });
  return next;
}

export async function agencyConfiguration(operator: Operator, agencyId: string) {
  assertAgencyScope(operator, agencyId);
  const agency = await loadAgency(agencyId);
  await ensureWorkflowTables();
  const limits = await getLimits();
  const [perType, counts, installs] = await Promise.all([
    query<{ object: string; n: number }>(`select object, count(*)::int as n from custom_field where agency_id = $1 and active group by object order by n desc`, [agencyId]),
    query<Record<string, number>>(
      `select (select count(*)::int from custom_field where agency_id = $1 and active) as custom_fields,
              (select count(*)::int from picklist_override where agency_id = $1) as picklists,
              (select count(*)::int from object_override where agency_id = $1) as record_types,
              (select count(*)::int from saved_view where agency_id = $1 and user_id is null) as saved_views,
              (select count(*)::int from role where agency_id = $1) as roles,
              (select count(*)::int from wf_definition where agency_id = $1 and status = 'active' and published_version is not null) as workflows,
              (select count(*)::int from auto_rule where agency_id = $1 and deleted_at is null) as automation_rules,
              (select count(*)::int from auto_rule where agency_id = $1 and deleted_at is null and enabled) as active_automations`, [agencyId]),
    listInstalls(operator, { agencyId }),
  ]);
  const c = counts[0]!;
  const top = perType[0];
  const usage = [
    { key: 'customFieldsPerRecordType', label: LIMIT_LABELS.customFieldsPerRecordType, used: top?.n ?? 0, limit: limits.customFieldsPerRecordType, detail: top ? `Most on ${getObject(top.object)?.plural ?? top.object}. ${c.custom_fields} custom fields total, on ${perType.length} of ${allObjects().length} record types.` : 'No custom fields yet.' },
    { key: 'activeAutomations', label: LIMIT_LABELS.activeAutomations, used: c.active_automations ?? 0, limit: limits.activeAutomations, detail: `${c.automation_rules} rules in all.` },
    { key: 'activeWorkflows', label: LIMIT_LABELS.activeWorkflows, used: c.workflows ?? 0, limit: limits.activeWorkflows, detail: null },
    { key: 'roles', label: LIMIT_LABELS.roles, used: c.roles ?? 0, limit: limits.roles, detail: null },
  ].map((u) => ({ ...u, over: u.used > u.limit }));
  return {
    agency: { id: agency.id, name: agency.name, kind: platformInfo(agency).kind },
    usage, limitsAreGuides: true,
    counts: [
      { label: SECTION_LABELS.picklists, count: c.picklists }, { label: SECTION_LABELS.custom_fields, count: c.custom_fields }, { label: SECTION_LABELS.record_types, count: c.record_types },
      { label: SECTION_LABELS.saved_views, count: c.saved_views }, { label: SECTION_LABELS.roles, count: c.roles }, { label: SECTION_LABELS.workflows, count: c.workflows }, { label: SECTION_LABELS.automation_rules, count: c.automation_rules },
    ],
    customFieldsByRecordType: perType.map((p) => ({ object: p.object, label: getObject(p.object)?.plural ?? p.object, count: p.n, over: p.n > limits.customFieldsPerRecordType })),
    installs,
  };
}
