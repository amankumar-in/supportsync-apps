// What SupportSync does to keep the shared lists and official links current for every agency: each job once, with who does it, a backup, its due date and who did it last.
// A list that loads marks its job done by itself. The key to SAM.gov is sealed, is never shown again and is never written to a log. Precedent: PagerDuty schedules (one owner, one backup) and Vanta's recurring tasks.
import '@fastify/multipart';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { across } from '../../db/scope.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, fieldError, forbidden, logFailure } from '../../lib/errors.js';
import { every } from '../../lib/jobs.js';
import { openText, sealText } from '../../lib/seal.js';
import { usDay } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { assertClean, checkFileType, cleanName, discard, receive } from '../documents/storage.js';
import { button, mailIn } from '../messaging/mail.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { listsInUse } from '../workforce/exclusions/flag.js';
import { ListProblem, LIST_TITLE, SOURCES, type ListFile, type Source } from '../workforce/exclusions/lists.js';
import { accountReminderDue, KEY_DAYS, KEY_REPLACE_AFTER, keyReminderDue } from '../workforce/exclusions/rules.js';
import { getOig, getSam, PAGES } from '../workforce/exclusions/sources.js';
import { currentVersions, listTrouble, takeList, type StoredVersion } from '../workforce/exclusions/store.js';
import { CATALOG } from '../workforce/lookups/catalog.js';
import { consoleAudit, requireOperator, type Operator } from './access.js';
import { requireConfirmed } from './confirm.js';

registerDdl(
  `create table if not exists exclusion_source (source text primary key, is_on boolean not null, key_sealed text, key_end text, key_made_on date, account_ends_on date, tested_at timestamptz, last_tried_at timestamptz, last_ok_at timestamptz, problem text, changed_by_name text, changed_at timestamptz)`,
  `create table if not exists upkeep_job (key text primary key, owner_id text, backup_id text, due_on date, last_done_on date, last_done_by text, reminded_on date)`,
);
const today = () => dayIn(DEFAULT_ZONE);

// ---------- The sources ----------
interface SourceRow { source: Source; is_on: boolean; key_sealed: string | null; key_end: string | null; key_made_on: string | null; account_ends_on: string | null; tested_at: Date | null; last_tried_at: Date | null; last_ok_at: Date | null; problem: string | null }
/** OIG needs no key, so it is on. SAM.gov starts by hand. The state offers no connection for its list. */
const START: Record<Source, boolean> = { oig: true, sam: false, medical: false };
async function sources(): Promise<Record<Source, SourceRow>> {
  const rows = await query<SourceRow>(`select source, is_on, key_sealed, key_end, key_made_on::text, account_ends_on::text, tested_at, last_tried_at, last_ok_at, problem from exclusion_source`);
  return Object.fromEntries(SOURCES.map((s) => [s, rows.find((r) => r.source === s) ?? { source: s, is_on: START[s], key_sealed: null, key_end: null, key_made_on: null, account_ends_on: null, tested_at: null, last_tried_at: null, last_ok_at: null, problem: null }])) as Record<Source, SourceRow>;
}
type Values = Partial<Omit<SourceRow, 'source' | 'last_tried_at' | 'last_ok_at' | 'tested_at'> & { last_tried_at: Date; last_ok_at: Date; tested_at: Date | null; changed_by_name: string; changed_at: Date }>;
async function setSource(source: Source, values: Values): Promise<void> {
  const all = { is_on: values.is_on ?? START[source], ...values }; const keys = Object.keys(all); const changed = Object.keys(values); // Names from the type above, never from a request.
  await query(`insert into exclusion_source (source, ${keys.join(', ')}) values ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}) on conflict (source) do update set ${changed.map((k) => `${k} = excluded.${k}`).join(', ')}`, [source, ...Object.values(all)]);
}
const automatic = (s: SourceRow): boolean => s.is_on && (s.source === 'oig' || (s.source === 'sam' && Boolean(s.key_sealed) && Boolean(s.tested_at) && (!s.key_made_on || addDays(s.key_made_on, KEY_DAYS) > today())));

// ---------- The jobs ----------
export interface Job { key: string; title: string; every: number | null; link: string | null; owner_id: string | null; backup_id: string | null; due_on: string | null; last_done_on: string | null; last_done_by: string | null; /** Loading the file marks it done. */ list: Source | null; /** Setting the key or the date marks it done. */ sets: 'key' | 'account' | null; missed: string; late: boolean }
interface JobRow { key: string; owner_id: string | null; backup_id: string | null; due_on: string | null; last_done_on: string | null; last_done_by: string | null; reminded_on: string | null }
const ACCOUNT = 'https://sam.gov/workspace/profile/workspace';
type Plan = Pick<Job, 'key' | 'title' | 'every' | 'link' | 'missed'> & { list?: Source; sets?: 'key' | 'account'; due?: string | null };
function plans(s: Record<Source, SourceRow>, v: Partial<Record<Source, StoredVersion>>): Plan[] {
  const out: Plan[] = []; const day = (x: StoredVersion | undefined) => (x ? dayIn(DEFAULT_ZONE, new Date(x.importedAt)) : null); const samAuto = automatic(s.sam);
  if (!automatic(s.oig) || s.oig.problem || listTrouble('oig', v.oig)) out.push({ key: 'oig_file', title: 'Load the newest OIG list', every: null, link: PAGES.oig, list: 'oig', missed: 'OIG shows “Couldn’t check” for every agency once our copy is too old.', due: today() });
  if (!samAuto) out.push({ key: 'sam_file', title: 'Load the newest SAM.gov list', every: 7, link: PAGES.sam, list: 'sam', missed: 'SAM.gov shows “Couldn’t check” for every agency once our copy is too old.', due: v.sam ? addDays(day(v.sam)!, 7) : today() });
  else if (s.sam.problem || listTrouble('sam', v.sam)) out.push({ key: 'sam_file', title: 'Load the newest SAM.gov list', every: null, link: PAGES.sam, list: 'sam', missed: 'SAM.gov shows “Couldn’t check” for every agency once our copy is too old.', due: today() });
  out.push({ key: 'medical_file', title: 'Load the newest Medi-Cal list', every: 30, link: PAGES.medical, list: 'medical', missed: 'Medi-Cal shows “Couldn’t check” for every agency once our copy is too old.', due: v.medical ? addDays(day(v.medical)!, 30) : today() });
  if (s.sam.key_sealed) out.push({ key: 'sam_key', title: 'Replace the SAM.gov key and password', every: KEY_REPLACE_AFTER, link: ACCOUNT, sets: 'key', missed: `The key stops after ${KEY_DAYS} days, and the automatic download with it.`, due: s.sam.key_made_on ? addDays(s.sam.key_made_on, KEY_REPLACE_AFTER) : today() });
  if (s.sam.key_sealed) out.push({ key: 'sam_account', title: 'Renew the SAM.gov system account', every: 365, link: ACCOUNT, sets: 'account', missed: 'The account ends, and the automatic download with it.', due: s.sam.account_ends_on ? addDays(s.sam.account_ends_on, -60) : today() });
  out.push({ key: 'credential_links', title: 'Check the links and steps of the official credential sites', every: 90, link: null, missed: 'HR lands on a broken page or follows the wrong steps.' });
  return out;
}
export async function jobs(): Promise<Job[]> {
  const [s, v, rows] = await Promise.all([sources(), currentVersions(), query<JobRow>(`select key, owner_id, backup_id, due_on::text, last_done_on::text, last_done_by, reminded_on::text from upkeep_job`)]);
  return plans(s, v).map((p) => { const r = rows.find((x) => x.key === p.key); const due = p.due !== undefined ? p.due : r?.due_on ?? today(); return { key: p.key, title: p.title, every: p.every, link: p.link, missed: p.missed, list: p.list ?? null, sets: p.sets ?? null, owner_id: r?.owner_id ?? null, backup_id: r?.backup_id ?? null, due_on: due, last_done_on: r?.last_done_on ?? null, last_done_by: r?.last_done_by ?? null, late: due !== null && due < today() }; }).sort((a, b) => String(a.due_on).localeCompare(String(b.due_on)));
}
const markDone = (key: string, by: string, next: string | null) => query(`insert into upkeep_job (key, last_done_on, last_done_by, due_on) values ($1,$2,$3,$4) on conflict (key) do update set last_done_on = excluded.last_done_on, last_done_by = excluded.last_done_by, due_on = excluded.due_on, reminded_on = null`, [key, today(), by, next]);

// ---------- Loading ----------
/** A file that somebody brought, or that came by itself. The newest good one stays in use when it cannot be read. */
async function load(source: Source, file: ListFile, by: { name: string; automatic: boolean }): Promise<StoredVersion> {
  const v = await takeList(source, file, by); await setSource(source, { last_ok_at: now(), problem: null }); await markDone(`${source}_file`, by.name, null); return v;
}
/** Once a day for each source with a connection. A failure is kept as a problem, which becomes a job and an alert. */
export async function refreshLists(force = false, get: typeof fetch = fetch): Promise<void> {
  if (!(await listsInUse())) return;
  for (const source of ['oig', 'sam'] as const) await across('jobs', async () => {
    const s = (await sources())[source]; if (!automatic(s)) return; if (!force && s.last_tried_at && now().getTime() - s.last_tried_at.getTime() < 20 * 3600_000) return;
    await setSource(source, { last_tried_at: now() });
    try {
      const v = (await currentVersions())[source]; const key = source === 'sam' ? openText('source-key', 'sam', s.key_sealed!) : null; if (source === 'sam' && !key) throw new ListProblem('The SAM.gov key could not be opened. Enter it again.');
      const file = source === 'oig' ? await getOig(v?.lastModified ?? null, get) : await getSam(key!, now(), v?.downloadName ?? null, get);
      if (file) await load(source, file, { name: 'SupportSync', automatic: true }); else await setSource(source, { last_ok_at: now(), problem: null });
    } catch (e) {
      // The same file again is no problem: the site only gave it a new date.
      if (e instanceof ListProblem && /already in use/.test(e.message)) { await setSource(source, { last_ok_at: now(), problem: null }); return; }
      if (!(e instanceof ListProblem)) logFailure(`Loading the ${LIST_TITLE[source]} list`)(e); await setSource(source, { problem: e instanceof ListProblem ? e.message : 'The list could not be loaded.' });
    }
  });
}
every(() => refreshLists(), 60 * 60_000);

// ---------- Reminders ----------
interface Finding { key: string; agency: null; severity: 1 | 2 | 3; title: string; n: number; assignee: string | null }
/** What System health shows until it is settled: a list that no agency can be checked against, and a job that is late. */
export async function upkeepFindings(): Promise<Finding[]> {
  if (!(await listsInUse())) return []; const [all, v, s] = await Promise.all([jobs(), currentVersions(), sources()]); const owner = (key: string) => all.find((j) => j.key === key)?.owner_id ?? null;
  return [
    ...SOURCES.flatMap((x): Finding[] => { const trouble = listTrouble(x, v[x]); return trouble ? [{ key: `exclusion_list:${x}`, agency: null, severity: 1, title: `The ${LIST_TITLE[x]} list can’t be checked for any agency: ${trouble.toLowerCase()}`, n: 1, assignee: owner(`${x}_file`) }] : s[x].problem && s[x].is_on ? [{ key: `exclusion_download:${x}`, agency: null, severity: 2, title: `The ${LIST_TITLE[x]} list did not download`, n: 1, assignee: owner(`${x}_file`) }] : []; }),
    ...all.filter((j) => j.late && !(j.list && listTrouble(j.list, v[j.list]))).map((j): Finding => ({ key: `upkeep:${j.key}`, agency: null, severity: 3, title: `Upkeep is late: ${j.title}`, n: 1, assignee: j.owner_id })),
  ];
}
async function mailOperators(ids: string[], title: string, text: string): Promise<void> {
  const [company] = await query<{ id: string }>(`select id from agency where settings->'platform'->>'company' = 'true' limit 1`); if (!company || !ids.length) return; const { queueOutbox } = await import('../scheduling/tables.js');
  for (const p of await query<{ email: string }>(`select u.email from platform_admin a join "user" u on u.id = a.user_id where a.user_id = any($1::text[])`, [ids])) await queueOutbox({ agencyId: company.id, channel: 'email', to: p.email, kind: 'operator_alert', meta: { staff: true }, at: now(), subject: `SupportSync upkeep: ${title}`, body: mailIn('en', title, text, button('Open Upkeep', `${publicBaseUrl()}/console/upkeep`)) });
}
/** The person hears on the day a job is due and then every three days, the backup too once it is late. The SAM.gov account is told weekly from 60 days before its end. */
export async function remindUpkeep(): Promise<void> {
  if (!(await listsInUse())) return;
  await across('jobs', async () => {
    const day = today(); const s = (await sources()).sam; const reminded = new Map((await query<{ key: string; on: string | null }>(`select key, reminded_on::text as on from upkeep_job`)).map((r) => [r.key, r.on]));
    for (const j of await jobs()) {
      if (!j.due_on || j.due_on > day || reminded.get(j.key) === day) continue; const late = Math.round((Date.parse(day) - Date.parse(j.due_on)) / 864e5);
      const say = j.key === 'sam_key' && s.key_made_on ? keyReminderDue(s.key_made_on, day) : j.key === 'sam_account' && s.account_ends_on ? accountReminderDue(s.account_ends_on, day) : late % 3 === 0; if (!say) continue;
      await mailOperators([...new Set([j.owner_id, late > 0 ? j.backup_id : null].filter((x): x is string => Boolean(x)))], j.title, late > 0 ? `This was due on ${usDay(j.due_on)}. ${j.missed}` : `This is due today. ${j.missed}`);
      await query(`insert into upkeep_job (key, due_on, reminded_on) values ($1,$2,$3) on conflict (key) do update set reminded_on = excluded.reminded_on`, [j.key, j.due_on, day]);
    }
  });
}
every(remindUpkeep, 60 * 60_000);

// ---------- The page ----------
const LINKS = [...new Map(CATALOG.flatMap((i) => i.links.map((l) => [l.url, l.label === 'Open the state license search' ? 'State license search' : l.label.replace(/^Open (the )?/, '').replace(/^./, (c) => c.toUpperCase())] as const))).entries()];
export async function upkeepPage() {
  const [all, v, s, owners, changed] = await Promise.all([jobs(), currentVersions(), sources(), query<{ value: string; label: string }>(`select a.user_id as value, u.name as label from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where o.scope_agency_id is null and (o.ends_on is null or o.ends_on >= $1) order by u.name`, [today()]), query<{ url: string; new_url: string; changed_by_name: string; changed_at: Date }>(`select url, new_url, changed_by_name, changed_at from credential_link`)]);
  return {
    today: today(), in_use: await listsInUse(), jobs: all, owners,
    lists: SOURCES.map((x) => { const at = v[x]; const r = s[x]; return { list: x, title: LIST_TITLE[x], trouble: listTrouble(x, at), source_date: at ? dayIn(DEFAULT_ZONE, new Date(at.sourceDate)) : null, records: at?.records ?? null, file: at?.downloadName ?? null, loaded_at: at?.importedAt ?? null, loaded_by: at?.importedBy ?? null, connection: x !== 'medical', automatic: automatic(r), is_on: r.is_on, problem: r.problem, tried_at: r.last_tried_at }; }),
    sam: { key_end: s.sam.key_end, key_made_on: s.sam.key_made_on, account_ends_on: s.sam.account_ends_on, tested_at: s.sam.tested_at },
    links: LINKS.map(([url, label]) => { const c = changed.find((x) => x.url === url); return { url, label, used: CATALOG.filter((i) => i.links.some((l) => l.url === url)).length, new_url: c?.new_url ?? null, by: c?.changed_by_name ?? null, at: c?.changed_at ?? null }; }),
  };
}

type P = { Params: Record<string, string> }; const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'); const sourceKey = z.enum(SOURCES as [string, ...string[]]).transform((x) => x as Source);
const plain = async <T>(run: () => Promise<T>): Promise<T> => { try { return await run(); } catch (e) { if (e instanceof ListProblem) throw badRequest(e.message); throw e; } };
export async function upkeepRoutes(app: FastifyInstance): Promise<void> {
  // The lists and the key belong to every agency, so an Operator of one agency has no part in them.
  const may = async (request: FastifyRequest): Promise<Operator> => { const o = await requireOperator(request, 'operations.manage'); if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); return o; };
  app.get('/api/console/upkeep', async (request) => { await may(request); return upkeepPage(); });
  app.post<P>('/api/console/upkeep/lists/:source', async (request) => {
    const o = await may(request); const source = sourceKey.parse(request.params.source); const part = await request.file({ limits: { files: 1, fileSize: 80 * 1024 * 1024 } }); if (!part) throw badRequest('Choose the file.'); const got = await receive(part.file);
    try {
      if (got.truncated) throw badRequest('The file is larger than 80 MB.'); if (!got.size) throw badRequest('This file is empty.'); const fileName = cleanName(part.filename);
      // SAM.gov sends its list as a ZIP, which nobody else may upload.
      if (!(/\.zip$/i.test(fileName) && got.head[0] === 0x50 && got.head[1] === 0x4b)) checkFileType(fileName, got.head); await assertClean(got);
      const v = await plain(async () => load(source, { bytes: await readFile(got.tmpPath), fileName }, { name: o.user.name, automatic: false }));
      await consoleAudit(o, { action: 'upkeep.load_list', area: 'operations', target: source, summary: `Loaded the ${LIST_TITLE[source]} list ${v.fileName} with ${v.records.toLocaleString('en-US')} records.`, after: { file: v.fileName, records: v.records, fingerprint: v.fingerprint } }); return { records: v.records };
    } finally { await discard(got); }
  });
  app.post<P>('/api/console/upkeep/lists/:source/automatic', async (request) => {
    const o = await may(request); const source = sourceKey.parse(request.params.source); const { on } = z.object({ on: z.boolean() }).parse(request.body); if (source === 'medical') throw badRequest('The state has no connection for this list.');
    const s = (await sources())[source]; if (on && source === 'sam' && !(s.key_sealed && s.tested_at)) throw badRequest('Add the SAM.gov key first.');
    await setSource(source, { is_on: on, changed_by_name: o.user.name, changed_at: now(), ...(on ? {} : { problem: null }) }); await consoleAudit(o, { action: 'upkeep.automatic', area: 'operations', target: source, summary: `${on ? 'Turned on' : 'Turned off'} the automatic download of the ${LIST_TITLE[source]} list.`, before: { on: s.is_on }, after: { on } }); return { saved: true };
  });
  app.post('/api/console/upkeep/sam-key', async (request) => {
    const o = await may(request); await requireConfirmed(request, o); const i = z.object({ key: z.string().trim().min(10, 'Key is required.').max(200), made_on: day, account_ends_on: day }).parse(request.body);
    if (i.made_on > today()) throw fieldError('made_on', 'That date hasn’t happened yet.'); if (addDays(i.made_on, KEY_DAYS) <= today()) throw fieldError('made_on', `A key stops after ${KEY_DAYS} days. Make a new one.`); if (i.account_ends_on <= today()) throw fieldError('account_ends_on', 'That date has passed.');
    // Tried first: a key that does not work is never kept, and the one in use stays.
    /* Always asked for a file, also when today's is loaded: that is what tries the key. */ const file = await plain(() => getSam(i.key, now(), null)); if (file) await plain(() => load('sam', file, { name: 'SupportSync', automatic: true })).catch((e) => { if (!(e instanceof Error && /already in use/.test(e.message))) throw e; });
    await setSource('sam', { is_on: true, key_sealed: sealText('source-key', 'sam', i.key), key_end: i.key.slice(-4), key_made_on: i.made_on, account_ends_on: i.account_ends_on, tested_at: now(), last_tried_at: now(), last_ok_at: now(), problem: null, changed_by_name: o.user.name, changed_at: now() });
    await markDone('sam_key', o.user.name, null); await consoleAudit(o, { action: 'upkeep.sam_key', area: 'operations', target: 'sam', summary: `Saved a new SAM.gov key ending in ${i.key.slice(-4)}. The list now downloads by itself.` }); return { saved: true };
  });
  app.post('/api/console/upkeep/sam-account', async (request) => {
    const o = await may(request); const i = z.object({ account_ends_on: day }).parse(request.body); if (i.account_ends_on <= today()) throw fieldError('account_ends_on', 'That date has passed.');
    await setSource('sam', { account_ends_on: i.account_ends_on, changed_by_name: o.user.name, changed_at: now() }); await markDone('sam_account', o.user.name, null); await consoleAudit(o, { action: 'upkeep.sam_account', area: 'operations', target: 'sam', summary: `The SAM.gov system account now ends on ${usDay(i.account_ends_on)}.` }); return { saved: true };
  });
  app.post<P>('/api/console/upkeep/jobs/:key', async (request) => {
    const o = await may(request); const i = z.object({ owner_id: z.string().max(80).nullable(), backup_id: z.string().max(80).nullable() }).parse(request.body); const j = (await jobs()).find((x) => x.key === request.params.key); if (!j) throw badRequest('This job is not open any more.');
    if (i.owner_id && i.owner_id === i.backup_id) throw fieldError('backup_id', 'Choose somebody else as backup.'); for (const id of [i.owner_id, i.backup_id]) if (id && !(await query(`select 1 from platform_admin where user_id = $1`, [id])).length) throw badRequest('Choose an Operator.');
    await query(`insert into upkeep_job (key, owner_id, backup_id, due_on) values ($1,$2,$3,$4) on conflict (key) do update set owner_id = excluded.owner_id, backup_id = excluded.backup_id`, [j.key, i.owner_id, i.backup_id, j.due_on]); await consoleAudit(o, { action: 'upkeep.assign', area: 'operations', target: j.key, summary: `Changed who does “${j.title}”.`, before: { owner: j.owner_id, backup: j.backup_id }, after: { owner: i.owner_id, backup: i.backup_id } }); return { saved: true };
  });
  app.post<P>('/api/console/upkeep/jobs/:key/done', async (request) => {
    const o = await may(request); const j = (await jobs()).find((x) => x.key === request.params.key); if (!j) throw badRequest('This job is not open any more.'); if (j.list) throw badRequest('Load the file. That marks the job done.'); if (j.sets) throw badRequest(j.sets === 'key' ? 'Enter the new key. That marks the job done.' : 'Enter the new end date. That marks the job done.');
    await markDone(j.key, o.user.name, j.every ? addDays(today(), j.every) : null); await consoleAudit(o, { action: 'upkeep.done', area: 'operations', target: j.key, summary: `Did “${j.title}”.` }); return { saved: true };
  });
  app.post('/api/console/upkeep/links', async (request) => {
    const o = await may(request); const i = z.object({ url: z.string().max(500), new_url: z.url({ protocol: /^https$/, error: 'Enter an address that starts with https://.' }).max(500).nullable() }).parse(request.body); if (!LINKS.some(([u]) => u === i.url)) throw badRequest('Choose a link.');
    const [was] = await query<{ new_url: string }>(`select new_url from credential_link where url = $1`, [i.url]); if (!i.new_url || i.new_url === i.url) await query(`delete from credential_link where url = $1`, [i.url]); else await query(`insert into credential_link (url, new_url, changed_by_name, changed_at) values ($1,$2,$3,$4) on conflict (url) do update set new_url = excluded.new_url, changed_by_name = excluded.changed_by_name, changed_at = excluded.changed_at`, [i.url, i.new_url, o.user.name, now()]);
    await consoleAudit(o, { action: 'upkeep.link', area: 'operations', target: i.url, summary: 'Changed the address of an official credential site.', before: { url: was?.new_url ?? i.url }, after: { url: i.new_url ?? i.url } }); return { saved: true };
  });
}
