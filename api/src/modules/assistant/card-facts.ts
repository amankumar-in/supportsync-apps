// The facts on a card that asks for a yes: which record, whose, how much, and every value that will be sent, each in the words of the screens. They come from
// the app, never from the model. Nothing on a card is a stored code, an id or a time as a computer writes it (test/assistant/card-facts.db.test.ts).
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { agencyPicklists, getRecord, objectsFor } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import type { CardLine } from './cards.js';

/** The record type behind a part of an address, where the two have different names. */
const TYPE_OF: Record<string, string> = { batches: 'billing_batch', charges: 'service_line', payments: 'member_receipt', responses: 'form_response', 'referrals-out': 'referral_out', events: 'calendar_event', broadcasts: 'broadcast', messages: 'message', staff: 'staff_profile', 'plan-forms': 'plan_form', requests: 'approval_request', invites: 'invitation', threads: 'conversation' };
const snake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

/** Labels of inputs whose own name does not read well. */
const LABELS: Record<string, string> = {
  object: 'Records', format: 'File type', body: 'Message', on: 'Date', at: 'Date and time', start_at: 'Start', end_at: 'End', to: 'To', cc: 'Cc', bcc: 'Bcc', notify: 'Tell the member and guests', notify_member: 'Tell the member', notify_note: 'Note to the member and guests', channel: 'Send by', channels: 'Send by',
  purpose: 'Purpose', override_reason: 'Reason to go ahead', urgent_reason: 'Reason to send in quiet hours', scheduled_at: 'Send on', then_status: 'Conversation after sending', scope: 'Applies to', participant: 'Recipient', person: 'Recipient', from_queue: 'Send from', user: 'Staff', users: 'Staff', staff: 'Staff', approve: 'Approve', enabled: 'Turned on',
  check_conflicts: 'Check for conflicts', npi: 'NPI', url: 'Web address', launch_url: 'Web address', website: 'Website', redirect_uris: 'Return addresses', via: 'Sent by', how: 'How', by_hand: 'Signed by hand', is_outreach: 'Outreach', no_claim: 'No claim', phi_involved: 'Health information involved', prn: 'As needed', on_duplicate: 'If it is a duplicate', cancelled_by: 'Canceled by', rescheduled_by: 'Rescheduled by',
  starts_on: 'Starts', ends_on: 'Ends', expires_on: 'Expires', due_on: 'Due', signed_on: 'Signed', event: 'Appointment', calendar_event: 'Appointment', service_line: 'Charge', line: 'Charge', tax_id: 'Tax ID', external_url: 'Calendar address', app_name: 'Name of the app', evidence_ref: 'Proof', proof_document: 'Proof', evidence_document: 'Proof', edi: 'Electronic claims', q: 'Search', en: 'English', es: 'Spanish',
  entry: 'Entries', entries: 'Entries', entry_ids: 'Entries', staff_ids: 'Staff', unsure_ids: 'Possible matches', ids: 'Records', dir: 'Order', cols: 'Columns', op: 'Comparison', doc: 'Text', config: 'Settings', todo: 'To-do', alt: 'Description of the picture', param: 'Name in the address', calcs: 'Calculations', by: 'Grouped by', lang: 'Language', cites: 'Source', reack: 'Ask for a new acknowledgment', timezone: 'Time zone',
  prn_symptoms: 'Symptoms to give it for', prn_min_hours: 'Hours between doses, at least', prn_max_doses: 'Doses a day, at most', prn_ability: 'Can ask for it', prn_stop_when: 'Stop and call when', part2_notice: 'Substance use notice', part2_mode: 'Substance use rules (Part 2)', us_only: 'Sign-in only from the United States', pos_by_contact_method: 'Place of service by contact method', caqh_attestation_days: 'CAQH attestation days', cs_service_by_program: 'Community Supports service by program',
  subject_user: 'Staff the report is about', rendering_user: 'Rendering provider', supervising_user: 'Supervising provider', supervisor_user: 'Supervisor', second: 'Witness', created: 'When booked', changed: 'When changed', cancelled: 'When canceled', max_file_mb: 'Largest file (MB)', ack_days: 'Days to acknowledge', accounting_leaves_out_tpo: 'Leaves out treatment, payment and operations', due_at: 'Due', confirmation_ref: 'Confirmation number', of_referral: 'Duplicate of', corrects: 'Corrects', task_assignee: 'Task goes to', with: 'With', shown: 'Shown',
};
/** How a stored value reads. `input:value` wins over `value`. */
const VALUES: Record<string, string> = {
  'member.cin': 'Medi-Cal number (CIN)', 'member.dob': 'Date of birth', sms: 'Text message', secure: 'Secure message', in_app: 'In the app', 'channel:note': 'Internal note', 'purpose:operational': 'Operational notice', 'purpose:action_prompt': 'Something to do', 'purpose:secure_prompt': 'New secure message', 'purpose:sensitive': 'Sensitive message',
  'scope:this': 'This entry only', 'scope:following': 'This and the following entries', 'scope:all': 'All of them', edi_837p: 'Electronic claim (837P)', '837p': 'Professional claim (837P)', '837i': 'Institutional claim (837I)', x12_278: 'Electronic request (278)', sftp: 'File transfer (SFTP)', stedi: 'Clearinghouse', portal: 'The plan’s website', mail_vendor: 'Mailing service',
  mcp: 'Health plan', county_mhp: 'County mental health plan', ccda: 'C-CDA', MIF: 'Member Information File', ECM_RTF: 'ECM Return Transmission File', OUTREACH: 'Initial Outreach Tracker', CS_AUTH: 'Community Supports Authorization Status File', CS_RTF: 'Community Supports Return Transmission File', fhir: 'FHIR', sud_part2: 'Substance use treatment (Part 2)', sud_other: 'Substance use, other', part2: 'Substance use treatment (Part 2)', part2_payment_consent: 'Consent for payment (Part 2)', hiv: 'HIV', idd: 'Intellectual or developmental disability', prn: 'As needed', np: 'Nurse practitioner', psych_np: 'Psychiatric nurse practitioner', pa: 'Physician assistant', psych_pa: 'Psychiatric physician assistant', rn: 'RN', lvn: 'LVN', lcsw: 'LCSW', lpcc: 'LPCC', lmft: 'LMFT', lep: 'LEP',
  'lang:en': 'English', 'lang:es': 'Spanish', 'language:en': 'English', 'language:es': 'Spanish', 'language:both': 'English and Spanish', free_busy: 'Free or busy only', dob_phone: 'Date of birth and phone', not_found: 'Not found', gt: 'More than', gte: 'At least', lt: 'Less than', lte: 'At most', asc: 'From the start', desc: 'From the end', textarea: 'Long text', richtext: 'Formatted text', datetime: 'Date and time', multipicklist: 'Several choices', picklist: 'Drop-down', autonumber: 'Automatic number', boolean: 'Yes or no', cancelled: 'Canceled', and: 'All conditions', or: 'Any condition',
};
/** What only the program needs: which edition was seen, how a page is drawn, whether to check first. */
const UNSAID = new Set(['record_type', 'version', 'idempotency_key', 'recall_id', 'acknowledge_warnings', 'acknowledge_not_confirmed', 'check_conflicts', 'dry_run', 'mime', 'x', 'y', 'w', 'h', 'offers_checked', 'files_checked', 'skip_occurrences', 'occurrence']);
const MONEY = /(^|_)(amount|charge|fee|price|total|premium|balance|paid|allowed|cost|copay|installment)(_|$)/;
const ACRONYMS: Record<string, string> = { id: 'ID', npi: 'NPI', pdf: 'PDF', hiv: 'HIV', ecm: 'ECM', edi: 'EDI', cpr: 'CPR', drg: 'DRG', ssn: 'SSN', url: 'web address', prn: 'as needed', sms: 'text message' };

const FILE = /^(csv|pdf|xlsx|docx|json|txt|rtf)$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const upper = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const spelled = (s: string) => upper(s.split('_').filter(Boolean).map((w) => ACRONYMS[w] ?? w).join(' '));
const cents = (v: unknown) => Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const dayWords = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** The label of an input. */
export function labelOf(key: string): string { const k = snake(key); const base = k.replace(/_ids$/, 's').replace(/_id$/, ''); return LABELS[k] ?? LABELS[base] ?? (spelled(base === 'id' ? '' : base) || 'Record'); }
/** One value in words. A code nobody named yet loses its underscores; free text stays as it was written. */
export function valueOf(key: string, v: unknown, zone: string): string {
  const k = snake(key); const s = String(v instanceof Date ? v.toISOString() : v).trim();
  if (s === 'ium') return 'Iu Mien';
  if (/^(lang|language|speech_language)$/.test(k) && /^[a-z]{2,3}(hans|hant)?$/.test(s) && s !== 'any') return new Intl.DisplayNames('en', { type: 'language' }).of(s.replace('hans', '-Hans').replace('hant', '-Hant')) ?? s;
  if (/^(neutral|print|download|no_download)$/.test(k) && /^[01]$/.test(s)) return s === '1' ? 'Yes' : 'No';
  if (typeof v === 'boolean' || s === 'true' || s === 'false') return v === true || s === 'true' ? 'Yes' : 'No';
  if (MOMENT.test(s)) { const local = !/(Z|[+-]\d{2}:?\d{2})$/.test(s); return new Intl.DateTimeFormat('en-US', { timeZone: local ? 'UTC' : zone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(local ? `${s}Z` : s)).replace(/\u202f/g, ' '); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return dayWords(s);
  if (/^([01]\d|2[0-3]):[0-5]\d(:\d{2})?$/.test(s)) { const h = Number(s.slice(0, 2)); return `${h % 12 || 12}:${s.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`; }
  // A name stands on the card letter for letter: it is what the person checks.
  if (/(^|_)name$/.test(k)) return s.slice(0, 400);
  if (FILE.test(s)) return s === 'txt' ? 'Text file' : s.toUpperCase();
  if (/^-?\d+(\.\d+)?$/.test(s) && MONEY.test(k)) return cents(s);
  const known = VALUES[`${k.replace(/s$/, '')}:${s}`] ?? VALUES[`${k}:${s}`] ?? VALUES[s]; if (known) return known;
  if (/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(s) && !/^[a-z]+\d{3,}$/.test(s)) return spelled(s); if (/^([A-Z][a-z]+){2,}$/.test(s) && snake(k) === 'resources') return spelled(snake(s)); if (/^[A-Z]{4,}$/.test(s)) return upper(s.toLowerCase());
  return (/<\/?[a-z][^>]*>/i.test(s) ? s.replace(/<(br|\/p|\/li|\/div)[^>]*>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() : s).slice(0, 400);
}

interface Kept { table: string; object: string | null; name: string | null; member: boolean; added: boolean }
let kept: Promise<Kept[]> | null = null;
/** Every table of an agency with an id, and the column that names its rows. */
const tables = () => (kept ??= query<{ t: string; c: string[] }>(`select table_name as t, array_agg(column_name::text) as c from information_schema.columns where table_schema = 'public' group by table_name having bool_or(column_name = 'id' and udt_name = 'uuid') and bool_or(column_name = 'agency_id')`)
  .then((rows) => rows.map((r) => ({ table: r.t, object: r.t.startsWith('o_') ? r.t.slice(2) : null, name: ['name', 'title', 'label', 'number', 'subject', 'file_name'].find((c) => r.c.includes(c)) ?? null, member: r.c.includes('member_id'), added: r.c.includes('created_at') }))).catch((e: unknown) => { kept = null; throw e; }));

export async function cardDetails(ctx: Ctx, d: { name: string; route: string }, input: Record<string, unknown>): Promise<CardLine[]> {
  const zone = ctx.agency.timezone; const lists = new Map((await agencyPicklists(ctx.agency.id)).map((p) => [p.key, p.options])); const objects = await objectsFor(ctx); const typed = (key: string | null | undefined) => objects.find((o) => o.key === key);
  const rows: CardLine[] = []; const seg = d.route.split('/').filter(Boolean); let main: RecordRow | null = null;
  const singular = (s: string) => s.replace(/-/g, '_').replace(/ies$/, 'y').replace(/s$/, ''); const typeOfPart = (s: string) => [TYPE_OF[s], singular(s)].find((x) => x && typed(x));
  // The record type the step is about: named in the input, or by the last part of the address that is a type.
  const subject = typed(String(input.record_type ?? input.object ?? '')) ?? typed([...seg].reverse().map(typeOfPart).find(Boolean));
  const fieldFor = (k: string) => subject?.fields.find((f) => f.key === snake(k) && !f.sensitive);
  const add = (label: string, value: string, path?: string) => { if (value && rows.length < 18 && !rows.some((x) => x.label === label && x.value === value)) rows.push({ label, value, ...(path ? { path } : {}) }); };

  const word = (k: string, v: unknown): string => {
    const f = fieldFor(k); if (f?.picklist) { const o = lists.get(f.picklist)?.find((x) => x.value === v); if (o) return o.label; } if (f?.type === 'currency' && v !== null && v !== '' && !Number.isNaN(Number(v))) return cents(v);
    if (snake(k) === 'object' || snake(k) === 'record_type') { const o = typed(String(v)); if (o) return o.plural; } return valueOf(k, v, zone);
  };
  /** The record or setting behind an id, by whatever name the input has it. */
  const find = async (k: string, id: string): Promise<{ label: string; value: string; path?: string; record?: RecordRow; object?: string }> => {
    const own = labelOf(k); const at = seg.indexOf(`:${k}`); const part = at > 0 ? seg[at - 1]! : ''; const base = snake(k).replace(/_ids?$/, '');
    const likely = [...new Set([fieldFor(k)?.ref, typeOfPart(part), k === 'id' && at < 0 ? String(input.record_type ?? input.object ?? '') : null, base])].filter((x): x is string => Boolean(x && typed(x)));
    const from = async (key: string) => { const r = await getRecord(ctx, key, id).catch(ifMissing(null)); const o = typed(key); if (!r || !o) return null; const name = String(r._name ?? ''); return { label: k === 'id' || LABELS[base] === undefined && typed(base) ? o.label : own, value: [name.startsWith(String(r.number)) ? null : r.number, name].filter(Boolean).join(' · ') || o.label, path: `/o/${key}/${id}`, record: r, object: key }; };
    for (const key of likely) { const r = await from(key); if (r) return r; }
    const [u] = await query<{ name: string }>(`select u.name from "user" u join staff_account s on s.user_id = u.id where s.agency_id = $1 and u.id = $2`, [ctx.agency.id, id]); if (u) return { label: k === 'id' ? 'Staff' : own, value: u.name };
    // Not where its name says: ids are unique, so one question to every table of the agency finds it.
    const all = await tables(); const [hit] = await query<{ t: string }>(`${all.map((t) => `select '${t.table}' as t from "${t.table}" where id = $1 and agency_id = $2`).join(' union all ')} limit 1`, [id, ctx.agency.id]); const t = all.find((x) => x.table === hit?.t);
    const label = k === 'id' && part ? spelled(singular(part)) : own; if (!t) return { label, value: 'Not found' };
    if (t.object) return (await from(t.object)) ?? { label: typed(t.object)?.label ?? label, value: 'Restricted' };
    const [row] = await query<{ name: string | null; member: string | null; added: Date | null }>(`select ${t.name ? `"${t.name}"::text` : 'null'} as name, ${t.member ? 'member_id::text' : 'null'} as member, ${t.added ? 'created_at' : 'null::timestamptz'} as added from "${t.table}" where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
    const member = row?.member ? await getRecord(ctx, 'member', row.member).catch(ifMissing(null)) : null; const added = row?.added ? `Added ${valueOf('at', row.added, zone)}` : 'On file';
    return { label, value: row?.member ? [member?._name ?? 'Restricted', added].join(' · ') : row?.name ?? added };
  };
  /** What a person checks on the record itself: whose it is, when, how much, where it stands. */
  const about = (r: RecordRow, key: string) => {
    const o = typed(key)!; const l = (r._labels ?? {}) as Record<string, unknown>; if (l.member_id && key !== 'member') add(typed('member')?.label ?? 'Member', String(l.member_id));
    for (const m of ['start_at', 'service_date', 'due_date', 'total_charge', 'charge', 'amount', 'balance', 'payer_id', 'status']) {
      const f = o.fields.find((x) => x.key === m && !x.sensitive); const v = m === 'start_at' && occurrence ? occurrence : r[m]; if (!f || v === undefined || v === null || v === '') continue;
      add(m === 'start_at' ? 'Now' : f.label, l[m] ? String(l[m]) : f.type === 'currency' ? cents(v) : f.type === 'picklist' ? lists.get(f.picklist!)?.find((x) => x.value === v)?.label ?? valueOf(m, v, zone) : f.type === 'date' && v instanceof Date ? dayWords(v.toISOString().slice(0, 10)) : valueOf(m, v, zone));
    }
  };
  // One date of a repeating entry is named by its own time, not by the first date of the series.
  const key = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(String(input.occurrence ?? /_(\d{8}T\d{6})$/.exec(String(input.id ?? ''))?.[1] ?? '')); const occurrence = key ? `${key[1]}-${key[2]}-${key[3]}T${key[4]}:${key[5]}` : null;
  const one = async (o: Record<string, unknown>): Promise<string> => { const said: string[] = []; for (const [k, v] of Object.entries(o)) { if (v === null || v === undefined || v === '' || UNSAID.has(snake(k))) continue; const value = isUuid(v) ? (await find(k, v)).value : v && typeof v === 'object' ? (Array.isArray(v) ? await listed(k, v) : await one(v as Record<string, unknown>)) : word(k, v); if (value) said.push(`${labelOf(k)}: ${value}`); } return said.join(', '); };
  const listed = async (k: string, v: unknown[]): Promise<string> => { const shown = await Promise.all(v.slice(0, 5).map(async (x) => (isUuid(x) ? (await find(k, x)).value : x && typeof x === 'object' ? one(x as Record<string, unknown>) : word(k, x)))); return `${shown.join(v.some((x) => x && typeof x === 'object') ? '; ' : ', ')}${v.length > 5 ? ` and ${count(v.length - 5, 'other')}` : ''}`; };
  const walk = async (o: Record<string, unknown>, depth: number): Promise<void> => {
    for (const [k, v] of Object.entries(o)) {
      if (v === null || v === undefined || v === '' || UNSAID.has(snake(k)) || (snake(k) === 'object' && (input.record_id || isUuid(o.id))) || (k === 'scope' && v === 'this' && !input.occurrence)) continue;
      const id = typeof v === 'string' && /_\d{8}T\d{6}$/.test(v) ? v.slice(0, 36) : v;
      if (isUuid(id)) { const f = await find(k, id); add(f.label, f.value, f.path); if (f.record && f.object && depth === 0) { if (k === 'id') main = f.record; about(f.record, f.object); } }
      else if (Array.isArray(v)) { if (v.length) add(labelOf(k), await listed(k, v)); }
      else if (typeof v === 'object') { if (depth < 2) await walk(v as Record<string, unknown>, depth + 1); else add(labelOf(k), await one(v as Record<string, unknown>)); }
      else { const field = fieldFor(k); const label = field?.label && !LABELS[snake(k)] ? field.label : labelOf(k); add(main && field && Object.hasOwn(main, field.key) && (!LABELS[field.key] || /^(start|end)_at$/.test(field.key)) ? `New ${label[0]!.toLowerCase()}${label.slice(1)}` : label, word(k, v)); }
    }
  };
  await walk(input, 0); return rows;
}
