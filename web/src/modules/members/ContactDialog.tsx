// Quick capture of one attempt to reach a member (flow c_plan, c_attempt, c_log). Before the person dials, it shows
// how and when it is safe to make contact and what was already tried; logging takes a method, an outcome and a save.
// Every attempt logged here is the same record the outreach count, the clocks, the workflow and billing read.
// Precedent: call logging in a CRM (Salesforce "Log a Call", HubSpot call outcome), with the outreach rules on top.
import { Dial } from '../../platform/Dial';
import { AiTextItem } from '../ai/AiTextItem';
import { CheckCircleFilled, StopOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Grid, Input, InputNumber, Modal, Radio, Select, Skeleton, Tag, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import type { Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, formatPhone, formatTime, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { DATE_FORMATS } from '../../lib/dates-input';
import { Fold } from '../../ui/Page';
import '../../styles/members.css';

export interface ContactContext {
  member: { id: string; name: string; text_gap: string | null; email_gap: string | null; phone: string | null; safe_phone?: string | null; phone_alt: string | null; email: string | null; language: string | null; best_time: string | null; preferred_contact: string | null; ok_voicemail: boolean | null; ok_text: boolean | null; ok_email: boolean | null; ok_mail: boolean | null; phone_no_calls: boolean; phone_alt_no_calls: boolean; phone_alt_ok_voicemail: boolean | null; quiet_start: string | null; quiet_end: string | null; no_fixed_address: boolean; location_notes: string | null; location_times?: string | null; location_ask_for?: string | null; mail_returned_on?: string | null; safety_hold: boolean };
  notes: string[]; cautions: string[]; helpers: Array<{ id: string; first_name: string | null; last_name: string | null; relationship: string | null; phone: string | null; may_discuss: boolean | null; language: string | null; may_be_told: { words: string; basis: 'consent' | 'authority' | 'emergency' | 'none' } | null }>;
  episode: null | { id: string; number: string; stage: string; agreed: boolean; attempts: number; required: number | null; in_person: number; minimum_met: boolean; started: string | null; last_contact_on: string | null; engagement_status: string | null };
  referralId: string | null; nextAttemptOn: string | null; today: string; canLog: boolean; startable?: Array<{ id: string; name: string; type: string }>;
  unableToReach: { applies: boolean; eligible: boolean; needs: string[]; review: null | { id: string; status: string; comment: string | null } };
  cadence: null | { attempts: number; days: number | null; spacing: number | null; methods: number | null; confirmed: boolean; source: string | null };
  attempts: Array<{ id: string; attempted_at: string; method: string; outcome: string; outcome_own?: string | null; staff_id: string | null; duration_minutes: number | null; comment: string | null; next_attempt_on: string | null; contact_used: string | null; source: string | null; consent_exception: string | null; corrects_id: string | null }>;
}
interface Values { declinedBy?: 'member' | 'representative'; declinedContactId?: string; wantsOtherPrograms?: boolean; mobileTeam?: boolean; startPrograms?: string[]; startReason?: string; tookPlace?: string; consentException?: string; agreed?: 'yes' | 'not_yet'; consentBasis?: string; placeOfService?: string | null; method: string; outcome: string; attemptedAt: string; minutes?: number | null; contactUsed?: string; nextAttemptOn?: Dayjs | null; comment?: string }

const METHODS = ['phone', 'text', 'email', 'in_person', 'street', 'video', 'mail', 'collateral'];
const OUTCOMES = ['reached', 'reached_helper', 'left_message', 'no_answer', 'wrong_number', 'not_home', 'declined', 'do_not_call', 'booked', 'deceased', 'refused_contact', 'other'];
const NOT_REACHED = ['left_message', 'no_answer', 'not_home'];
/** Two working days on, skipping the weekend: a reasonable next try that the person can change. */
const nextTry = (from: Dayjs) => { let d = from; let left = 2; while (left > 0) { d = d.add(1, 'day'); if (d.day() !== 0 && d.day() !== 6) left -= 1; } return d; };

export function ContactDialog({ memberId, method, onClose }: { memberId: string; method?: string; onClose: (logged: boolean) => void }) {
  const { message, notification } = App.useApp();
  const { option, picklist, personName } = useMeta();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['member-contact', memberId], queryFn: () => api<ContactContext>(`/api/members/${memberId}/contact`) });
  const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false);
  const phone = !Grid.useBreakpoint().md;
  const [problem, setProblem] = useState<string | null>(null);
  const [logged, setLogged] = useState(false);
  const [proposing, setProposing] = useState(false);
  const [why, setWhy] = useState('');
  const [happened, setHappened] = useState(false);
  const [correcting, setCorrecting] = useState<string | null>(null);
  const declinedBy = Form.useWatch('declinedBy', form); const agreed = Form.useWatch('agreed', form);
  const chosenMethod = Form.useWatch('method', form);
  const picked = Form.useWatch('outcome', form);
  // An outcome the agency added behaves as the built-in one it counts as.
  const meaningOf = (value: string) => picklist('outreach_outcome')?.options.find((o) => o.value === value)?.counts_as ?? value;
  const outcome = picked ? meaningOf(picked) : picked;
  // The usual ones in the order of a call, then what the agency added to its list.
  const listed = (picklist('outreach_outcome')?.options ?? []).filter((o) => o.active !== false).map((o) => o.value); const outcomes = [...OUTCOMES.filter((v) => listed.includes(v)), ...listed.filter((v) => !OUTCOMES.includes(v))];
  const d = q.data;
  // Outreach ends with the enrollment. After it, a call is a contact, and services are not declined here but ended with the closing.
  const enrolled = Boolean(d?.episode && !['referral', 'outreach'].includes(d.episode.stage)); const name = enrolled ? 'Log contact' : 'Log outreach attempt'; const saved = enrolled ? 'Contact logged' : 'Outreach attempt logged';
  // Meeting in person can be at the office, at home, at a shelter or on the street: the place is asked, never guessed, because the charge needs it.
  const inPerson = ['in_person', 'street'].includes(String(chosenMethod ?? ''));
  const label = (list: string, value: string) => option(list, value)?.label ?? value;
  // Asked only when the member was reached on a case that is not enrolled and has not agreed yet.
  const askAgreed = Boolean(d?.episode && ['referral', 'outreach'].includes(d.episode.stage) && !d.episode.agreed && outcome && ['reached', 'booked'].includes(outcome));
  const askAgreedNow = askAgreed;

  useEffect(() => { if (outcome && NOT_REACHED.includes(outcome) && !form.getFieldValue('nextAttemptOn')) form.setFieldValue('nextAttemptOn', nextTry(agencyDay())); if (outcome && !NOT_REACHED.includes(outcome)) form.setFieldValue('nextAttemptOn', null); }, [outcome, form]);

  // What was used follows the method: an address for an email, a number for a call or text, nothing for a visit. What the person typed stays.
  useEffect(() => {
    if (!d || !chosenMethod) return;
    const phones = [...(d.member.safe_phone ? [d.member.safe_phone] : [d.member.phone_no_calls ? null : d.member.phone, d.member.phone_alt_no_calls ? null : d.member.phone_alt]), ...d.helpers.map((h) => h.phone)].filter(Boolean).map((x) => formatPhone(x));
    const now = String(form.getFieldValue('contactUsed') ?? '');
    if (now && now !== d.member.email && !phones.includes(now)) return;
    form.setFieldValue('contactUsed', chosenMethod === 'email' ? d.member.email ?? undefined : ['phone', 'text'].includes(chosenMethod) ? phones[0] : undefined);
  }, [chosenMethod, d, form]);

  const save = async (another: boolean) => {
    let values: Values;
    try { values = await form.validateFields(); } catch { return; }
    setBusy(true); setProblem(null);
    try {
      const result = await api<{ next: Array<{ label: string; path: string }> }>(`/api/members/${memberId}/contact`, { json: {
        agreed: askAgreedNow ? values.agreed ?? null : null, consentBasis: askAgreedNow && values.agreed === 'yes' ? values.consentBasis ?? null : null, method: values.method, tookPlace: values.method === 'collateral' ? values.tookPlace ?? null : null, outcome: values.outcome, attemptedAt: new Date(values.attemptedAt).toISOString(), minutes: values.minutes ?? null, contactUsed: values.contactUsed?.trim() || null, placeOfService: inPerson ? values.placeOfService ?? null : null, startPrograms: inPerson ? values.startPrograms ?? [] : [], startReason: inPerson && values.startPrograms?.length ? values.startReason?.trim() || null : null, mobileTeam: inPerson ? values.mobileTeam === true : null,
        nextAttemptOn: values.nextAttemptOn ? values.nextAttemptOn.format('YYYY-MM-DD') : null, comment: values.comment?.trim() || null, source: 'quick_capture', correctsId: correcting, declinedBy: meaningOf(values.outcome) === 'declined' ? values.declinedBy ?? 'member' : null, declinedContactId: values.declinedBy === 'representative' ? values.declinedContactId ?? null : null, wantsOtherPrograms: values.outcome === 'declined' ? values.wantsOtherPrograms ?? false : null, consentException: gap ? values.consentException?.trim() || null : null,
      } });
      await Promise.all([client.invalidateQueries({ queryKey: ['member-contact', memberId] }), client.invalidateQueries({ queryKey: ['activity', 'member', memberId] }), client.invalidateQueries({ queryKey: ['case', memberId] }), client.invalidateQueries({ queryKey: ['list'] })]);
      setLogged(true);
      setCorrecting(null);
      if (result.next.length) notification.success({ title: saved, description: <span className="l-grid l-g4">{result.next.map((n) => <Link key={n.path} to={n.path} onClick={() => notification.destroy()}>{n.label}</Link>)}</span>, duration: 12 });
      else void message.success(`${saved}.`);
      if (another) form.resetFields(['outcome', 'minutes', 'comment', 'nextAttemptOn', 'consentException']); else onClose(true);
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Outreach attempt could not be saved.'); }
    finally { setBusy(false); }
  };

  const numbers = d ? [
    ...(d.member.phone && !d.member.phone_no_calls ? [{ value: formatPhone(d.member.phone), label: `${formatPhone(d.member.phone)} · main` }] : []),
    ...(d.member.phone_alt && !d.member.phone_alt_no_calls ? [{ value: formatPhone(d.member.phone_alt), label: `${formatPhone(d.member.phone_alt)} · other` }] : []),
    ...(d.member.email ? [{ value: d.member.email, label: `${d.member.email} · email` }] : []),
    ...d.helpers.filter((h) => h.phone).map((h) => ({ value: formatPhone(h.phone), label: `${formatPhone(h.phone)} · ${[h.first_name, h.last_name].filter(Boolean).join(' ')}${h.relationship ? `, ${label('relationship', h.relationship)}` : ''}` })),
  ] : [];
  const flag = (ok: boolean | null, yes: string, no: string, unasked: string) => <Tag key={yes} color={ok ? 'green' : 'default'} variant="filled" icon={ok ? <CheckCircleFilled /> : ok === false ? <StopOutlined /> : undefined}>{ok ? yes : ok === false ? no : unasked}</Tag>;
  // A way of reaching the member that their answers rule out cannot be chosen, and the reason is said once under the choices (MEMB-187).
  const unavailable: Record<string, string> = {};
  if (d) {
    const phones = [[d.member.phone, d.member.phone_no_calls], [d.member.phone_alt, d.member.phone_alt_no_calls]].filter(([p]) => p);
    if (phones.length && phones.every(([, no]) => no)) unavailable.phone = 'Phone: marked do not call.';
    if (d.member.text_gap) unavailable.text = d.member.ok_text === null ? 'Text: not asked yet.' : d.member.text_gap;
    if (d.member.email_gap) unavailable.email = d.member.ok_email === null ? 'Email: not asked yet.' : d.member.email_gap;
  }
  // What the chosen method and outcome would go against, in the words the server uses. Only a contact that already took place gets this far.
  const voicemailGap = Boolean(d && chosenMethod === 'phone' && !d.member.ok_voicemail);
  const gapWhy = chosenMethod === 'text' && d?.member.text_gap ? d.member.text_gap : chosenMethod === 'email' && d?.member.email_gap ? d.member.email_gap
    : chosenMethod === 'phone' && unavailable.phone ? 'The member’s phone numbers are marked do not call.' : voicemailGap && outcome === 'left_message' ? 'The member has not agreed to voicemail.' : null;
  const gap = happened && gapWhy ? { why: gapWhy, counts: gapWhy.endsWith('voicemail.') } : null;
  const cannot = Object.keys(unavailable).length > 0 || voicemailGap;
  // A main number marked do not call leaves the method to the person: nothing is chosen for them.
  const first = method && METHODS.includes(method) && !unavailable[method] ? method : d?.member.phone_no_calls ? undefined : unavailable.phone ? 'in_person' : 'phone';

  // What can be chosen as used follows the method. One choice is filled in, a few are buttons, and a visit or a letter used none.
  const used = { show: !chosenMethod || ['phone', 'text', 'email', 'video', 'collateral'].includes(String(chosenMethod)),
    options: [...new Map(numbers.filter((n) => (chosenMethod === 'email') === n.value.includes('@')).map((n) => [n.value, n])).values()] };
  return (
    <Modal open title={d ? `${name}: ${d.member.name}` : name} width={860} onCancel={() => onClose(logged)} destroyOnHidden
      footer={d?.canLog ? [<Button key="cancel" onClick={() => onClose(logged)}>{logged ? 'Done' : 'Cancel'}</Button>, <Button data-saves key="another" loading={busy} onClick={() => void save(true)}>Save and log another</Button>, <Button key="save" type="primary" loading={busy} onClick={() => void save(false)}>Save</Button>] : [<Button key="close" onClick={() => onClose(logged)}>Close</Button>]}>
      {q.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : q.error || !d ? <Alert type="error" showIcon title="Contact details could not be loaded." description={(q.error as Error | null)?.message} /> : (
        <div className="cs-contact">
          {(() => {
            const alerts = <>
            {d.notes.map((n) => <Alert key={n} type="warning" showIcon title={n} />)}
            {d.cautions.map((c) => <Alert key={c} type="error" showIcon title={c} />)}
            </>;
            const rest = <>
            <Typography.Title level={5}>Contact details</Typography.Title>
            <dl className="cs-contact-facts">
              <dt>Main phone</dt><dd>{d.member.phone ? formatPhone(d.member.phone) : 'None'}{d.member.phone_no_calls && <Tag color="red" variant="filled">Do not call</Tag>}</dd>
              {d.member.phone_alt && <><dt>Other phone</dt><dd>{formatPhone(d.member.phone_alt)}{d.member.phone_alt_no_calls && <Tag color="red" variant="filled">Do not call</Tag>}</dd></>}
              {d.member.email && <><dt>Email</dt><dd>{d.member.email}</dd></>}
              <dt>Language</dt><dd>{d.member.language ? label('language', d.member.language) : 'Not recorded'}</dd>
              {d.member.preferred_contact && <><dt>Preferred contact method</dt><dd>{label('contact_method', d.member.preferred_contact)}</dd></>}
              {d.member.best_time && <><dt>Best time</dt><dd>{d.member.best_time}</dd></>}
              {d.member.quiet_start && d.member.quiet_end && <><dt>Quiet hours</dt><dd>{formatTime(d.member.quiet_start)} to {formatTime(d.member.quiet_end)}</dd></>}
              {(d.member.no_fixed_address || d.member.location_notes) && <><dt>Location notes</dt><dd>{d.member.location_notes || 'No fixed address'}</dd></>}
              {d.member.mail_returned_on && <><dt>Mail returned</dt><dd>{formatDate(d.member.mail_returned_on)}</dd></>}
              {d.member.location_times && <><dt>Usual days and times</dt><dd>{d.member.location_times}</dd></>}
              {d.member.location_ask_for && <><dt>Ask for</dt><dd>{d.member.location_ask_for}</dd></>}
            </dl>
            <div className="l-flex l-wrap l-g4">{flag(d.member.ok_voicemail, 'Voicemail OK', 'No voicemail', 'Voicemail: not asked')}{flag(d.member.ok_mail, 'Mail OK', 'No mail', 'Mail: not asked')}</div>
            {d.helpers.length > 0 && (
              <>
                <Typography.Title level={5}>Family and helpers</Typography.Title>
                <ul className="cs-contact-list l-list l-grid l-small l-g8">{d.helpers.map((h) => <li key={h.id}><strong>{[h.first_name, h.last_name].filter(Boolean).join(' ')}</strong>{h.relationship ? `, ${label('relationship', h.relationship)}` : ''}{h.phone ? ` · ${formatPhone(h.phone)}` : ''}<br /><Typography.Text type={h.may_be_told?.basis === 'none' ? 'danger' : 'secondary'}>{h.may_be_told?.words ?? 'May discuss care: no.'}</Typography.Text></li>)}</ul>
              </>
            )}
            <Typography.Title level={5}>Outreach attempts{d.episode && ['referral', 'outreach'].includes(d.episode.stage) ? `: ${d.episode.attempts}${d.episode.required ? ` of ${d.episode.required}` : ''} attempts, ${d.episode.in_person} in person` : ''}</Typography.Title>
            {d.cadence && d.episode && ['referral', 'outreach'].includes(d.episode.stage) && <Typography.Paragraph type="secondary">{[d.cadence.days && `${d.cadence.days} days of outreach`, d.cadence.spacing && `${d.cadence.spacing} days between attempts`, d.cadence.methods && `${d.cadence.methods} contact methods`].filter(Boolean).join(', ') || `${d.cadence.attempts} attempts`}. {d.cadence.confirmed ? 'Confirmed for this plan.' : 'Agency setting, not a plan deadline.'}{d.cadence.source ? ` Source: ${d.cadence.source}.` : ''}</Typography.Paragraph>}
            {d.nextAttemptOn && <Typography.Paragraph type={d.nextAttemptOn < d.today ? 'danger' : 'secondary'}>Next attempt {d.nextAttemptOn < d.today ? 'overdue' : 'due'} {formatDate(d.nextAttemptOn)}</Typography.Paragraph>}
            {d.attempts.length === 0 ? <Typography.Text type="secondary">{enrolled ? 'No contacts yet' : 'No outreach attempts yet'}</Typography.Text> : (
              <ul className="cs-contact-list l-list l-grid l-small l-g8">{d.attempts.slice(0, 6).map((a) => <li key={a.id} className={d.attempts.some((x) => x.corrects_id === a.id) ? 'cs-corrected' : undefined}><strong>{label('outreach_method', a.method)}</strong>: {label('outreach_outcome', a.outcome_own ?? a.outcome)}<br /><Typography.Text type="secondary">{formatDateTime(a.attempted_at)} · {personName(a.staff_id) || 'Unknown'}{a.comment ? ` · ${a.comment}` : ''}{a.consent_exception ? ` · Without consent: ${a.consent_exception}` : ''}{d.attempts.some((x) => x.corrects_id === a.id) ? ' · Corrected' : ''}{a.corrects_id ? ' · Correction' : ''}</Typography.Text>{d.canLog && !d.attempts.some((x) => x.corrects_id === a.id) && <Button type="link" size="small" onClick={() => { setCorrecting(a.id); form.setFieldsValue({ method: a.method, outcome: a.outcome, attemptedAt: a.attempted_at, minutes: a.duration_minutes, comment: a.comment ?? undefined, contactUsed: a.contact_used ?? undefined }); }}>Correct</Button>}</li>)}</ul>
            )}
            {d.unableToReach.applies && (
              <div className="cs-utr">
                <Typography.Title level={5}>Unable to reach</Typography.Title>
                {d.unableToReach.review?.status === 'pending' ? <Tag color="gold" variant="filled">Proposed: pending supervisor review</Tag>
                  : d.unableToReach.eligible || proposing ? (
                    <>
                      {d.unableToReach.review?.status === 'returned' && <Typography.Paragraph type="secondary">Supervisor returned for more outreach{d.unableToReach.review.comment ? `: ${d.unableToReach.review.comment}` : ''}</Typography.Paragraph>}
                      <Typography.Paragraph type="secondary">{d.unableToReach.eligible ? 'Minimum outreach is met. The supervisor decides before the case closes.' : `Still missing: ${d.unableToReach.needs.join('; ')}. Explain why it can’t wait. Your supervisor sees both.`}</Typography.Paragraph>
                      {proposing ? (
                        <>
                          <Input.TextArea value={why} onChange={(e) => setWhy(e.target.value)} maxLength={2000} autoSize={{ minRows: 2, maxRows: 5 }} placeholder="Reason" aria-label="Reason" />
                          <Button type="primary" loading={busy} disabled={!why.trim()} onClick={() => { setBusy(true); setProblem(null); api(`/api/members/${memberId}/unable-to-reach`, { json: { note: why.trim(), early: d.unableToReach.eligible ? null : why.trim() } }).then(async () => { setProposing(false); setWhy(''); setLogged(true); void message.success('Sent to supervisor.'); await client.invalidateQueries({ queryKey: ['member-contact', memberId] }); }).catch((e: unknown) => setProblem(e instanceof Error ? e.message : 'Proposal could not be sent.')).finally(() => setBusy(false)); }}>Send to supervisor</Button>
                        </>
                      ) : d.canLog && <Button onClick={() => setProposing(true)}>Propose unable to reach</Button>}
                    </>
                  ) : (
                    <>
                      <Typography.Paragraph type="secondary">Missing: {d.unableToReach.needs.join('; ')}.</Typography.Paragraph>
                      {d.canLog && !d.unableToReach.needs.some((n) => n.startsWith('nothing')) && <Button type="link" onClick={() => setProposing(true)}>Propose before the minimum</Button>}
                    </>
                  )}
              </div>
            )}
            </>;
            return phone
              ? <section className="cs-contact-how" aria-label="Contact details">{alerts}<p className="cs-contact-number"><Dial of={d.member} />{!d.member.safe_phone && d.member.phone_no_calls && <Tag color="red" variant="filled">Do not call</Tag>}</p><Fold title="Details, family and earlier attempts">{rest}</Fold></section>
              : <section className="cs-contact-how" aria-label="Contact details">{alerts}{rest}</section>;
          })()}
          {d.canLog && (
            <Form form={form} layout="vertical" requiredMark={false} className="cs-contact-form" initialValues={{ method: first, attemptedAt: new Date().toISOString(), contactUsed: numbers[0]?.value }}>
              {problem && <Alert type="error" showIcon title={problem} />}
              {correcting && <Alert type="info" showIcon title="Correcting an earlier attempt" description="Both stay on record; this one is counted." action={<Button size="small" onClick={() => { setCorrecting(null); form.resetFields(); }}>Cancel correction</Button>} />}
              <Form.Item name="method" label="Contact method" extra={!happened && Object.keys(unavailable).length ? Object.values(unavailable).join(' ') : undefined} rules={[{ required: true, message: 'Contact method is required.' }]}>
                <Radio.Group optionType="button" className="cs-choices l-flex l-wrap l-g6" options={METHODS.map((value) => ({ value, disabled: !happened && Boolean(unavailable[value]), label: (picklist('outreach_method')?.options.find((o) => o.value === value)?.label ?? value) }))} />
              </Form.Item>
              {chosenMethod === 'collateral' && <Form.Item name="tookPlace" label="Contact method" rules={[{ required: true, message: 'Contact method is required.' }]}><Radio.Group optionType="button" className="cs-choices l-flex l-wrap l-g6" options={(picklist('contact_took_place')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
              <Form.Item name="outcome" label="Outcome" extra={!happened && voicemailGap ? 'Left message: the member has not agreed to voicemail.' : undefined} rules={[{ required: true, message: 'Outcome is required.' }]}>
                <Radio.Group optionType="button" className="cs-choices l-flex l-wrap l-g6" options={outcomes.filter((value) => !(enrolled && !correcting && meaningOf(value) === 'declined') && !(meaningOf(value) === 'left_message' && voicemailGap && !happened)).map((value) => ({ value, label: picklist('outreach_outcome')?.options.find((o) => o.value === value)?.label ?? value }))} />
              </Form.Item>
              {cannot && (
                <Form.Item>
                  <Checkbox checked={happened} onChange={(e) => { setHappened(e.target.checked); if (!e.target.checked) { if (unavailable[String(chosenMethod)]) form.setFieldValue('method', first); if (voicemailGap && outcome === 'left_message') form.setFieldValue('outcome', undefined); } }}>Record a contact that already took place</Checkbox>
                </Form.Item>
              )}
              {gap && (
                <>
                  <Alert type="warning" showIcon title={`${gap.why} ${gap.counts ? 'The call counts; the reason for the message is kept with it.' : 'It is kept on record and does not count as an outreach attempt or toward billing.'}`} />
                  <Form.Item name="consentException" label="Reason for contact" rules={[{ required: true, whitespace: true, message: 'Reason for contact is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={2000} placeholder="For example, the member texted first" /></Form.Item>
                </>
              )}
              {outcome === 'declined' && (
                <>
                  <Form.Item name="declinedBy" label="Decision made by" initialValue="member">
                    <Radio.Group options={[{ value: 'member', label: 'The member' }, { value: 'representative', label: 'An authorized representative' }]} />
                  </Form.Item>
                  {declinedBy === 'representative' && <Form.Item name="declinedContactId" label="Representative" rules={[{ required: true, message: 'Representative is required.' }]} extra="Only people whose legal authority has been verified"><Radio.Group optionType="button" className="cs-choices l-flex l-wrap l-g6" options={d.helpers.map((h) => ({ value: h.id, label: [h.first_name, h.last_name].filter(Boolean).join(' ') }))} /></Form.Item>}
                  <Form.Item name="wantsOtherPrograms" valuePropName="checked"><Checkbox>Wants to hear about other programs</Checkbox></Form.Item>
                </>
              )}
              {askAgreed && (
                <Form.Item name="agreed" label="ECM agreement" rules={[{ required: true, message: 'ECM agreement is required.' }]} extra="Agreed sets the case to Accepted from this date.">
                  <Radio.Group options={[{ value: 'yes', label: 'Agreed' }, { value: 'not_yet', label: 'Undecided' }]} />
                </Form.Item>
              )}
              {askAgreed && agreed === 'yes' && (
                <Form.Item name="consentBasis" label="Agreed by" extra="If blank, an adult member is recorded as having agreed.">
                  <Select allowClear placeholder="The adult member" options={(picklist('participation_basis')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />
                </Form.Item>
              )}
              <div className="cs-contact-row">
                <Form.Item name="attemptedAt" label="Date and time" rules={[{ required: true, message: 'Date and time is required.' }]}><DateInput max="today" showTime /></Form.Item>
                <Form.Item name="minutes" label="Minutes"><InputNumber min={0} max={600} className="ss-full" /></Form.Item>
              </div>
              {inPerson && (
                <>
                <Form.Item name="mobileTeam" valuePropName="checked"><Checkbox onChange={(e) => { if (e.target.checked && !form.getFieldValue('placeOfService')) form.setFieldValue('placeOfService', '15'); }}>A mobile team went to the member</Checkbox></Form.Item>
                <Form.Item name="placeOfService" label="Place of service" rules={[{ required: true, message: 'Place of service is required.' }]}>
                  <Select showSearch optionFilterProp="label" placeholder="Select" options={(picklist('place_of_service')?.options ?? []).filter((o) => o.active !== false && !['02', '10'].includes(o.value)).map((o) => ({ value: o.value, label: o.label }))} />
                </Form.Item>
                {(d.startable?.length ?? 0) > 0 && <Form.Item name="startPrograms" label="Start a referral to"><Select mode="multiple" allowClear placeholder="Select" optionFilterProp="label" options={d.startable!.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>}
                <Form.Item noStyle shouldUpdate={(a, b) => a.startPrograms !== b.startPrograms}>{({ getFieldValue }) => ((getFieldValue('startPrograms') as string[] | undefined)?.length ? <Form.Item name="startReason" label="Reason for referral" rules={[{ required: true, whitespace: true, message: 'Reason for referral is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} /></Form.Item> : null)}</Form.Item>
                </>
              )}
              <div className="cs-contact-row">
                {used.show && <Form.Item name="contactUsed" label={chosenMethod === 'email' ? 'Email address used' : 'Number used'}>{used.options.length > 1 ? <Radio.Group optionType="button" className="cs-choices l-flex l-wrap l-g6" options={used.options} /> : <Input />}</Form.Item>}
                <Form.Item name="nextAttemptOn" label="Next attempt" extra={outcome && NOT_REACHED.includes(outcome) ? 'Defaults to two working days out.' : undefined}><DatePicker format={DATE_FORMATS} disabledDate={(x) => x.isBefore(agencyDay(), 'day')} className="ss-full" /></Form.Item>
              </div>
              <AiTextItem name="comment" label={outcome === 'declined' ? 'Reason, in the member’s words' : 'Comments'} memberId={memberId} rules={[{ required: outcome === 'declined', whitespace: true, message: 'Reason is required.' }]} maxLength={4000} />
            </Form>
          )}
        </div>
      )}
    </Modal>
  );
}
