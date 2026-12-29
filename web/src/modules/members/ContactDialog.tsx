// One contact with a member, or one try, in one panel (flow c_plan, c_attempt, c_log). On top, before anybody dials: how it is safe to reach this person. Then few questions in the order of a
// call: how, what happened, when, what was said, what comes next. Somebody who was reached goes straight on into the note, which starts with these words; a try that reached nobody is
// finished with one press. Once it is saved without a note the panel says what usually follows (the consent, a visit, the note) and offers it once.
// Every contact logged here is the same record that the outreach count, the clocks, the workflow and billing read.
// Precedents: call logging in a CRM (HubSpot's call outcome, looked at on Mobbin), with the outreach rules on top; the answers as tiles of the comprehensive assessment.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Radio, Select, Skeleton } from 'antd';
import type { Dayjs } from 'dayjs';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay, count, formatDate, formatDateTime, formatPhone, formatTime, nearDays } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { Dial } from '../../platform/Dial';
import { DateInput } from '../../platform/FieldInput';
import { DatePicker } from '../../platform/pickers';
import { Finished, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Fold, Folds, Nothing, Notice, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { AiTextItem } from '../ai/AiTextItem';
import { FITS, isInPerson, isOutreach, NOT_REACHED, OUTCOMES, REACHED, useContactChanged, useContactContext, useNoteFrom, WAY_ICON, WAYS, type Attempt, type ContactContext } from './contact';
import '../../styles/member-contact.css';
import '../../styles/interview.css';

interface Values { declinedBy?: 'member' | 'representative'; declinedContactId?: string; wantsOtherPrograms?: boolean; mobileTeam?: boolean; startPrograms?: string[]; startReason?: string; tookPlace?: string; consentException?: string; agreed?: 'yes' | 'not_yet'; consentBasis?: string; placeOfService?: string | null; method: string; outcome: string; attemptedAt: string; minutes?: number | null; contactUsed?: string; nextAttemptOn?: Dayjs | null; comment?: string }
interface Logged { attempt: Attempt; next: Array<{ label: string; path: string }> }

/** Two working days on, skipping the weekend: a reasonable next try that the person can change. */
const nextTry = (from: Dayjs) => { let d = from; let left = 2; while (left > 0) { d = d.add(1, 'day'); if (d.day() !== 0 && d.day() !== 6) left -= 1; } return d; };
const nameOf = (h: { first_name: string | null; last_name: string | null }) => [h.first_name, h.last_name].filter(Boolean).join(' ');

/** Asks the supervisor to accept that the member cannot be reached. Before the minimum it needs the reason why it can't wait; nothing closes until they decide. */
export function UnableToReach({ memberId, state, canLog, open: first = false, onDone }: { memberId: string; state: ContactContext['unableToReach']; canLog: boolean; /** The question stands open already. */ open?: boolean; onDone?: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [open, setOpen] = useState(first); const [why, setWhy] = useState(''); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  if (!state.applies) return null; const agreed = state.needs.some((n) => n.startsWith('nothing'));
  if (state.review?.status === 'pending') return <p className="mc-quiet"><Status tone="warn">Waiting for the supervisor</Status> “Unable to reach” was proposed. The case stays open until they decide.</p>;
  const send = async () => {
    setBusy(true); setProblem(null);
    try { await api(`/api/members/${memberId}/unable-to-reach`, { json: { note: why.trim(), early: state.eligible ? null : why.trim() } }); void message.success('Sent to the supervisor'); await Promise.all([client.invalidateQueries({ queryKey: ['member-contact', memberId] }), client.invalidateQueries({ queryKey: ['case', memberId] })]); setOpen(false); onDone?.(); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'This could not be sent. Try again.'); } finally { setBusy(false); }
  };
  return (
    <div className="mc-utr">
      {state.review?.status === 'returned' && <p>The supervisor asked for more outreach{state.review.comment ? `: ${state.review.comment}` : '.'}</p>}
      <p>{state.eligible ? 'The minimum outreach is met. Say what was tried and why more tries would not help. The supervisor decides before the case closes.' : agreed ? 'The member agreed to take part, so this cannot be proposed.' : `Still missing: ${state.needs.join('; ')}.${open ? ' Say why it can’t wait. The supervisor sees both.' : ''}`}</p>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      {canLog && !agreed && (open
        ? <><Input.TextArea value={why} onChange={(e) => setWhy(e.target.value)} maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} aria-label="Reason" placeholder="What was tried, and why more would not help" /><Button type="primary" loading={busy} disabled={!why.trim()} onClick={() => void send()}>Send to the supervisor</Button></>
        : <Button onClick={() => setOpen(true)}>{state.eligible ? 'Propose “unable to reach”' : 'Propose before the minimum'}</Button>)}
    </div>
  );
}

/** What nobody may miss before they make contact, in one block: the number, the language, when, and what not to do. */
function HowSafe({ d, memberId }: { d: ContactContext; memberId: string }) {
  const { option, can } = useMeta(); const m = d.member; const record = useRecord('member', can('member.view') ? memberId : undefined).data; const label = (list: string, v: string) => option(list, v)?.label ?? v;
  const not: ReactNode[] = [
    m.safety_hold && 'Safety hold: check the safety notes first, leave no messages', record?.unsafe_to_text === true && 'Unsafe to text', record?.confidential_address === true && 'The address is confidential: never say it',
    // “No voicemail” and “Do not call” stand beside the number itself (Dial).
    d.cautions.some((c) => c.includes('deceased')) && 'The member is recorded as deceased',
  ].filter(Boolean);
  const facts: ReactNode[] = [
    m.language || record?.interpreter_needed ? [m.language ? label('language', m.language) : null, record?.interpreter_needed || d.cautions.some((c) => c.includes('interpreter')) ? 'needs an interpreter' : null].filter(Boolean).join(', ') : null,
    m.best_time ? `Best time: ${m.best_time}` : null, m.preferred_contact ? `Prefers: ${label('contact_method', m.preferred_contact).toLowerCase()}` : null,
    m.quiet_start && m.quiet_end ? `Not between ${formatTime(m.quiet_start)} and ${formatTime(m.quiet_end)}` : null, m.ok_voicemail === null ? 'Voicemail: not asked' : m.ok_voicemail ? 'Voicemail is fine' : null,
  ].filter(Boolean);
  return (
    <section className="mc-safe" aria-label="How to reach the member">
      <p className="mc-number"><Icon name="phone" size={20} /><Dial of={{ ...m }} /></p>
      {facts.length > 0 && <p className="mc-line">{facts.map((f, i) => <span key={i}>{f}</span>)}</p>}
      {not.length > 0 && <p className="mc-line is-not"><Icon name="warning" />{not.map((f, i) => <span key={i}>{f}</span>)}</p>}
      {d.notes.map((n) => <p key={n} className="mc-pin"><Icon name="pin" />{n}</p>)}
    </section>
  );
}

/** Every number and address, the family and what they may be told, and what was tried: one press away, because it is looked at only sometimes. */
function More({ d, memberId, onCorrect }: { d: ContactContext; memberId: string; onCorrect: (a: Attempt) => void }) {
  const { option, personName } = useMeta(); const m = d.member; const label = (list: string, v: string) => option(list, v)?.label ?? v; const outreach = isOutreach(d.episode?.stage);
  const facts: Array<[string, ReactNode]> = ([
    ['Main phone', m.phone ? <>{formatPhone(m.phone)}{m.phone_no_calls && <> <Status tone="bad">Do not call</Status></>}</> : 'None'], m.phone_alt && ['Other phone', <>{formatPhone(m.phone_alt)}{m.phone_alt_no_calls && <> <Status tone="bad">Do not call</Status></>}</>],
    m.email && ['Email', m.email], ['Mail', m.ok_mail === null ? 'Not asked' : m.ok_mail ? 'Mail is fine' : 'No mail'], (m.no_fixed_address || m.location_notes) && ['Where to find them', m.location_notes || 'No fixed address'], m.location_times && ['Usual days and times', m.location_times],
    m.location_ask_for && ['Ask for', m.location_ask_for], m.mail_returned_on && ['Mail returned', formatDate(m.mail_returned_on)],
  ] as Array<[string, ReactNode] | false | null | '' | undefined>).filter((x): x is [string, ReactNode] => Boolean(x));
  const rule = d.cadence && outreach ? [`${[d.cadence.days && `${d.cadence.days} days of outreach`, d.cadence.spacing && `${d.cadence.spacing} days between tries`, d.cadence.methods && `${d.cadence.methods} ways of contact`].filter(Boolean).join(', ') || `${d.cadence.attempts} tries`}.`, d.cadence.confirmed ? 'Confirmed for this plan.' : 'Agency setting, not a plan deadline.', d.cadence.source && `Source: ${d.cadence.source}.`].filter(Boolean).join(' ') : null;
  const corrected = (a: Attempt) => d.attempts.some((x) => x.corrects_id === a.id);
  return (
    <Folds>
      <Fold title="Numbers and addresses" summary={[m.phone && formatPhone(m.phone), m.phone_alt && formatPhone(m.phone_alt), m.email].filter(Boolean).join(', ') || 'None on file'}><dl className="pg-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Fold>
      {d.helpers.length > 0 && <Fold title="Family and helpers" summary={d.helpers.map(nameOf).join(', ')}><Rows items={d.helpers.map((h) => ({ key: h.id, face: nameOf(h), title: <>{nameOf(h)}{h.relationship ? `, ${label('relationship', h.relationship).toLowerCase()}` : ''}</>, note: h.may_be_told?.words ?? 'May not be told about care.', late: h.may_be_told?.basis === 'none' || !h.may_be_told, end: h.phone ? formatPhone(h.phone) : undefined }))} /></Fold>}
      <Fold title={outreach ? 'Earlier tries' : 'Earlier contacts'} summary={outreach && d.episode ? `${d.episode.attempts}${d.episode.required ? ` of ${d.episode.required}` : ''}, ${d.episode.in_person} in person${d.nextAttemptOn ? `, next ${d.nextAttemptOn < d.today ? 'was due' : 'due'} ${formatDate(d.nextAttemptOn)}` : ''}` : d.attempts.length ? `Last ${nearDays(formatDateTime(d.attempts[0]!.attempted_at))}` : 'None yet'}>
        {rule && <p className="mc-quiet">{rule}</p>}
        {d.attempts.length > 0 && <Rows items={d.attempts.slice(0, 6).map((a) => ({ key: a.id, icon: WAY_ICON[a.method] ?? 'phone', tone: 'none', title: `${label('outreach_method', a.method)}: ${label('outreach_outcome', a.outcome_own ?? a.outcome).toLowerCase()}`, note: [formatDateTime(a.attempted_at), personName(a.staff_id), a.comment, a.consent_exception && `Without consent: ${a.consent_exception}`, a.corrects_id && 'Correction'].filter(Boolean).join(', '), end: corrected(a) ? 'Corrected' : undefined, actions: d.canLog && !corrected(a) ? <Button size="small" onClick={() => onCorrect(a)}>Correct</Button> : undefined }))} />}
      </Fold>
      {d.unableToReach.applies && <Fold title="Unable to reach" summary={d.unableToReach.review?.status === 'pending' ? 'Waiting for the supervisor' : d.unableToReach.eligible ? 'Can be proposed now' : 'More tries needed'}><UnableToReach memberId={memberId} state={d.unableToReach} canLog={d.canLog} /></Fold>}
    </Folds>
  );
}

/** What was logged, said in one line, with the one thing that usually comes next. */
function After({ logged, d, memberId, onClose, onAgain }: { logged: Logged; d: ContactContext; memberId: string; onClose: () => void; onAgain: () => void }) {
  const { option, can } = useMeta(); const navigate = useNavigate(); const note = useNoteFrom(memberId); const a = logged.attempt; const label = (list: string, v: string) => option(list, v)?.label ?? v; const [asking, setAsking] = useState(false);
  const go = (to: string) => { onClose(); void navigate(to); }; const reached = REACHED.includes(a.outcome); const outreach = isOutreach(d.episode?.stage);
  const served = logged.next.filter((n) => !n.path.startsWith('/notes/new') && !n.path.includes('contact=1')); const consent = served.find((n) => n.path.includes('chart-consents')); const visit = can('calendar_event.create') && `${memberAddress(memberId, 'visits')}&add=visit`;
  const steps: RowItem[] = [
    ...served.map((n): RowItem => ({ key: n.path, icon: n.path.includes('consents') ? 'signature' : n.path.startsWith('/closing') ? 'flag' : n.path.startsWith('/referrals') ? 'referrals' : 'edit', title: n.label, onClick: () => go(n.path) })),
    ...(can('note.create') && (reached || !outreach) ? [{ key: 'note', icon: 'note' as const, title: 'Write note', note: 'It starts with the day, the time and your words.', onClick: () => void note.start(a, d.episode).then((ok) => { if (ok) onClose(); }) }] : []),
    ...(visit && (reached || a.outcome === 'not_home') ? [{ key: 'visit', icon: 'calendar' as const, title: 'Book visit', onClick: () => go(visit) }] : []),
    ...(d.unableToReach.eligible && !reached ? [{ key: 'utr', icon: 'flag' as const, title: 'Propose “unable to reach”', note: 'Every try the plan asks for is made.', onClick: () => setAsking(true) }] : []),
  ];
  // The usual one first: what the member just decided, then the visit they agreed to, then the note.
  const first = consent ? consent.path : ['declined', 'wrong_number', 'deceased'].includes(a.outcome) && served[0] ? served[0].path : !reached && d.unableToReach.eligible ? 'utr' : a.outcome === 'booked' && visit ? 'visit' : reached ? 'note' : null;
  const lead = steps.find((s) => s.key === first); const others = steps.filter((s) => s !== lead); const e = d.episode;
  return (
    <Finished title={a.corrects_id ? 'Correction saved' : 'Contact saved'} next={asking ? <section className="mc-asking"><UnableToReach memberId={memberId} state={d.unableToReach} canLog open onDone={onClose} /></section> : lead && <Button type="primary" size="large" loading={note.busy !== null} onClick={lead.onClick}>{lead.title}</Button>} others={others} back={<Button type="link" onClick={onAgain}>Add another contact</Button>}>
      {label('outreach_method', a.method)}, {label('outreach_outcome', a.outcome_own ?? a.outcome).toLowerCase()}, {nearDays(formatDateTime(a.attempted_at))}{a.duration_minutes ? `, ${count(a.duration_minutes, 'minute')}` : ''}.
      {outreach && e?.required && !a.corrects_id ? ` ${e.attempts} of ${e.required} tries made.` : ''}{a.next_attempt_on ? ` Next ${outreach || NOT_REACHED.includes(a.outcome) ? 'try' : 'contact'} ${formatDate(a.next_attempt_on)}.` : ''}
    </Finished>
  );
}

export function ContactDialog({ memberId, method, correct, onClose }: { memberId: string; method?: string; /** The entry that is put right: the new one names it, and both stay on record. */ correct?: string; onClose: (logged: boolean) => void }) {
  const { option, picklist, can } = useMeta(); const phone = useSize() === 'phone'; const note = useNoteFrom(memberId); const q = useContactContext(memberId); const changed = useContactChanged(memberId); const [form] = Form.useForm<Values>(); const top = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [saved, setSaved] = useState(false); const [after, setAfter] = useState<Logged | null>(null); const [again, setAgain] = useState<string | null>(null);
  const [happened, setHappened] = useState(false); const [correcting, setCorrecting] = useState<string | null>(null); const [wide, setWide] = useState(false); const [other, setOther] = useState(false); const [refer, setRefer] = useState(false);
  const declinedBy = Form.useWatch('declinedBy', form); const agreed = Form.useWatch('agreed', form); const way = Form.useWatch('method', form); const picked = Form.useWatch('outcome', form); const used = Form.useWatch('contactUsed', form); const programs = Form.useWatch('startPrograms', form);
  const d = q.data; const label = (list: string, value: string) => option(list, value)?.label ?? value;
  // An outcome the agency added behaves as the built-in one it counts as.
  const all = picklist('outreach_outcome')?.options ?? []; const meaningOf = (value: string) => all.find((o) => o.value === value)?.counts_as ?? value; const outcome = picked ? meaningOf(picked) : picked;
  const enrolled = Boolean(d?.episode && !isOutreach(d.episode.stage)); const inPerson = isInPerson(way); const missed = Boolean(outcome && NOT_REACHED.includes(outcome));
  // Asked only when the member was reached on a case that is not enrolled and has not agreed yet.
  const askAgreed = Boolean(d?.episode && isOutreach(d.episode.stage) && !d.episode.agreed && outcome && ['reached', 'booked'].includes(outcome));

  useEffect(() => { if (outcome && NOT_REACHED.includes(outcome) && !form.getFieldValue('nextAttemptOn')) form.setFieldValue('nextAttemptOn', nextTry(agencyDay())); if (outcome && !NOT_REACHED.includes(outcome)) form.setFieldValue('nextAttemptOn', null); }, [outcome, form]);
  // What was used follows the way: an address for an email, a number for a call or text, nothing for a visit. What the person typed stays.
  useEffect(() => {
    if (!d || !way) return;
    const phones = [...(d.member.safe_phone ? [d.member.safe_phone] : [d.member.phone_no_calls ? null : d.member.phone, d.member.phone_alt_no_calls ? null : d.member.phone_alt]), ...d.helpers.map((h) => h.phone)].filter(Boolean).map((x) => formatPhone(x));
    const now = String(form.getFieldValue('contactUsed') ?? ''); if (now && now !== d.member.email && !phones.includes(now)) return;
    form.setFieldValue('contactUsed', way === 'email' ? d.member.email ?? undefined : ['phone', 'text'].includes(way) ? phones[0] : undefined);
  }, [way, d, form]);
  // The entry a person came to correct is filled in as it was logged.
  const fix = (a: Attempt) => { setCorrecting(a.id); setHappened(true); setWide(true); form.setFieldsValue({ method: a.method, outcome: a.outcome_own ?? a.outcome, attemptedAt: a.attempted_at, minutes: a.duration_minutes, comment: a.comment ?? undefined, contactUsed: a.contact_used ?? undefined, placeOfService: a.place_of_service ?? undefined, consentException: a.consent_exception ?? undefined }); top.current?.scrollIntoView({ block: 'start' }); };
  const asked = useRef<string | null>(null); const was = useRecord('outreach_attempt', correct).data as unknown as Attempt | undefined;
  useEffect(() => { if (correct && was && d?.canLog && asked.current !== correct) { asked.current = correct; fix(was); } });
  useEffect(() => { if (problem || after) top.current?.scrollIntoView({ block: 'start' }); }, [problem, after]);

  // A way of reaching the member that their answers rule out cannot be chosen, and the reason is said once under the choices (MEMB-187).
  const closed: Record<string, string> = {};
  if (d) {
    const phones = [[d.member.phone, d.member.phone_no_calls], [d.member.phone_alt, d.member.phone_alt_no_calls]].filter(([p]) => p);
    if (phones.length && phones.every(([, no]) => no)) closed.phone = 'Phone: marked do not call.';
    if (d.member.text_gap) closed.text = d.member.ok_text === null ? 'Text: not asked yet.' : d.member.text_gap;
    if (d.member.email_gap) closed.email = d.member.ok_email === null ? 'Email: not asked yet.' : d.member.email_gap;
  }
  const noVoicemail = Boolean(d && way === 'phone' && !d.member.ok_voicemail); const cannot = Object.keys(closed).length > 0 || noVoicemail;
  // What the chosen way and outcome would go against, in the words the server uses. Only a contact that already took place gets this far.
  const gapWhy = way === 'text' && d?.member.text_gap ? d.member.text_gap : way === 'email' && d?.member.email_gap ? d.member.email_gap : way === 'phone' && closed.phone ? 'The member’s phone numbers are marked do not call.' : noVoicemail && outcome === 'left_message' ? 'The member has not agreed to voicemail.' : null;
  const gap = happened && gapWhy ? { why: gapWhy, counts: gapWhy.endsWith('voicemail.') } : null;
  // A main number marked do not call leaves the way to the person: nothing is chosen for them.
  const first = method && WAYS.includes(method) && !closed[method] ? method : d?.member.phone_no_calls ? undefined : closed.phone ? 'in_person' : 'phone';

  // Only outcomes that can happen this way; the seldom ones behind "More". What the agency added stands where the one it counts as stands.
  const fits = FITS[String(way ?? '')] ?? { usual: OUTCOMES, more: [] };
  const may = all.filter((o) => o.active !== false || o.value === picked).map((o) => ({ value: o.value, label: o.label, as: o.counts_as ?? o.value })).filter((o) => !(enrolled && !correcting && o.as === 'declined') && !(o.as === 'left_message' && noVoicemail && !happened));
  const rank = (as: string, list: string[]) => list.indexOf(as); const inOrder = (list: string[]) => may.filter((o) => list.includes(o.as)).sort((x, y) => rank(x.as, list) - rank(y.as, list) || Number(x.value !== x.as) - Number(y.value !== y.as));
  const usual = inOrder(fits.usual); const seldom = inOrder(fits.more); const shown = wide || seldom.some((o) => o.value === picked) ? [...usual, ...seldom] : usual;
  useEffect(() => { if (picked && !correcting && ![...usual, ...seldom].some((o) => o.value === picked)) form.setFieldValue('outcome', undefined); });

  const numbers = d ? [
    ...(d.member.safe_phone ? [{ value: formatPhone(d.member.safe_phone), label: `${formatPhone(d.member.safe_phone)}, safe number` }] : []),
    ...(d.member.phone && !d.member.phone_no_calls ? [{ value: formatPhone(d.member.phone), label: `${formatPhone(d.member.phone)}, main` }] : []), ...(d.member.phone_alt && !d.member.phone_alt_no_calls ? [{ value: formatPhone(d.member.phone_alt), label: `${formatPhone(d.member.phone_alt)}, other` }] : []),
    ...(d.member.email ? [{ value: d.member.email, label: d.member.email }] : []), ...d.helpers.filter((h) => h.phone).map((h) => ({ value: formatPhone(h.phone), label: `${formatPhone(h.phone)}, ${nameOf(h)}` })),
  ] : [];
  const lines = numbers.filter((n, i, list) => (way === 'email') === n.value.includes('@') && list.findIndex((x) => x.value === n.value) === i);
  const usesLine = !way || ['phone', 'text', 'email', 'video', 'collateral'].includes(String(way));

  // Somebody who was reached is written up at once: the note starts with what is typed here, so it is said once.
  const toNote = Boolean(outcome && REACHED.includes(outcome) && can('note.create') && !correcting);
  const save = async (then: 'close' | 'again' | 'note') => {
    let v: Values; try { v = await form.validateFields(); } catch (e) { const at = (e as { errorFields?: Array<{ name: Array<string | number> }> }).errorFields?.[0]?.name; if (at) form.scrollToField(at as never, { block: 'center' }); return; }
    setBusy(true); setProblem(null); const means = meaningOf(v.outcome);
    try {
      const result = await api<Logged>(`/api/members/${memberId}/contact`, { json: {
        agreed: askAgreed ? v.agreed ?? null : null, consentBasis: askAgreed && v.agreed === 'yes' ? v.consentBasis ?? null : null, method: v.method, tookPlace: v.method === 'collateral' ? v.tookPlace ?? null : null, outcome: v.outcome, attemptedAt: new Date(v.attemptedAt).toISOString(), minutes: v.minutes ?? null, contactUsed: usesLine ? v.contactUsed?.trim() || null : null,
        placeOfService: inPerson ? v.placeOfService ?? null : null, startPrograms: inPerson ? v.startPrograms ?? [] : [], startReason: inPerson && v.startPrograms?.length ? v.startReason?.trim() || null : null, mobileTeam: inPerson ? v.mobileTeam === true : null,
        nextAttemptOn: v.nextAttemptOn ? v.nextAttemptOn.format('YYYY-MM-DD') : null, comment: v.comment?.trim() || null, source: 'quick_capture', correctsId: correcting, declinedBy: means === 'declined' ? v.declinedBy ?? 'member' : null, declinedContactId: v.declinedBy === 'representative' ? v.declinedContactId ?? null : null, wantsOtherPrograms: means === 'declined' ? v.wantsOtherPrograms ?? false : null, consentException: gap ? v.consentException?.trim() || null : null,
      } });
      await changed(); setSaved(true); setCorrecting(null);
      if (then === 'note') { if (!(await note.start(result.attempt, d?.episode ?? null))) setAfter(result); return; }
      if (then === 'again') { setAgain(`${label('outreach_method', v.method)}, ${label('outreach_outcome', v.outcome).toLowerCase()}`); form.resetFields(['outcome', 'minutes', 'comment', 'nextAttemptOn', 'consentException', 'agreed', 'consentBasis']); form.setFieldValue('attemptedAt', new Date().toISOString()); top.current?.scrollIntoView({ block: 'start' }); } else setAfter(result);
    } catch (e) { setProblem(e instanceof Error ? e.message : 'The contact could not be saved. Try again.'); } finally { setBusy(false); }
  };
  const close = () => onClose(saved); const title = `${correcting ? 'Correct a contact' : 'Add a contact'}${d ? ` with ${d.member.name}` : ''}`;
  const tiles = (options: Array<{ value: string; label: string; disabled?: boolean; icon?: ReactNode }>, columns = phone ? 2 : 3) => <Radio.Group className={`cl-choices is-${columns}`}>{options.map((o) => <Radio key={o.value} value={o.value} disabled={o.disabled} className="cl-choice"><span className="l-flex l-mid l-g8">{o.icon}{o.label}</span></Radio>)}</Radio.Group>;
  return (
    <Drawer open size={after ? 640 : 960} title={title} rootClassName="mc-drawer" onClose={close} destroyOnHidden
      footer={after || !d?.canLog ? <div className="mc-foot"><Button onClick={close}>Close</Button></div> : <div className="mc-foot">
        <span>{toNote ? <Button data-saves loading={busy} onClick={() => void save('close')}>Save without a note</Button> : <Button data-saves loading={busy} onClick={() => void save('again')}>Save and add another</Button>}</span>
        <Button onClick={close}>{saved ? 'Close' : 'Cancel'}</Button>
        <Button type="primary" loading={busy || note.busy !== null} onClick={() => void save(toNote ? 'note' : 'close')}>{correcting ? 'Save correction' : toNote ? 'Save and write note' : 'Save'}</Button>
      </div>}>
      <div ref={top} className="mc-top" />
      {q.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : q.error || !d ? <Nothing title="The contact details could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error | null)?.message}</Nothing>
        : after ? <After logged={after} d={d} memberId={memberId} onClose={() => onClose(true)} onAgain={() => { setAfter(null); form.resetFields(); form.setFieldValue('attemptedAt', new Date().toISOString()); }} /> : (
          <div className="mc is-two">
            <HowSafe d={d} memberId={memberId} />
            {d.canLog && (
              <Form form={form} layout="vertical" className="mc-form iv-tool" initialValues={{ method: first, attemptedAt: new Date().toISOString(), contactUsed: numbers[0]?.value }}>
                <Notice of={[problem && { tone: 'bad', title: problem }, correcting && { tone: 'info', title: 'You are correcting an earlier entry', why: 'Both stay on record. This one is counted.', action: <Button size="small" onClick={() => { setCorrecting(null); setHappened(false); form.resetFields(); }}>Add a new one instead</Button> }]} />
                {again && !problem && <p className="mc-done" role="status"><Icon name="ok" />Saved: {again}. Now the next one.</p>}
                {can('note.create') && !correcting && <p className="mc-used">Nobody contacted? <Link to={`/notes/new?member=${memberId}${d.episode ? `&episode=${d.episode.id}` : ''}`}>Write only a note</Link></p>}
                <Form.Item name="method" label="How" extra={!happened && Object.keys(closed).length ? Object.values(closed).join(' ') : undefined} rules={[{ required: true, message: 'Choose how you made contact.' }]}>
                  {tiles(WAYS.map((value) => ({ value, disabled: !happened && Boolean(closed[value]), label: label('outreach_method', value), icon: <Icon name={WAY_ICON[value]!} /> })))}
                </Form.Item>
                {way === 'collateral' && <Form.Item name="tookPlace" label="How did you talk with them" rules={[{ required: true, message: 'Choose how you talked with them.' }]}>{tiles((picklist('contact_took_place')?.options ?? []).map((o) => ({ value: o.value, label: o.label })))}</Form.Item>}
                <Form.Item name="outcome" label="What happened" extra={!happened && noVoicemail ? 'A message cannot be chosen: the member has not agreed to voicemail.' : undefined} rules={[{ required: true, message: 'Choose what happened.' }]}>{tiles(shown)}</Form.Item>
                {shown.length === usual.length && seldom.length > 0 && <Button type="link" className="mc-more" onClick={() => setWide(true)}>More answers</Button>}
                {cannot && <Form.Item className="mc-tight"><Checkbox checked={happened} onChange={(e) => { setHappened(e.target.checked); if (!e.target.checked) { if (closed[String(way)]) form.setFieldValue('method', first); if (noVoicemail && outcome === 'left_message') form.setFieldValue('outcome', undefined); } }}>Record a contact that already took place</Checkbox></Form.Item>}
                {gap && <>
                  <Notice of={[{ tone: 'warn', title: gap.why, why: gap.counts ? 'The call counts. The reason for the message is kept with it.' : 'It is kept on record and does not count as an outreach attempt or toward billing.' }]} />
                  <Form.Item name="consentException" label="Reason for the contact" rules={[{ required: true, whitespace: true, message: 'Reason for the contact is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={2000} placeholder="For example, the member texted first" /></Form.Item>
                </>}
                <div className="mc-row">
                  <Form.Item name="attemptedAt" label="When" rules={[{ required: true, message: 'Date and time is required.' }]}><DateInput max="today" showTime /></Form.Item>
                  <Form.Item name="minutes" label="Minutes"><InputNumber min={0} max={600} className="ss-full" /></Form.Item>
                </div>
                {usesLine && (lines.length > 1 && !other ? <Form.Item name="contactUsed" label={way === 'email' ? 'Address used' : 'Number used'}>{tiles(lines)}</Form.Item>
                  : used && !other ? <><Form.Item name="contactUsed" hidden><Input /></Form.Item><p className="mc-used">{way === 'email' ? 'Address used' : 'Number used'}: <b>{used}</b> <Button type="link" size="small" onClick={() => setOther(true)}>Change</Button></p></>
                    : <Form.Item name="contactUsed" label={way === 'email' ? 'Address used' : 'Number used'}><Input /></Form.Item>)}
                {inPerson && <>
                  <Form.Item name="placeOfService" label="Where you met" rules={[{ required: true, message: 'Choose where you met.' }]}><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Select" options={(picklist('place_of_service')?.options ?? []).filter((o) => o.active !== false && !['02', '10'].includes(o.value)).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
                  <Form.Item name="mobileTeam" valuePropName="checked" className="mc-tight"><Checkbox onChange={(e) => { if (e.target.checked && !form.getFieldValue('placeOfService')) form.setFieldValue('placeOfService', '15'); }}>A mobile team went to the member</Checkbox></Form.Item>
                </>}
                <AiTextItem name="comment" label={outcome === 'declined' ? 'Reason, in the member’s words' : toNote ? 'What was said. It starts the note.' : reachedWords(outcome)} memberId={memberId} rows={3} rules={[{ required: outcome === 'declined', whitespace: true, message: 'Reason is required.' }]} maxLength={4000} />
                <section className="mc-next">
                  <h3>What comes next</h3>
                  {outcome === 'declined' && <>
                    <Form.Item name="declinedBy" label="Who decided" initialValue="member">{tiles([{ value: 'member', label: 'The member' }, { value: 'representative', label: 'An authorized representative' }])}</Form.Item>
                    {declinedBy === 'representative' && <Form.Item name="declinedContactId" label="Representative" rules={[{ required: true, message: 'Representative is required.' }]} extra={d.helpers.length ? 'Only people whose legal authority has been verified.' : 'Nobody is on file. Add the person under Details and family.'}>{tiles(d.helpers.map((h) => ({ value: h.id, label: nameOf(h) })))}</Form.Item>}
                    <Form.Item name="wantsOtherPrograms" valuePropName="checked" className="mc-tight"><Checkbox>Wants to hear about other programs</Checkbox></Form.Item>
                  </>}
                  {askAgreed && <Form.Item name="agreed" label="Did they agree to take part" rules={[{ required: true, message: 'Choose whether they agreed.' }]} extra="“Agreed” sets the case to Accepted from this day.">{tiles([{ value: 'yes', label: 'Agreed' }, { value: 'not_yet', label: 'Not yet' }])}</Form.Item>}
                  {askAgreed && agreed === 'yes' && <Form.Item name="consentBasis" label="Who agreed" extra="If blank, an adult member is recorded as having agreed."><Select allowClear placeholder="The adult member" options={(picklist('participation_basis')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
                  <Form.Item name="nextAttemptOn" label={missed || !enrolled ? 'Next try' : 'Next contact'} extra={missed ? 'Set to two working days from now. Change it if you like.' : undefined}><DatePicker format={DATE_FORMATS} disabledDate={(x) => x.isBefore(agencyDay(), 'day')} className="ss-full" /></Form.Item>
                  {inPerson && (d.startable?.length ?? 0) > 0 && (refer || programs?.length ? <>
                    <Form.Item name="startPrograms" label="Start a referral to"><Select mode="multiple" allowClear placeholder="Select" optionFilterProp="label" options={d.startable!.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
                    {Boolean(programs?.length) && <Form.Item name="startReason" label="Reason for the referral" rules={[{ required: true, whitespace: true, message: 'Reason for the referral is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} /></Form.Item>}
                  </> : <Button type="link" className="mc-more" icon={<Icon name="plus" />} onClick={() => setRefer(true)}>Refer to another of our programs</Button>)}
                </section>
              </Form>
            )}
            {!d.canLog && <Notice of={[{ tone: 'info', title: 'Your role cannot add contacts', why: 'An administrator can change that.' }]} />}
            <More d={d} memberId={memberId} onCorrect={fix} />
          </div>
        )}
    </Drawer>
  );
}
const reachedWords = (outcome: string | undefined) => (outcome && NOT_REACHED.includes(outcome) ? 'Comments' : 'What was said');
