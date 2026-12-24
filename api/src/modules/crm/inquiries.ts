// Someone writes to the agency: through a web-to-lead form, a contact request or an online booking. One way in for all of them, with the
// same matching rule as the duplicate check, imports and the migration (`findDuplicates`). A person who already has an open lead gets one
// more entry on its timeline, not a second lead (precedent: HubSpot forms update the contact they recognize).
// Anybody can type anybody's name into a public form, so what is on file is never replaced: only empty fields are filled.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { notifyUsers } from '../scheduling/notify.js';

const blank = (value: unknown) => value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);

/** The record that is surely this person: the same email or phone together with the name, or the same name and date of birth.
 *  At a business the email decides: the same one is enough, and two different ones are two people, even with one name and one switchboard number. */
export async function knownPerson(ctx: Ctx, object: 'lead' | 'contact', values: Record<string, unknown>, how: { business?: boolean; closedToo?: boolean } = {}): Promise<string | null> {
  const { findDuplicates } = await import('../../routes/crm.js');
  const found = await findDuplicates(ctx, object, values);
  let sure = found.filter((c) => (how.business && c.reasons.includes('Same email')) || c.reasons.includes('Same name and date of birth') || (c.reasons.includes('Same or very similar name') && c.reasons.some((r) => r === 'Same email' || r === 'Same phone number')));
  if (how.business && !blank(values.email) && sure.length) {
    const other = await query<{ id: string }>(`select id from o_${object} where agency_id = $1 and id = any($2::uuid[]) and lower(email) <> lower($3)`, [ctx.agency.id, sure.map((c) => c.id), String(values.email)]);
    sure = sure.filter((c) => !other.some((o) => o.id === c.id));
  }
  if (object === 'contact') return sure[0]?.id ?? null;
  if (!sure.length) return null;
  const open = await query<{ id: string }>(`select id from o_lead where agency_id = $1 and id = any($2::uuid[]) and not (result in ('won', 'lost') and not $3) and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, sure.map((c) => c.id), how.closedToo === true]);
  return open[0]?.id ?? null;
}

/** The facts that the record does not have yet. What is on file is never replaced, and an agreement to be texted only counts for the number it was given with. */
export async function onlyMissing(onFile: Record<string, unknown>, facts: Record<string, unknown>): Promise<Record<string, unknown>> {
  const patch = Object.fromEntries(Object.entries(facts).filter(([k, v]) => !blank(v) && blank(onFile[k])));
  if (patch.sms_ok === true && !blank(onFile.phone) && !(await samePhone(onFile.phone, facts.phone))) delete patch.sms_ok;
  return patch;
}

export interface Inquiry {
  /** Lead fields as the visitor gave them. */
  facts: Record<string, unknown>;
  /** Said on the timeline, such as "Web-to-lead form: Ask for help". */
  title: string; text?: string | null; meta?: Record<string, unknown>; ownerId: string | null; tell?: boolean; /** What it stands as on the timeline. */ kind?: 'form' | 'email';
  /** The lead a personal booking link was made for. */
  leadId?: string | null;
  /** The visitor writes for a business, where the email decides who is who. */
  business?: boolean;
}

/** The same person among the open leads about this program with a tag. Their words are sealed in the database, so they are compared here and not in SQL. */
async function knownClosed(ctx: Ctx, facts: Record<string, unknown>): Promise<string | null> {
  const plain = (v: unknown) => String(v ?? '').trim().toLowerCase(); const name = plain(`${plain(facts.first_name)} ${plain(facts.last_name)}`); if (!name) return null;
  const rows = await query<Record<string, unknown> & { id: string }>(`select * from o_lead where agency_id = $1 and program_id = $2 and sensitive_tags is not null and coalesce(result, '') not in ('won', 'lost') and deleted_at is null order by created_at desc limit 5000`, [ctx.agency.id, facts.program_id]);
  for (const r of rows) {
    if (plain(`${plain(r.first_name)} ${plain(r.last_name)}`) !== name) continue;
    if ((!blank(facts.email) && plain(r.email) === plain(facts.email)) || (!blank(facts.phone) && await samePhone(r.phone, facts.phone)) || (!blank(facts.date_of_birth) && plain(r.date_of_birth).slice(0, 10) === plain(facts.date_of_birth).slice(0, 10))) return r.id;
  }
  return null;
}

/** Finds the lead this person already has, or makes one, and puts what they sent on its timeline. */
export async function takeInquiry(ctx: Ctx, input: Inquiry): Promise<{ leadId: string; isNew: boolean }> {
  const facts = Object.fromEntries(Object.entries(input.facts).filter(([, v]) => !blank(v)));
  // What somebody writes about a program with a tag joins only their lead about that program, never one that everybody reads. A lead that is closed to others is not looked for with an ordinary request.
  const tag = typeof facts.program_id === 'string' ? (await query<{ tag: string | null }>(`select record_tag as tag from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, facts.program_id]))[0]?.tag ?? null : null;
  const run = () => write(ctx, input, facts, tag); return tag ? openTags('arrival', run) : run();
}
async function write(ctx: Ctx, input: Inquiry, facts: Record<string, unknown>, tag: string | null): Promise<{ leadId: string; isNew: boolean }> {
  let known = input.leadId !== undefined ? input.leadId : tag ? await knownClosed(ctx, facts) : await knownPerson(ctx, 'lead', facts, { business: input.business });
  if (known && tag && !(await query(`select 1 from o_lead where agency_id = $1 and id = $2 and program_id = $3 and sensitive_tags is not null`, [ctx.agency.id, known, facts.program_id])).length) known = null;
  let leadId = known;
  if (known) {
    const lead = await getRecord(ctx, 'lead', known, { system: true });
    const { status: _status, source: _source, source_detail: _detail, ...rest } = facts;
    const patch = await onlyMissing(lead, rest);
    // A box left empty is no refusal.
    for (const key of ['sms_ok', 'consent_to_contact']) if (patch[key] !== true) delete patch[key];
    if (Object.keys(patch).length) await updateRecord(ctx, 'lead', known, patch, { system: true });
  } else leadId = (await createRecord(ctx, 'lead', { status: 'new', ...facts, owner_id: input.ownerId }, { system: true })).id;
  const at = now();
  await query(`insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at) values ($1,'lead',$2,$7,$3,$4,$5,false,$6,null,$6,$6)`,
    [ctx.agency.id, leadId, input.title.slice(0, 300), input.text?.trim() || null, JSON.stringify(input.meta ?? {}), at, input.kind ?? 'form']);
  // A new restricted lead is told as it is saved, to whoever is approved for it.
  if (input.tell !== false && !(tag && !known)) {
    const [row] = await query<{ owner_id: string | null; number: string }>(`select owner_id, number from o_lead where id = $1`, [leadId]);
    await notifyUsers(ctx.agency.id, [row?.owner_id], { kind: 'lead', title: known ? `New message on lead ${row?.number}` : `New lead ${row?.number}`, body: tag ? 'Open it, and enter a reason.' : input.title, link: `/o/lead/${leadId}` });
  }
  return { leadId: leadId!, isNew: !known };
}
async function samePhone(a: unknown, b: unknown): Promise<boolean> {
  const { normalizePhone } = await import('../../platform/engine.js');
  return Boolean(a && b && normalizePhone(String(a)) === normalizePhone(String(b)));
}
