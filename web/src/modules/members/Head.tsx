// Who a member is and what must not be missed about them, in the words that every screen about a member shares. The first line of the member's own page is Top.tsx.
import { Tooltip } from 'antd';
import { agencyToday, formatDate, formatPhone } from '../../lib/format';
import { count } from '../eligibility/shared';
import { flagWords } from '../clinical/shared';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { Kept } from '../../ui/Frame';
import type { Situation } from '../../ui/Page';
import { useContext } from 'react';
import { InPaper } from '../../ui/Page';
import { useChart } from '../clinical/api';
import { useCase } from './case';
import { useAlerts } from './ChartNotes';
import { MemberSummary } from './MemberSummary';
import { allergyWords } from '../../lib/allergy-words';


/** Full years on a day. */
export const yearsOld = (born: string, today: string) => Number(today.slice(0, 4)) - Number(born.slice(0, 4)) - (today.slice(5, 10) < born.slice(5, 10) ? 1 : 0);
/** Young children are read in years, months and days. */
export function ageWords(born: string, today: string, years: number | null) {
  if (years === null) return '';
  if (years >= 6) return count(years, 'year');
  const a = new Date(`${born.slice(0, 10)}T00:00:00Z`); const b = new Date(`${today}T00:00:00Z`);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  const from = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + months, a.getUTCDate()));
  const days = Math.max(0, Math.round((b.getTime() - from.getTime()) / 86_400_000));
  return [months >= 12 && count(Math.floor(months / 12), 'year'), months % 12 > 0 && count(months % 12, 'month'), count(days, 'day')].filter(Boolean).join(', ');
}


/** The member in the top bar while the page is scrolled: name, age and date of birth, allergies, a safety hold, language, plan and program. Nothing of a sensitive case. */
export function KeptMember({ member }: { member: RecordRow }) {
  const { option, can } = useMeta(); const allergies = useChart(can('allergy.view') ? member.id : undefined).data?.allergies; const born = member.date_of_birth ? String(member.date_of_birth) : null; const name = [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') || String(member._name ?? '');
  const language = member.spoken_language ? option('language', member.spoken_language)?.label ?? null : null; const plan = [member.primary_payer, member.programs].filter(Boolean).join(', ');
  return (
    <Kept>
      <strong>{name}</strong>{born && <span>{ageWords(born, agencyToday(), yearsOld(born, agencyToday()))}, born {formatDate(born)}</span>}
      {allergies && (allergies.list.length > 0 ? <span className="is-alert">Allergies: {allergyWords(allergies.list)}</span> : <span>{allergies.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>)}
      {Boolean(member.safety_hold) && <span className="is-alert">Safety hold</span>}
      {Boolean(language || member.interpreter_needed) && <span>{[language, member.interpreter_needed ? 'interpreter' : null].filter(Boolean).join(', ')}</span>}
      {Boolean(member.written_language && member.written_language !== (member.spoken_language ?? 'english')) && <span>Reading language: {option('language', member.written_language)?.label}</span>}
      {plan && <span className="is-last">{plan}</span>}
    </Kept>
  );
}

/** What can harm somebody: a critical or high alert of a screening (suicide risk, violence at home), and by its name as well: a warning that came without its weight is not a light one. */
export const harms = (f: { severity?: string | null; flag?: string; key?: string }) => f.severity === 'critical' || f.severity === 'high' || /suicid|harm_to_others|safety|abuse/.test(f.flag ?? f.key ?? '');
/** What is dangerous always stands, first and in red. */
const Dangers = ({ flags }: { flags: Array<{ flag?: string; key?: string; label?: string; message?: string; form_name?: string; severity?: string }> | undefined }) => (flags ?? []).filter(harms).map((f, i) => <Tooltip key={i} title={f.message ?? f.form_name}><span className="is-alert" tabIndex={0}><Icon name="warning" />{f.label ?? flagWords(f.flag ?? f.key ?? '')}</span></Tooltip>);
/** Who put a safety warning on the member and when. */
export const recorded = (at?: { by: string | null; on: string }) => (at ? `Recorded ${formatDate(at.on)}${at.by ? ` by ${at.by}` : ''}` : null);

/** Flags that say how to talk with or write to a member; they are plain words beside the phone number. Every other flag can harm somebody and stands in the red line. */
export const TALK = ['interpreter_needed', 'hearing_or_vision_support', 'do_not_leave_voicemail', 'do_not_send_mail', 'no_fixed_address'];
/** A time of day as people read it: "9:00 PM" from "21:00:00". */
export const formatClockTime = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h! + 11) % 12) + 1}:${String(m ?? 0).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`; };
/** What a safety hold leaves of texts and emails: only the channels the member's own answers still allow, so the sentence never says "by text" beside "Unsafe to text". */
export function holdWays(member: RecordRow): string {
  const ways = [member.ok_text === true && member.unsafe_to_text !== true && 'text', member.ok_email === true && 'email'].filter((x): x is string => Boolean(x));
  return ways.length ? `only “Please call us” by ${ways.join(' or ')}` : 'no texts or emails';
}

/** How it is safe to reach this member, said before anybody does (COMP-160). */
export function reachRules(member: RecordRow) {
  return [
    typeof member.safe_phone === 'string' && member.safe_phone && `Safe number ${formatPhone(member.safe_phone)}.`,
    member.ok_voicemail === false && 'No voicemail.', member.unsafe_to_text === true && 'Unsafe to text.',
    typeof member.quiet_start === 'string' && typeof member.quiet_end === 'string' && `No messages from ${formatClockTime(member.quiet_start)} to ${formatClockTime(member.quiet_end)}.`,
    member.confidential_address === true && 'The address is confidential: never say it, and never ask why.', member.discreet_notices === true && 'Notices say nothing about care.',
  ].filter(Boolean).join(' ');
}

/** Work on a member that waits for somebody (a missed appointment, an approval that ends, a screening's answer, a stay to follow up): lines of the one notice under the head, never marks in it. */
export function useLookAt(member: RecordRow): Situation[] {
  const { can } = useMeta(); const current = useCase(member.id).data;
  const allowed = can('diagnosis.view') || can('allergy.view') || can('medication.view'); const chart = useChart(allowed ? String(member.id) : undefined).data;
  const stay = chart?.transitions.find((t) => !t.follow_up_done_on && t.discharge_date);
  return [
    ...(current?.alerts ?? []).map((a) => ({ tone: 'warn' as const, title: `${a.text}${a.on ? ` ${formatDate(a.on)}` : ''}`, to: a.path })),
    ...(Number(member.contact_overdue_days) > 0 ? [{ tone: 'warn' as const, title: `Contact ${count(Number(member.contact_overdue_days), 'day')} late`, to: memberAddress(String(member.id), 'calls') }] : []),
    ...(stay ? [{ tone: 'warn' as const, title: `Hospital follow-up due${stay.follow_up_due ? ` ${formatDate(stay.follow_up_due)}` : ''}`, to: memberAddress(String(member.id), 'health') }] : []),
    ...(chart?.flags ?? []).filter((f) => !harms(f)).map((f) => ({ tone: 'warn' as const, title: f.label ?? (f.flag === 'ltss_follow_up' ? 'Arrange the follow-up on long-term services' : flagWords(f.flag ?? f.key ?? '')), why: f.message ?? f.form_name ?? (f.from ? `${String(f.from)}${f.on ? `, ${formatDate(f.on)}` : ''}` : undefined), to: can('form_response.view') ? (f.response_id ? `/forms/responses/${f.response_id}` : memberAddress(String(member.id), 'assessments')) : undefined })),
  ];
}

/** Who the member is, for a screen that is about a member but is not the record: a note, a care plan, a form, a visit, a conversation, a claim. Alerts and a safety hold are never folded; the rest is one press away. */
export function MemberFacts({ id, asked }: { id: string; /** The page says in a notice that nobody asked about allergies: it is not said twice. */ asked?: boolean }) {
  const { can } = useMeta(); const member = useRecord('member', can('member.view') ? id : undefined).data; const chart = useChart(can('allergy.view') ? id : undefined).data; const alerts = useAlerts(member ? id : undefined); const named = useContext(InPaper); if (!member || named) return null;
  const a = chart?.allergies; const born = member.date_of_birth ? String(member.date_of_birth) : null; const age = born ? ageWords(born, agencyToday(), yearsOld(born, agencyToday())) : '';
  return (
    <span className="pg-who">
      <KeptMember member={member} />
      {born && <span>Born {formatDate(born)}, {age}</span>}
      {a && (a.list.length > 0 || a.noKnownAllergies || asked !== false) && <span className={a.list.length ? 'is-alert' : undefined}>{a.list.length ? `Allergies: ${allergyWords(a.list, 2)}` : a.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>}
      {Boolean(member.safety_hold) && <span className="is-alert"><Icon name="shield" />Safety hold</span>}
      <Dangers flags={chart?.flags} />
      {alerts.map((n) => <span key={n.id} className="is-alert"><Icon name="warning" />{n.text}</span>)}
      <MemberSummary member={member} />
    </span>
  );
}

/** The name as it is said: given name first. Lists keep the family name first, because that is how they are sorted. */
export const saidName = (member: RecordRow) => [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') || undefined;
/** What stands in the first line of the member or in the sheet that opens on the name (Top.tsx) is not said again among the details. */
export const SAID_IN_TOP = ['number', 'phone', 'care_manager_id', 'spoken_language', 'written_language', 'interpreter_needed', 'preferred_contact', 'best_time', 'sex_at_birth', 'pronouns', 'safety_flags', 'primary_payer', 'programs', 'case_stages', 'contact_overdue_days'];
