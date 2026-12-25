// A form that anybody may fill in: from a link, a printed code or inside the agency's own website. Whoever sends it is not known yet, so it says who they are, and the
// answers wait until a person on staff has found the member they belong to. Nothing of the agency's records is shown, looked up or confirmed to a visitor.
// Precedents: Jotform and REDCap (public survey link), Phreesia and IntakeQ (answers wait for a match before they join a chart).
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { newChallenge, passChallenge, type Challenge } from '../../lib/challenge.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, conflict, fieldError, HttpError, notFound, logFailure } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, lookupSearch, type LookupOption } from '../../platform/engine.js';
import { chosenMember, findBeyond } from '../../platform/lookup-purposes.js';
import { closeTask, createTask, sysUpdate, todayOf } from '../clinical/common.js';
import { cleanAnswers, formFor, publishedForm, saveFor, startResponse, type FillRow, writtenIn } from '../clinical/forms.js';
import { allFields, asLang, buildPrintPayload, evaluateForm, isSignature, tr, type Answers, type FormDefinition, type Lang } from '../clinical/forms-eval.js';
import { systemCtx } from '../workflow/store.js';
import { formSettings, themeOf } from './governance.js';
import { rulesOf } from './rules.js';

registerDdl(
  // The address under which a form is open to everybody. It keeps its token when it is turned off, so that a printed code works again later.
  `create table if not exists form_open (form_id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, token text not null unique, active boolean not null default true, challenge boolean not null default true, notice_url text, owner_id text not null, opened_by text not null, opened_at timestamptz not null)`,
  // What came in and belongs to nobody yet.
  `create table if not exists form_entry (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, form_id uuid not null, form_version_id uuid not null, form_name text not null, language text not null, first_name text not null, last_name text not null, date_of_birth date not null, phone text, email text, relation text, sent_by text, answers jsonb not null, status text not null default 'new', member_id uuid, response_id uuid, reason text, received_at timestamptz not null, decided_by text, decided_at timestamptz)`,
  `create index if not exists form_entry_new on form_entry (agency_id, status, received_at)`,
);

interface OpenRow { form_id: string; agency_id: string; token: string; active: boolean; challenge: boolean; notice_url: string | null; owner_id: string; opened_by: string; opened_at: string }
interface EntryRow { id: string; form_id: string; form_version_id: string; form_name: string; language: string; first_name: string; last_name: string; date_of_birth: string; phone: string | null; email: string | null; sent_by: string | null; relation: string | null; answers: Answers; status: 'new' | 'filed' | 'discarded'; member_id: string | null; response_id: string | null; reason: string | null; received_at: string; decided_by: string | null; decided_at: string | null }
const ENTRY = `id, form_id, form_version_id, form_name, language, first_name, last_name, date_of_birth::text as date_of_birth, phone, email, sent_by, relation, answers, status, member_id, response_id, reason, received_at, decided_by, decided_at`;
const taskOf = (id: string) => `form_entry:${id}`;

/** What keeps a form from being open to everybody, or null. */
async function keptClosed(ctx: Ctx, formId: string): Promise<string | null> {
  const { form, definition } = await publishedForm(ctx, formId);
  if (form.status === 'retired') return 'This form is retired.';
  if (form.category === 'note_template') return 'A note template is for staff only.';
  if (form.license_confirm_needed && !form.license_confirmed_at) return 'Confirm the license of this form first.';
  if (form.program_id) {
    const [p] = await query<{ tag: string | null }>(`select record_tag as tag from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, form.program_id]);
    if (p?.tag) return 'This form belongs to a restricted program. Send it to a member with a private link.';
  }
  const file = allFields(definition).find((f) => f.type === 'file');
  if (file) return `“${tr(file.label, 'en')}” asks for a file, and strangers cannot send files. Remove the question or send the form with a private link.`;
  return null;
}

/** How a form is open to everybody, for the builder. */
export async function openState(ctx: Ctx, formId: string) {
  const [row] = await query<OpenRow>(`select * from form_open where agency_id = $1 and form_id = $2`, [ctx.agency.id, formId]);
  const problem = await keptClosed(ctx, formId).catch((e) => (e instanceof HttpError ? e.message : Promise.reject(e)));
  return { token: row?.token ?? null, active: row?.active ?? false, challenge: row?.challenge ?? true, notice_url: row?.notice_url ?? null, owner_id: row?.owner_id ?? null, problem };
}

defineAction({
  name: 'open_form_to_public', title: 'Open a form to everybody', effect: 'final', permission: ['forms.publish'], description: 'Turns the public address of a published form on or off. Anybody with the address can then send it in; the answers wait until staff match them to a member.',
  input: z.object({
    form_id: z.uuid().describe('The form.'), on: z.boolean().describe('True to open it, false to close it.'), challenge: z.boolean().default(true).describe('A check in the visitor’s browser that keeps out automated entries.'),
    owner_id: z.string().max(80).describe('The staff member who gets the task to match each one.'),
    notice_url: z.union([z.literal(''), z.url('Enter a full web address.').max(500).refine((v) => v.startsWith('https://'), 'The notice must start with https://.')]).nullable().default(null).describe('Address of the agency’s privacy notice.'),
  }),
  run: async (ctx, i) => {
    const form = await getRecord(ctx, 'form_definition', i.form_id);
    const problem = i.on ? await keptClosed(ctx, i.form_id) : null; if (problem) throw badRequest(problem);
    const [owner] = await query<{ ok: boolean }>(`select 'intake.mailbox' = any(r.permissions) as ok from staff_account m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, i.owner_id]);
    if (!owner) throw fieldError('owner_id', 'Choose a staff member.');
    if (!owner.ok) throw fieldError('owner_id', 'This person’s role does not read the intake mailbox, so they could not open what comes in.');
    await query(`insert into form_open (form_id, agency_id, token, active, challenge, notice_url, owner_id, opened_by, opened_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      on conflict (form_id) do update set active = $4, challenge = $5, notice_url = $6, owner_id = $7, opened_by = $8, opened_at = $9`, [i.form_id, ctx.agency.id, randomBytes(24).toString('base64url'), i.on, i.challenge, i.notice_url || null, i.owner_id, ctx.user.id, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'form_definition', recordId: i.form_id, recordLabel: String(form.name), summary: i.on ? 'Opened the form to everybody' : 'Closed the form’s public address', ip: ctx.ip, userAgent: ctx.userAgent });
    return openState(ctx, i.form_id);
  },
});

// ---------- The visitor ----------
const gone = () => new HttpError(410, 'form_closed', 'This form is not open now.');
async function openForm(token: string) {
  if (!/^[A-Za-z0-9_-]{30,60}$/.test(token)) throw notFound('Form');
  const [row] = await query<OpenRow>(`select * from form_open where token = $1`, [token]);
  if (!row) throw notFound('Form');
  enterAgency(row.agency_id);
  if (!row.active) throw gone();
  const ctx = await systemCtx(row.agency_id);
  if (ctx.agency.status !== 'active' || (await keptClosed(ctx, row.form_id))) throw gone();
  const published = await publishedForm(ctx, row.form_id); const rules = rulesOf(published.form); const today = todayOf(ctx);
  if ((rules.opensOn && today < rules.opensOn) || (rules.closesOn && today > rules.closesOn)) throw gone();
  return { row, ctx, ...published, rules };
}
/** The form without anything of an agency's own workings, as a visitor gets it. */
export async function showOpen(token: string, wanted: string | undefined) {
  const { row, ctx, definition, rules } = await openForm(token);
  const lang: Lang = definition.languages.includes(asLang(wanted)) ? asLang(wanted) : 'en';
  const view = formFor({ language: lang, answers: {}, history: [], carried: null, link_expires_at: '' } as unknown as FillRow, definition);
  return { title: view.title, language: lang, definition: view.definition, answers: view.answers, agency: ctx.agency.name, theme: themeOf(formSettings(ctx.agency.settings as Record<string, unknown>), rules), noticeUrl: row.notice_url, challenge: row.challenge ? newChallenge(token) as Challenge : null };
}
export const openDefinition = async (token: string) => { const { row, definition } = await openForm(token); return { agencyId: row.agency_id, def: definition }; };

export const whoInput = z.object({
  first_name: z.string().trim().min(1, 'First name is required.').max(100), last_name: z.string().trim().min(1, 'Last name is required.').max(100), date_of_birth: z.iso.date('Date of birth is required.'),
  phone: z.string().trim().max(30).default(''), email: z.union([z.literal(''), z.email('Enter an email address like name@example.com.').max(200)]).default(''),
  /** Somebody who fills it in for the person it is about. */
  sent_by: z.string().trim().max(200).default(''), relation: z.string().trim().max(100).default(''),
});
export async function sendOpen(token: string, body: { who: z.infer<typeof whoInput>; answers: Answers; language?: string; challenge?: unknown; website?: string }) {
  const { row, ctx, definition, versionId } = await openForm(token);
  // "website" is a field people never see. A robot that filled it in is told the same as everybody else.
  if (body.website) return { saved: true, submitted: true, closing: null, sign: null };
  const lang: Lang = definition.languages.includes(asLang(body.language)) ? asLang(body.language) : 'en'; const today = dayIn(ctx.agency.timezone, now());
  const digits = body.who.phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (body.who.phone && digits.length !== 10) throw fieldError('phone', 'Enter a 10-digit phone number.');
  if (!digits && !body.who.email) throw fieldError('phone', 'Enter a phone number or an email so we can reach you.');
  if (body.who.date_of_birth > today || body.who.date_of_birth < '1900-01-01') throw fieldError('date_of_birth', 'Enter a date of birth in the past.');
  const answers = cleanAnswers(definition, body.answers);
  const [y, rest] = [Number(today.slice(0, 4)) - Number(body.who.date_of_birth.slice(0, 4)), today.slice(5) < body.who.date_of_birth.slice(5)];
  const evaluation = evaluateForm(definition, answers, { ctx: { member: { age: rest ? y - 1 : y } }, today, lang });
  if (!evaluation.complete) { const e = new HttpError(400, 'invalid_input', 'Some answers need attention.'); Object.assign(e, { fields: evaluation.errors.map((x) => ({ path: x.field, message: x.message })) }); throw e; }
  if (row.challenge) await passChallenge(row.agency_id, token, body.challenge);
  const [entry] = await query<{ id: string }>(`insert into form_entry (agency_id, form_id, form_version_id, form_name, language, first_name, last_name, date_of_birth, phone, email, sent_by, relation, answers, received_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [row.agency_id, row.form_id, versionId, tr(definition.title), lang, body.who.first_name, body.who.last_name, body.who.date_of_birth, digits ? `+1${digits}` : null, body.who.email || null, body.who.sent_by || null, body.who.relation || null, JSON.stringify(answers), now()]);
  await audit({ agencyId: row.agency_id, userName: 'Visitor (public form)', action: 'create', object: 'form_definition', recordId: row.form_id, recordLabel: tr(definition.title), summary: 'A public form was sent in' });
  // Somebody in danger does not wait for a match: the same words that make a member's form urgent make this task urgent.
  const urgent = evaluation.alerts.some((a) => a.severity === 'critical') || evaluation.stop?.severity === 'critical';
  await createTask(ctx, { subject: urgent ? 'Urgent: match a form from the website to its member' : 'Match a form from the website to its member', short: 'Match the form to its member', priority: urgent ? 'urgent' : 'normal', type: 'review', due_date: today, assignee_id: row.owner_id, source: 'Public form', source_key: taskOf(entry!.id) });
  await (await import('../crisis/crisis.js')).heardForm(row.agency_id, { name: [body.who.first_name, body.who.last_name].join(' '), phone: digits ? `+1${digits}` : null, email: body.who.email || null, where: `Form on your website: ${tr(definition.title)}`, link: { open: 'Open forms from the website', to: '/forms?tab=received' }, staffId: row.owner_id }, evaluation, writtenIn(definition, answers), true).catch(logFailure('Safety check of a public form'));
  return { saved: true, submitted: true, closing: evaluation.closing, sign: null };
}

// ---------- Staff ----------
/** Whoever reads what came in before anybody knows whose it is, as with the intake mailbox. */
const mayRead = (ctx: Ctx) => { assertCan(ctx, 'intake.mailbox'); assertCan(ctx, 'form_response.view'); };
export async function listEntries(ctx: Ctx, status: EntryRow['status']) {
  mayRead(ctx);
  const entries = await query<EntryRow & { decider: string | null }>(`select ${ENTRY.split(', ').map((c) => (c.startsWith('date_of_birth') ? 'e.date_of_birth::text as date_of_birth' : `e.${c}`)).filter((c) => c !== 'e.answers').join(', ')}, u.name as decider from form_entry e left join "user" u on u.id = e.decided_by where e.agency_id = $1 and e.status = $2 order by e.received_at desc limit 300`, [ctx.agency.id, status]);
  const [n] = await query<{ waiting: number; open: boolean }>(`select (select count(*)::int from form_entry where agency_id = $1 and status = 'new') as waiting, exists (select 1 from form_open where agency_id = $1) as open`, [ctx.agency.id]);
  return { entries, waiting: n!.waiting, used: n!.open };
}
const entryOf = async (ctx: Ctx, id: string): Promise<EntryRow> => { mayRead(ctx); const [e] = await query<EntryRow>(`select ${ENTRY} from form_entry where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!e) throw notFound('Form'); return e; };

/** One that came in, with its answers in words and the members it could belong to. */
export async function showEntry(ctx: Ctx, id: string) {
  const entry = await entryOf(ctx, id);
  const [v] = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and id = $2`, [ctx.agency.id, entry.form_version_id]);
  if (!v) throw notFound('Form version');
  const def = v.definition; const lang = asLang(entry.language);
  const hidden = ctx.can('phi.sensitive') ? [] : allFields(def).filter((f) => f.sensitive && entry.answers[f.key] !== undefined).map((f) => f.key);
  const answers = Object.fromEntries(Object.entries(entry.answers).filter(([k]) => !hidden.includes(k.split('__')[0]!)));
  const matches = entry.status === 'new' ? await possible(ctx, entry) : [];
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'form_definition', recordId: entry.form_id, recordLabel: entry.form_name, summary: 'Read a public form that was sent in', ip: ctx.ip, userAgent: ctx.userAgent });
  return { entry: { ...entry, answers: undefined }, page: buildPrintPayload(def, evaluateForm(def, answers, { today: todayOf(ctx), lang }), { lang }), left_out: hidden.length, signature: allFields(def).some((f) => isSignature(f) && f.signer !== 'staff'), matches };
}
/** Same date of birth and last name, or same phone and first name. The person decides; nothing is filed by itself. */
async function possible(ctx: Ctx, e: EntryRow): Promise<LookupOption[]> {
  const mine = await lookupSearch(ctx, 'member', '', 10, [], false, { where: (p) => {
    const born = `t.date_of_birth = ${p(e.date_of_birth)}::date`; const last = `lower(t.last_name) = lower(${p(e.last_name)})`; const first = `lower(${p(e.first_name)}) in (lower(t.first_name), lower(coalesce(t.preferred_name, '')))`;
    return `((${born} and (${last} or ${first})) or (${last} and ${first})${e.phone ? ` or (right(regexp_replace(coalesce(t.phone, ''), '\\D', '', 'g'), 10) = ${p(e.phone.replace(/\D/g, '').slice(-10))} and (${first} or ${born}))` : ''})`;
  } });
  return [...mine, ...(await findBeyond(ctx, 'filing', `${e.last_name} ${e.date_of_birth}`, new Set(mine.map((m) => m.id))))];
}

defineAction({
  name: 'file_public_form', title: 'File a form from the website', effect: 'change', permission: ['intake.mailbox', 'form_response.view'], description: 'Puts a form that a visitor sent in on the record of the member it belongs to.',
  input: z.object({ entry_id: z.uuid().describe('The form that came in.'), member_id: z.uuid().describe('The member it is about.'), episode_id: z.uuid().nullable().default(null).describe('The case it belongs to, if any.') }),
  run: async (ctx, i) => {
    const entry = await entryOf(ctx, i.entry_id);
    if (entry.status !== 'new') throw conflict('Somebody already worked on this form.');
    await chosenMember(ctx, i.member_id, 'document', entry.id);
    if (i.episode_id) { const episode = await getRecord(ctx, 'episode', i.episode_id); if (episode.member_id !== i.member_id) throw fieldError('episode_id', 'This case belongs to another member.'); }
    // Taken first, so that two people cannot file the same one twice. Given back when it cannot be filed.
    const taken = await query(`update form_entry set status = 'filed', member_id = $3, decided_by = $4, decided_at = $5 where agency_id = $1 and id = $2 and status = 'new' returning id`, [ctx.agency.id, entry.id, i.member_id, ctx.user.id, now()]);
    if (!taken.length) throw conflict('Somebody already worked on this form.');
    try {
      const own: Ctx = { ...(await systemCtx(ctx.agency.id)), user: ctx.user, ip: ctx.ip, userAgent: ctx.userAgent };
      const started = await startResponse(own, { formId: entry.form_id, memberId: i.member_id, episodeId: i.episode_id, language: entry.language, fillSource: 'member' });
      const id = started.response.id as string; const [version] = await query<{ version: number; definition: FormDefinition }>(`select version, definition from o_form_version where agency_id = $1 and id = $2`, [ctx.agency.id, entry.form_version_id]);
      // On the version the person filled in, with their answers and nothing carried from another time.
      await sysUpdate(own, 'form_response', id, { form_version_id: entry.form_version_id, version: version!.version, carried: null, answers: {} });
      await query(`update form_entry set response_id = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, entry.id, id]);
      const [row] = await query<FillRow>(`select * from o_form_response where agency_id = $1 and id = $2`, [ctx.agency.id, id]);
      // The member's true age can ask for more than the visitor was asked. Then the answers are kept and staff complete the rest.
      const sent = await saveFor(row!, version!.definition, entry.answers, true, 'link').catch(async (e) => { if (!(e instanceof HttpError) || e.code !== 'invalid_input') throw e; await sysUpdate(own, 'form_response', id, { answers: entry.answers }); return { submitted: false }; });
      await closeTask(ctx, taskOf(entry.id));
      return { response_id: id, complete: sent.submitted };
    } catch (error) {
      const [now_] = await query<{ response_id: string | null }>(`select response_id from form_entry where agency_id = $1 and id = $2`, [ctx.agency.id, entry.id]);
      if (now_?.response_id) await query(`update o_form_response set deleted_at = $3 where agency_id = $1 and id = $2 and status = 'draft'`, [ctx.agency.id, now_.response_id, now()]);
      await query(`update form_entry set status = 'new', member_id = null, response_id = null, decided_by = null, decided_at = null where agency_id = $1 and id = $2`, [ctx.agency.id, entry.id]);
      throw error;
    }
  },
});
defineAction({
  name: 'discard_public_form', title: 'Discard a form from the website', effect: 'change', permission: ['intake.mailbox'], description: 'Sets aside a form that belongs to nobody the agency serves. It stays under Discarded with the reason and can be brought back.',
  input: z.object({ entry_id: z.uuid().describe('The form that came in.'), reason: z.string().trim().max(500).default('').describe('Why it is not filed. Needed unless it is brought back.'), bring_back: z.boolean().default(false).describe('True to put a discarded form back among those waiting.') }),
  run: async (ctx, i) => {
    const entry = await entryOf(ctx, i.entry_id);
    if (!i.bring_back && !i.reason) throw fieldError('reason', 'Reason is required.');
    const from = i.bring_back ? 'discarded' : 'new';
    const done = await query(`update form_entry set status = $4, reason = $5, decided_by = $6, decided_at = $7 where agency_id = $1 and id = $2 and status = $3 returning id`, [ctx.agency.id, entry.id, from, i.bring_back ? 'new' : 'discarded', i.bring_back ? null : i.reason, i.bring_back ? null : ctx.user.id, i.bring_back ? null : now()]);
    if (!done.length) throw conflict('Somebody already worked on this form.');
    if (!i.bring_back) await closeTask(ctx, taskOf(entry.id));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'form_definition', recordId: entry.form_id, recordLabel: entry.form_name, summary: i.bring_back ? 'Brought back a discarded public form' : 'Discarded a public form', ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true };
  },
});
