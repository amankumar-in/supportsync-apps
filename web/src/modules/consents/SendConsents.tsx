// Gives consent forms to a member: which forms, who signs, in which language, and how. One packet, signed one after another.
// Precedent: DocuSign PowerForms and Epic Welcome e-signature packets. Staff never answer for the person who signs.
import { handOver } from '../../lib/handed';
import { App, Button, Checkbox, Drawer, Form, Input, Radio, Skeleton, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { Finished } from '../../ui/Cards';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice, Status } from '../../ui/Page';
import '../../styles/member-papers.css';
import { act } from '../cards/data';
import { errorText } from '../clinical/api';
import { AB133_QUESTIONS, isAscmiType } from '../clinical/consents/data';
import { printDocument } from '../documents/api';
import { LANGUAGE_NAME, useConsentOptions, type ConsentOptions, type Criteria, type FormLanguage, type OptionForm, type SentConsents } from './data';

/** Under the form's own name: the reason without the name, and without the list of blanks. */
const shortly = (f: OptionForm) => { const why = (f.languages.english.problem ?? '').replace(`${f.name} `, '').replace(`of ${f.name} `, '').split(':')[0]!.replace(/\.$/, ''); return why.charAt(0).toUpperCase() + why.slice(1); };
/** Releases to different recipients are different permissions and may wait side by side. The server refuses the same recipient twice. */
const severalAtOnce = (f: OptionForm) => f.consent_type === 'release_of_information';
interface Values {
  forms: string[]; signers: string[]; language: FormLanguage; english_if_missing?: boolean; delivery: 'send' | 'in_person' | 'paper'; criteria?: Partial<Criteria>; message?: string; needed_reason?: string; needed_by?: string | null; child_treatment?: boolean;
  release?: { categories?: string[]; recipient_name?: string; recipient_organization_id?: string | null; purpose?: string; expires_on?: string | null; expiry_event?: string; longer_asked?: boolean };
}
const signerKey = (s: ConsentOptions['signers'][number]) => (s.kind === 'member' ? 'member' : String(s.contact_id));

/** The two state data-sharing forms are one choice: the three AB 133 answers decide which is given. */
function choices(forms: OptionForm[]): OptionForm[] {
  const state = forms.filter((f) => isAscmiType(f.key)); if (state.length < 2) return forms;
  const first = state[0]!;
  const joined: OptionForm = { ...first, name: 'Data-sharing consent (ASCMI)', number: state.map((f) => f.number).join(' or '), on_file: state.some((f) => f.on_file), expected: state.some((f) => f.expected), waiting: state.find((f) => f.waiting)?.waiting ?? null };
  return forms.flatMap((f) => (f === first ? [joined] : isAscmiType(f.key) ? [] : [f]));
}

function SendForm({ options, preset, onSent, onClose }: { options: ConsentOptions; preset?: string | null; onSent: (sent: SentConsents, delivery: Values['delivery']) => void; onClose: () => void }) {
  const { picklist, can } = useMeta();
  const { modal } = App.useApp();
  const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const forms = choices(options.forms);
  const open = forms.filter((f) => !f.waiting || severalAtOnce(f));
  const usual = preset === 'release_of_information' ? open.find((f) => f.default_release && !f.on_file && !f.waiting && (!f.languages.english.problem || !f.languages.spanish.problem)) : undefined;
  const presetForm = usual ?? (preset ? open.find((f) => f.types.includes(preset) || (isAscmiType(preset) && isAscmiType(f.key))) : null);
  const usable = (f: OptionForm) => !f.languages.english.problem || !f.languages.spanish.problem;
  const start: Values = {
    forms: presetForm ? (usable(presetForm) ? [presetForm.key] : []) : preset === undefined || preset === null ? open.filter((f) => f.expected && !f.on_file && usable(f)).map((f) => f.key) : [],
    signers: options.signers.some((s) => s.kind === 'member' && !s.blocked) ? ['member'] : [], language: options.member.language, criteria: options.criteria ?? undefined,
    delivery: options.agreement.state === 'withdrawn' ? 'paper' : !options.member.email && !options.member.phone ? 'in_person' : 'send',
  };
  const picked = Form.useWatch('forms', form) ?? start.forms;
  const language = Form.useWatch('language', form) ?? start.language;
  const delivery = Form.useWatch('delivery', form) ?? start.delivery;
  const chosen = forms.filter((f) => picked.includes(f.key));
  const missing = chosen.filter((f) => f.languages[language].problem);
  const canFallBack = language === 'spanish' && missing.length > 0 && missing.every((f) => !f.languages.english.problem);
  const endEvent = Form.useWatch(['release', 'expiry_event'], form) as string | undefined;
  const ascmi = chosen.some((f) => isAscmiType(f.key)); const release = chosen.some((f) => f.consent_type === 'release_of_information');
  // One person signs for the member. Both sign only where the rule asks: a young child in substance use treatment, on the sharing form.
  const asked = Form.useWatch('child_treatment', form) as boolean | undefined;
  const askTreatment = ascmi && options.child_treatment.ask;
  const both = askTreatment && (Boolean(options.child_treatment.on_file) || asked === true);
  const childSigns = (s: ConsentOptions['signers'][number]) => Boolean(s.blocked && s.signs_too && both);
  const onlySharing = ascmi && chosen.every((f) => isAscmiType(f.key));
  const mayAlone = (s: ConsentOptions['signers'][number]) => Boolean(s.blocked && s.own_part2 && onlySharing);
  const signing = Form.useWatch('signers', form) ?? start.signers;
  const alone = signing.length === 1 && signing[0] === 'member' && options.signers.some((s) => s.kind === 'member' && mayAlone(s));
  // When both must sign, the child and the one adult who may are ticked; when not, the child comes off again.
  useEffect(() => {
    const now: string[] = form.getFieldValue('signers') ?? start.signers; const child = options.signers.find((s) => s.kind === 'member');
    if (!child?.blocked) return;
    const adult = options.signers.find((s) => s.kind === 'helper' && !s.blocked);
    const next = both ? ['member', ...(now.some((k) => k !== 'member') ? now.filter((k) => k !== 'member').slice(0, 1) : adult ? [signerKey(adult)] : [])] : now.filter((k) => k !== 'member');
    if (next.join() !== now.join()) form.setFieldValue('signers', next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [both]);
  const send = async (v: Values) => {
    setBusy(true); setProblem(null);
    try {
      const sent = await act<SentConsents>('send_consents', {
        child_treatment: askTreatment && !options.child_treatment.on_file ? v.child_treatment ?? null : null,
        member_id: options.member.id, forms: v.forms, signers: v.signers.map((k) => (k === 'member' ? { kind: 'member' } : { kind: 'helper', contact_id: k })), language: v.language, english_if_missing: Boolean(v.english_if_missing), delivery: v.delivery,
        criteria: ascmi ? v.criteria : null, message: v.delivery === 'send' ? v.message?.trim() || null : null, needed_reason: v.needed_reason?.trim() || null, needed_by: v.needed_by ?? null,
        release: release ? { categories: v.release?.categories ?? [], recipient_name: v.release?.recipient_name?.trim() || null, recipient_organization_id: v.release?.recipient_organization_id ?? null, purpose: v.release?.purpose?.trim() || null, expires_on: v.release?.expires_on ?? null, expiry_event: v.release?.expiry_event?.trim() || null, longer_asked: v.release?.longer_asked ?? null } : null,
      });
      onSent(sent, v.delivery);
    } catch (e) {
      setProblem(errorText(e));
      if (e instanceof ApiError) form.setFields(e.fields.map((f) => ({ name: f.path.split('.') as never, errors: [f.message] })));
    } finally { setBusy(false); }
  };
  const close = () => { if (!form.isFieldsTouched()) { onClose(); return; } modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }); };
  return (
    <Drawer open onClose={close} title="Ask for a signature" size={640} rootClassName="ss-form-drawer"
      footer={<div className="l-flex l-g8 l-end"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!open.length} onClick={() => form.submit()}>{delivery === 'send' ? 'Send for signature' : delivery === 'in_person' ? 'Start signing' : 'Prepare paper forms'}</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" initialValues={start} onFinish={(v) => void send(v)} scrollToFirstError>
        <Form.Item name="forms" label="Consent forms" rules={[{ required: true, type: 'array', min: 1, message: 'Select at least one consent form.' }]}>
          <Checkbox.Group className="cn-forms">
            {forms.map((f) => (
              <Checkbox key={f.key} value={f.key} disabled={(Boolean(f.waiting) && !severalAtOnce(f)) || !usable(f)}>
                <span className="cn-form-row"><strong>{f.name}</strong>{f.number && <span className="l-quiet">{f.number}</span>}{f.default_release && <Status tone="none">Usual release</Status>}{f.on_file && <Status tone="good">On file</Status>}{f.waiting && <Status tone="info">Waiting for signature</Status>}</span>
                {!usable(f) && <Typography.Text type="secondary" className="cn-sub">{f.languages.english.blanks.length
                  ? <>Missing: {f.languages.english.blanks.join(', ')}. {can('setup.customize') ? <Link to={`/admin/consent-forms/${f.key}?fill=english`}>Fill it in</Link> : 'An administrator fills this in.'}</>
                  : shortly(f)}</Typography.Text>}
              </Checkbox>
            ))}
          </Checkbox.Group>
        </Form.Item>
        {askTreatment && (options.child_treatment.on_file
          ? <Notice of={[{ tone: 'info', title: `This child gets substance use treatment (on record: ${options.child_treatment.on_file}).` }]} />
          : <Form.Item name="child_treatment" label="Does this child get substance use treatment?" rules={[{ required: true, message: 'Answer this question.' }]}><Radio.Group optionType="button" className="pg-choose" options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} /></Form.Item>)}
        <Form.Item name="signers" label="Signed by" rules={[{ required: true, type: 'array', min: 1, message: 'Signed by is required.' }]}
          normalize={(value: string[], before: string[] | undefined) => (both || value.length < 2 ? value : value.filter((k) => !before?.includes(k)).slice(-1))}
          extra={options.nobody ?? (options.safety_hold && options.member_only ? 'Safety hold: only the member may sign.' : both ? 'Both must sign. Because the child gets substance use treatment, sharing it needs permission from the child and a parent or guardian.' : options.signers.filter((s) => !s.blocked).length > 1 ? 'One person is enough.' : undefined)}>
          <Checkbox.Group className="cn-delivery">
            {options.signers.map((s) => <Checkbox key={signerKey(s)} value={signerKey(s)} disabled={Boolean(s.blocked) && !childSigns(s) && !mayAlone(s)}>{s.name}{s.kind === 'member' ? ' (member)' : s.relationship ? ` (${s.relationship})` : ''}{!s.blocked && s.basis && <Typography.Text type="secondary" className="cn-sub">{s.basis}</Typography.Text>}{mayAlone(s) ? <Typography.Text type="secondary" className="cn-sub">For the member’s own permission to share substance use information.</Typography.Text> : childSigns(s) ? <Typography.Text type="secondary" className="cn-sub">Also signs, with the parent.</Typography.Text> : s.blocked && <Typography.Text type="secondary" className="cn-sub">{s.blocked}{s.contact_id && <> <Link to={`/o/member_contact/${s.contact_id}`}>Open their record</Link></>}</Typography.Text>}</Checkbox>)}
          </Checkbox.Group>
        </Form.Item>
        <Form.Item name="language" label="Language" rules={[{ required: true }]}><Choose options={(['english', 'spanish'] as const).map((l) => ({ value: l, label: LANGUAGE_NAME[l] }))} /></Form.Item>
        {(options.member.other_language || options.member.interpreter_needed) && <Notice of={[{ tone: 'warn', title: options.member.other_language ? 'The member reads another language. Arrange an interpreter before the member signs.' : 'The member needs an interpreter.' }]} />}
        {missing.length > 0 && (
          <Notice of={[{ tone: 'warn', title: `Not available in ${LANGUAGE_NAME[language]}`, why: <><ul className="cn-problems">{missing.map((f) => <li key={f.key}>{f.languages[language].problem}</li>)}</ul>{canFallBack && <Form.Item name="english_if_missing" valuePropName="checked" noStyle><Checkbox>Use English for these</Checkbox></Form.Item>}</> }]} />
        )}
        {ascmi && (
          <div className="cn-block">
            {AB133_QUESTIONS.map((q) => <Form.Item key={q.key} name={['criteria', q.key]} label={q.label} rules={[{ required: true, message: 'Answer this question.' }]}><Radio.Group optionType="button" className="pg-choose" options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} /></Form.Item>)}
          </div>
        )}
        {release && (
          <div className="cn-block">
            <Form.Item name={['release', 'categories']} label="Information covered" rules={[{ required: true, message: 'Information covered is required.' }]}><Checkbox.Group className="cn-delivery" options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
            <div className="cn-two">
              <Form.Item name={['release', 'recipient_name']} label="Recipient" rules={[{ required: true, whitespace: true, message: 'Recipient is required.' }]}><Input maxLength={250} autoComplete="off" /></Form.Item>
              <Form.Item name={['release', 'recipient_organization_id']} label="Organization"><LookupInput object="organization" onPick={(name) => { if (name && !form.getFieldValue(['release', 'recipient_name'])) form.setFieldValue(['release', 'recipient_name'], name); }} /></Form.Item>
            </div>
            <Form.Item name={['release', 'purpose']} label="Purpose"><Input maxLength={250} placeholder="At the member’s request" /></Form.Item>
            <div className="cn-two">
              <Form.Item name={['release', 'expires_on']} required={!endEvent?.trim()} label="End date"><DateInput /></Form.Item>
              <Form.Item name={['release', 'expiry_event']} label="Or event that ends it"><Input maxLength={200} /></Form.Item>
            </div>
            <Form.Item noStyle shouldUpdate>{() => { const end = form.getFieldValue(['release', 'expires_on']) as string | null | undefined; return end && dayjs(end).isAfter(dayjs().add(1, 'year'), 'day') ? <Form.Item name={['release', 'longer_asked']} valuePropName="checked" rules={[{ validator: (_, on) => (on ? Promise.resolve() : Promise.reject(new Error('Choose an end date within one year, or confirm that the member asked for this one.'))) }]}><Checkbox>The member asked for an end date more than one year away</Checkbox></Form.Item> : null; }}</Form.Item>
          </div>
        )}
        <Form.Item name="delivery" label="Signature method" rules={[{ required: true }]} extra={options.agreement.state === 'withdrawn' ? 'The member took back their agreement to electronic documents.' : undefined}>
          <Choose options={[{ value: 'send', label: 'Send a private link', note: 'By text or email. They sign on their own phone or computer.', disabled: (options.agreement.state === 'withdrawn' && options.signers.length < 2) || (alone && Boolean(options.own_contact?.problem)) }, { value: 'in_person', label: 'Sign here now', note: 'In person, on this device.', disabled: options.agreement.state === 'withdrawn' && options.signers.length < 2 }, { value: 'paper', label: 'On paper', note: 'Print it now, record the signature when it is back.' }]} />
        </Form.Item>
        {alone && (options.own_contact?.problem || options.own_contact?.note) && <Notice of={[{ tone: 'warn', title: options.own_contact.problem ?? options.own_contact.note }]} />}
        <div className="cn-two">
          <Form.Item name="needed_reason" label="Why it is needed" extra="Staff see this on Documents."><Input maxLength={200} placeholder="Needed before the visit" /></Form.Item>
          <Form.Item name="needed_by" label="Needed by"><DateInput /></Form.Item>
        </div>
        {delivery === 'send' && <Form.Item name="message" label="Message" extra="Shown on the signing page. Do not include health information."><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>}
      </Form>
    </Drawer>
  );
}

function SentView({ sent, delivery, options, onClose }: { sent: SentConsents; delivery: Values['delivery']; options: ConsentOptions | undefined; onClose: () => void }) {
  const { message } = App.useApp();
  const link = sent.link ? new URL(sent.link, window.location.origin).href : null; const one = sent.requests.length === 1; const paper = delivery === 'paper'; const out = delivery === 'send' && sent.delivered;
  return (
    <Drawer open onClose={onClose} title="Ask for a signature" size={640} rootClassName="ss-form-drawer">
      <Finished title={paper ? (one ? 'The paper is ready to print' : 'The papers are ready to print') : out ? 'The link was sent' : 'The papers are ready to sign'} next={<Button type="primary" size="large" onClick={onClose}>Done</Button>}
        others={sent.requests.map((r) => { const waiting = options?.waiting.find((w) => w.id === r.id); return { key: r.id, icon: 'signature' as const, title: r.form, note: `${r.number}, in ${LANGUAGE_NAME[r.language]}`, actions: paper && waiting ? <Button size="small" icon={<Icon name="print" />} onClick={() => void printDocument(waiting.document_id).catch((e) => message.error(errorText(e)))}>Print</Button> : undefined }; })}>
        {paper ? 'When it is signed, press Record paper signature under “Asked, not back yet”.' : out ? 'It waits under “Asked, not back yet” until it is signed.' : sent.refused ?? (link ? 'The message was not sent. Give the signer this link.' : 'The message was not sent.')}
      </Finished>
      {link && !sent.delivered && <div className="mpp-made"><code className="ps-link">{link}</code><Button icon={<Icon name="copy" />} onClick={() => void navigator.clipboard.writeText(link).then(() => message.success('Link copied'))}>Copy link</Button></div>}
    </Drawer>
  );
}

/** `preset` is the consent type the person came for, for example telehealth from an appointment. */
export function SendConsents({ memberId, preset, onClose }: { memberId: string; preset?: string | null; onClose: () => void }) {
  const options = useConsentOptions(memberId);
  const [done, setDone] = useState<{ sent: SentConsents; delivery: Values['delivery'] } | null>(null);
  const [start, setStart] = useState<ConsentOptions | null>(null);
  // The form keeps the options it opened with, so a reload in the background never moves it under the reader.
  if (options.data && !start) setStart(options.data);
  if (done) return <SentView sent={done.sent} delivery={done.delivery} options={options.data} onClose={onClose} />;
  if (!start) return <Drawer open onClose={onClose} title="Ask for a signature" size={640} rootClassName="ss-form-drawer">{options.error ? <Nothing title={errorText(options.error)} action={<Button onClick={() => void options.refetch()}>Try again</Button>} /> : <Skeleton active />}</Drawer>;
  return <SendForm options={start} preset={preset} onClose={onClose} onSent={(sent, delivery) => { if (delivery === 'in_person' && sent.sign_path) { onClose(); handOver(sent.sign_path); } else setDone({ sent, delivery }); }} />;
}
