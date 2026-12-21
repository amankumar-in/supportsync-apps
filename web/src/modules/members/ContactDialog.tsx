// Quick capture of one attempt to reach a member (flow c_plan, c_attempt, c_log). Before the person dials, it shows
// how and when it is safe to make contact and what was already tried; logging takes a method, an outcome and a save.
// Every attempt logged here is the same record the outreach count, the clocks, the workflow and billing read.
// Precedent: call logging in a CRM (Salesforce "Log a Call", HubSpot call outcome), with the outreach rules on top.
import { CheckCircleFilled, StopOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, AutoComplete, Button, DatePicker, Form, Input, InputNumber, Modal, Radio, Select, Skeleton, Tag, Typography } from 'antd';
import type { Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, formatPhone, formatTime, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import '../../styles/members.css';

export interface ContactContext {
  member: { id: string; name: string; phone: string | null; phone_alt: string | null; email: string | null; language: string | null; best_time: string | null; preferred_contact: string | null; ok_voicemail: boolean; ok_text: boolean; ok_email: boolean; ok_mail: boolean; quiet_start: string | null; quiet_end: string | null; no_fixed_address: boolean; location_notes: string | null; safety_hold: boolean };
  cautions: string[]; helpers: Array<{ id: string; first_name: string | null; last_name: string | null; relationship: string | null; phone: string | null; may_discuss: boolean | null; language: string | null }>;
  episode: null | { id: string; number: string; stage: string; attempts: number; required: number | null; in_person: number; minimum_met: boolean; started: string | null; last_contact_on: string | null; engagement_status: string | null };
  referralId: string | null; nextAttemptOn: string | null; today: string; canLog: boolean;
  unableToReach: { applies: boolean; eligible: boolean; needs: string[]; review: null | { id: string; status: string; comment: string | null } };
  attempts: Array<{ id: string; attempted_at: string; method: string; outcome: string; staff_id: string | null; duration_minutes: number | null; comment: string | null; next_attempt_on: string | null; contact_used: string | null; source: string | null }>;
}
interface Values { agreed?: 'yes' | 'not_yet'; placeOfService?: string | null; method: string; outcome: string; attemptedAt: string; minutes?: number | null; contactUsed?: string; nextAttemptOn?: Dayjs | null; comment?: string }

const METHODS = ['phone', 'text', 'email', 'in_person', 'street', 'video', 'mail', 'collateral'];
const OUTCOMES = ['reached', 'reached_helper', 'left_message', 'no_answer', 'wrong_number', 'not_home', 'declined', 'booked', 'deceased'];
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
  const [problem, setProblem] = useState<string | null>(null);
  const [logged, setLogged] = useState(false);
  const [proposing, setProposing] = useState(false);
  const [why, setWhy] = useState('');
  const chosenMethod = Form.useWatch('method', form);
  const outcome = Form.useWatch('outcome', form);
  const d = q.data;
  // Meeting in person can be at the office, at home, at a shelter or on the street: the place is asked, never guessed, because the charge needs it.
  const inPerson = ['in_person', 'street'].includes(String(chosenMethod ?? ''));
  const label = (list: string, value: string) => option(list, value)?.label ?? value;
  // Asked only when the member was reached on a case that is not enrolled and has not agreed yet.
  const askAgreed = Boolean(d?.episode && ['referral', 'outreach'].includes(d.episode.stage) && d.episode.engagement_status !== 'accepted' && outcome && ['reached', 'booked'].includes(outcome));
  const askAgreedNow = askAgreed;

  useEffect(() => { if (outcome && NOT_REACHED.includes(outcome) && !form.getFieldValue('nextAttemptOn')) form.setFieldValue('nextAttemptOn', nextTry(agencyDay())); if (outcome && !NOT_REACHED.includes(outcome)) form.setFieldValue('nextAttemptOn', null); }, [outcome, form]);

  const save = async (another: boolean) => {
    let values: Values;
    try { values = await form.validateFields(); } catch { return; }
    setBusy(true); setProblem(null);
    try {
      const result = await api<{ next: Array<{ label: string; path: string }> }>(`/api/members/${memberId}/contact`, { json: {
        agreed: askAgreedNow ? values.agreed ?? null : null, method: values.method, outcome: values.outcome, attemptedAt: new Date(values.attemptedAt).toISOString(), minutes: values.minutes ?? null, contactUsed: values.contactUsed?.trim() || null, placeOfService: inPerson ? values.placeOfService ?? null : null,
        nextAttemptOn: values.nextAttemptOn ? values.nextAttemptOn.format('YYYY-MM-DD') : null, comment: values.comment?.trim() || null, source: 'quick_capture',
      } });
      await Promise.all([client.invalidateQueries({ queryKey: ['member-contact', memberId] }), client.invalidateQueries({ queryKey: ['activity', 'member', memberId] }), client.invalidateQueries({ queryKey: ['case', memberId] }), client.invalidateQueries({ queryKey: ['list'] })]);
      setLogged(true);
      if (result.next.length) notification.success({ title: 'Attempt logged', description: <span className="cs-next">{result.next.map((n) => <Link key={n.path} to={n.path} onClick={() => notification.destroy()}>{n.label}</Link>)}</span>, duration: 12 });
      else void message.success('Attempt logged.');
      if (another) form.resetFields(['outcome', 'minutes', 'comment', 'nextAttemptOn']); else onClose(true);
    } catch (e) { setProblem(e instanceof Error ? e.message : 'The attempt could not be saved.'); }
    finally { setBusy(false); }
  };

  const numbers = d ? [
    ...(d.member.phone ? [{ value: formatPhone(d.member.phone), label: `${formatPhone(d.member.phone)} · main` }] : []),
    ...(d.member.phone_alt ? [{ value: formatPhone(d.member.phone_alt), label: `${formatPhone(d.member.phone_alt)} · other` }] : []),
    ...(d.member.email ? [{ value: d.member.email, label: `${d.member.email} · email` }] : []),
    ...d.helpers.filter((h) => h.phone).map((h) => ({ value: formatPhone(h.phone), label: `${formatPhone(h.phone)} · ${[h.first_name, h.last_name].filter(Boolean).join(' ')}${h.relationship ? `, ${label('relationship', h.relationship)}` : ''}` })),
  ] : [];
  const flag = (ok: boolean, yes: string, no: string) => <Tag key={yes} color={ok ? 'green' : 'default'} variant="filled" icon={ok ? <CheckCircleFilled /> : <StopOutlined />}>{ok ? yes : no}</Tag>;
  const blocked = chosenMethod === 'text' && d && !d.member.ok_text ? 'The member has not agreed to texting.' : chosenMethod === 'email' && d && !d.member.ok_email ? 'The member has not agreed to email.' : null;

  return (
    <Modal open title={d ? `Log a contact attempt: ${d.member.name}` : 'Log a contact attempt'} width={860} onCancel={() => onClose(logged)} destroyOnHidden
      footer={d?.canLog ? [<Button key="cancel" onClick={() => onClose(logged)}>{logged ? 'Done' : 'Cancel'}</Button>, <Button key="another" loading={busy} onClick={() => void save(true)}>Save and log another</Button>, <Button key="save" type="primary" loading={busy} onClick={() => void save(false)}>Save</Button>] : [<Button key="close" onClick={() => onClose(logged)}>Close</Button>]}>
      {q.isLoading ? <Skeleton active paragraph={{ rows: 8 }} /> : q.error || !d ? <Alert type="error" showIcon title="The member’s contact details could not be opened." description={(q.error as Error | null)?.message} /> : (
        <div className="cs-contact">
          <section className="cs-contact-how" aria-label="Before you make contact">
            {d.cautions.map((c) => <Alert key={c} type="error" showIcon title={c} />)}
            <Typography.Title level={5}>How to reach {d.member.name}</Typography.Title>
            <dl className="cs-contact-facts">
              <dt>Main phone</dt><dd>{d.member.phone ? formatPhone(d.member.phone) : 'None on file'}</dd>
              {d.member.phone_alt && <><dt>Other phone</dt><dd>{formatPhone(d.member.phone_alt)}</dd></>}
              {d.member.email && <><dt>Email</dt><dd>{d.member.email}</dd></>}
              <dt>Language</dt><dd>{d.member.language ? label('language', d.member.language) : 'Not recorded'}</dd>
              {d.member.preferred_contact && <><dt>Prefers</dt><dd>{label('contact_method', d.member.preferred_contact)}</dd></>}
              {d.member.best_time && <><dt>Best time</dt><dd>{d.member.best_time}</dd></>}
              {d.member.quiet_start && d.member.quiet_end && <><dt>Quiet hours</dt><dd>{formatTime(d.member.quiet_start)} to {formatTime(d.member.quiet_end)}</dd></>}
              {(d.member.no_fixed_address || d.member.location_notes) && <><dt>Where to find them</dt><dd>{d.member.location_notes || 'No fixed address'}</dd></>}
            </dl>
            <div className="cs-contact-flags">{flag(d.member.ok_voicemail, 'Voicemail OK', 'No voicemail')}{flag(d.member.ok_text, 'Texting OK', 'No texting')}{flag(d.member.ok_email, 'Email OK', 'No email')}{flag(d.member.ok_mail, 'Mail OK', 'No mail')}</div>
            {d.helpers.length > 0 && (
              <>
                <Typography.Title level={5}>Family and helpers</Typography.Title>
                <ul className="cs-contact-list">{d.helpers.map((h) => <li key={h.id}><strong>{[h.first_name, h.last_name].filter(Boolean).join(' ')}</strong>{h.relationship ? `, ${label('relationship', h.relationship)}` : ''}{h.phone ? ` · ${formatPhone(h.phone)}` : ''}<br /><Typography.Text type={h.may_discuss ? 'secondary' : 'danger'}>{h.may_discuss ? 'We may discuss care with them' : 'No permission to discuss care: ask only for the member'}</Typography.Text></li>)}</ul>
              </>
            )}
            <Typography.Title level={5}>Tried so far{d.episode && ['referral', 'outreach'].includes(d.episode.stage) ? `: ${d.episode.attempts}${d.episode.required ? ` of ${d.episode.required}` : ''} attempts, ${d.episode.in_person} in person` : ''}</Typography.Title>
            {d.nextAttemptOn && <Typography.Paragraph type={d.nextAttemptOn < d.today ? 'danger' : 'secondary'}>Next attempt {d.nextAttemptOn < d.today ? 'was due' : 'is due'} {formatDate(d.nextAttemptOn)}.</Typography.Paragraph>}
            {d.attempts.length === 0 ? <Typography.Text type="secondary">No attempt is logged yet.</Typography.Text> : (
              <ul className="cs-contact-list">{d.attempts.slice(0, 6).map((a) => <li key={a.id}><strong>{label('outreach_method', a.method)}</strong>: {label('outreach_outcome', a.outcome)}<br /><Typography.Text type="secondary">{formatDateTime(a.attempted_at)} · {personName(a.staff_id) || 'Someone'}{a.comment ? ` · ${a.comment}` : ''}</Typography.Text></li>)}</ul>
            )}
            {d.unableToReach.applies && (
              <div className="cs-utr">
                <Typography.Title level={5}>Unable to reach</Typography.Title>
                {d.unableToReach.review?.status === 'pending' ? <Tag color="gold" variant="filled">Proposed: waiting for the supervisor</Tag>
                  : d.unableToReach.eligible ? (
                    <>
                      {d.unableToReach.review?.status === 'returned' && <Typography.Paragraph type="secondary">The supervisor asked for more outreach{d.unableToReach.review.comment ? `: ${d.unableToReach.review.comment}` : '.'}</Typography.Paragraph>}
                      <Typography.Paragraph type="secondary">The plan’s minimum outreach is done. If more attempts would not help, propose it to the supervisor. Nothing closes until they decide.</Typography.Paragraph>
                      {proposing ? (
                        <>
                          <Input.TextArea value={why} onChange={(e) => setWhy(e.target.value)} maxLength={2000} autoSize={{ minRows: 2, maxRows: 5 }} placeholder="What was tried, and why more attempts would not help" aria-label="What was tried, and why more attempts would not help" />
                          <Button type="primary" loading={busy} disabled={!why.trim()} onClick={() => { setBusy(true); setProblem(null); api(`/api/members/${memberId}/unable-to-reach`, { json: { note: why.trim() } }).then(async () => { setProposing(false); setWhy(''); setLogged(true); void message.success('Sent to the supervisor.'); await client.invalidateQueries({ queryKey: ['member-contact', memberId] }); }).catch((e: unknown) => setProblem(e instanceof Error ? e.message : 'The proposal could not be sent.')).finally(() => setBusy(false)); }}>Send to the supervisor</Button>
                        </>
                      ) : d.canLog && <Button onClick={() => setProposing(true)}>Propose “unable to reach”</Button>}
                    </>
                  ) : <Typography.Paragraph type="secondary">Can be proposed after the plan’s minimum outreach. Still needed: {d.unableToReach.needs.join('; ')}.</Typography.Paragraph>}
              </div>
            )}
          </section>
          {d.canLog && (
            <Form form={form} layout="vertical" requiredMark={false} className="cs-contact-form" initialValues={{ method: method && METHODS.includes(method) ? method : 'phone', attemptedAt: new Date().toISOString(), contactUsed: method === 'email' ? d.member.email ?? undefined : d.member.phone ? formatPhone(d.member.phone) : undefined }}>
              {problem && <Alert type="error" showIcon title={problem} />}
              <Form.Item name="method" label="How" rules={[{ required: true }]}>
                <Radio.Group optionType="button" className="cs-choices" options={METHODS.map((value) => ({ value, label: (picklist('outreach_method')?.options.find((o) => o.value === value)?.label ?? value) }))} />
              </Form.Item>
              {blocked && <Alert type="warning" showIcon title={blocked} description="Log an attempt this way only if it was the member who wrote first." />}
              <Form.Item name="outcome" label="What happened" rules={[{ required: true, message: 'Choose what happened.' }]}>
                <Radio.Group optionType="button" className="cs-choices" options={OUTCOMES.filter((value) => !(value === 'left_message' && chosenMethod === 'phone' && !d.member.ok_voicemail)).map((value) => ({ value, label: picklist('outreach_outcome')?.options.find((o) => o.value === value)?.label ?? value }))} />
              </Form.Item>
              {askAgreed && (
                <Form.Item name="agreed" label="Did the member agree to take part in ECM?" rules={[{ required: true, message: 'Choose one. If the member said no, choose “Declined” above.' }]} extra="“Yes” marks the case as Accepted from this day. The consent form comes next.">
                  <Radio.Group options={[{ value: 'yes', label: 'Yes, they agreed' }, { value: 'not_yet', label: 'Not decided yet' }]} />
                </Form.Item>
              )}
              {chosenMethod === 'phone' && !d.member.ok_voicemail && <Typography.Paragraph type="secondary">“Left message” is not offered: the member has not agreed to voicemail.</Typography.Paragraph>}
              <div className="cs-contact-row">
                <Form.Item name="attemptedAt" label="When" rules={[{ required: true, message: 'Enter when.' }]}><DateInput showTime /></Form.Item>
                <Form.Item name="minutes" label="Minutes"><InputNumber min={0} max={600} className="cs-wide" /></Form.Item>
              </div>
              {inPerson && (
                <Form.Item name="placeOfService" label="Where you met" rules={[{ required: true, message: 'Choose where you met. The charge for this contact needs it.' }]}>
                  <Select showSearch optionFilterProp="label" placeholder="Choose the place" options={(picklist('place_of_service')?.options ?? []).filter((o) => o.active !== false && !['02', '10'].includes(o.value)).map((o) => ({ value: o.value, label: o.label }))} />
                </Form.Item>
              )}
              <div className="cs-contact-row">
                <Form.Item name="contactUsed" label="Number or address used"><AutoComplete options={numbers} placeholder="Choose or type" allowClear /></Form.Item>
                <Form.Item name="nextAttemptOn" label="Try again on" extra={outcome && NOT_REACHED.includes(outcome) ? 'Set two working days on. Change it if you agreed another time.' : undefined}><DatePicker format="MMM D, YYYY" disabledDate={(x) => x.isBefore(agencyDay(), 'day')} className="cs-wide" /></Form.Item>
              </div>
              <Form.Item name="comment" label="What happened, in a sentence"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} /></Form.Item>
            </Form>
          )}
        </div>
      )}
    </Modal>
  );
}
