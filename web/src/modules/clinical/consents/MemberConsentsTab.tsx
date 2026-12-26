// Consents and disclosures on the member chart: the ASCMI panel, the agency's checklist, the consent ledger,
// recording, revoking and ending a consent, the "Can we share this?" check and the disclosure log.
import { Notice, Section, Status } from '../../../ui/Page';
import { CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled, MinusCircleOutlined, PlusOutlined, SendOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Modal, Radio, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Choose } from '../../../ui/Choose';
import { act } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import { formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput } from '../../../platform/FieldInput';
import { cPost, errorText, useRefreshClinical, useToday } from '../api';
import { Blank, Facts, Loadable, PickTag, usePickLabel } from '../shared';
import { MoreActions } from '../../../ui/Page';
import { SendConsents } from '../../consents/SendConsents';
import { WithdrawElectronic } from '../../consents/WithdrawElectronic';
import { WaitingConsents } from '../../consents/WaitingConsents';
import { ConsentWizard } from './ConsentWizard';
import { ConsentBasisPanel } from '../../consents/ConsentBasis';
import { AB133_QUESTIONS, day, daysUntil, isAscmiType, PERMISSION_LABEL, useConsentPanel, useDisclosures, type ConsentPanel, type ConsentRow } from './data';
import { DisclosureLog, DisclosureTable, NewDisclosureDrawer, type DisclosurePreset } from './DisclosureLog';
import { ShareCheckTool } from './ShareCheck';
import { DataTable } from '../../../platform/DataTable';

const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : null);

function EndsCell({ consent, today }: { consent: { expires_on?: string | null; expiry_event?: string | null; status: string }; today: string }) {
  const ends = day(consent.expires_on);
  if (!ends) return consent.expiry_event ? <span>{consent.expiry_event}</span> : <span className="ss-empty">No expiration</span>;
  const left = daysUntil(ends, today) ?? 0;
  const live = consent.status === 'active' || consent.status === 'expiring';
  return (
    <span className="clc-ends">
      <span className="ss-num">{formatDate(ends)}</span>
      {live && consent.status === 'expiring' && <Tag color="gold" variant="outlined" icon={<ExclamationCircleFilled />}>{left <= 0 ? 'Expires today' : left === 1 ? '1 day left' : `${left} days left`}</Tag>}
    </span>
  );
}

function Answer({ value }: { value: string | undefined }) {
  if (value === 'Yes') return <span className="clc-answer clc-answer-yes"><CheckCircleFilled aria-hidden /> Yes</span>;
  if (!value) return <span className="clc-answer l-faint"><MinusCircleOutlined aria-hidden /> No answer</span>;
  return <span className="clc-answer clc-answer-no"><CloseCircleFilled aria-hidden /> {value}</span>;
}

function RevokeDialog({ consent, onClose }: { consent: ConsentRow | null; onClose: () => void }) {
  const { picklist } = useMeta();
  const { modal } = App.useApp();
  const today = useToday();
  const refresh = useRefreshClinical();
  const [signedOn, setSignedOn] = useState<string | null>(today);
  const [receivedOn, setReceivedOn] = useState<string | null>(today);
  const [method, setMethod] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (consent) { setSignedOn(today); setReceivedOn(today); setMethod(null); setNotes(''); setError(null); } }, [consent, today]);
  useEffect(() => setError(null), [signedOn, receivedOn, method]);
  const ascmi = isAscmiType(consent?.type);
  const applies = later(signedOn, receivedOn);
  const save = async () => {
    if (!consent) return;
    if (!signedOn || !receivedOn) { setError('Date signed and date received are required.'); return; }
    if (receivedOn < signedOn) { setError('Date received cannot be before date signed.'); return; }
    if (!method) { setError('Signature method is required.'); return; }
    setSaving(true); setError(null);
    try {
      const result = await cPost<{ effectiveOn: string; note: string | null }>(`/consents/${consent.id}/revoke`, { signedOn, receivedOn, method, notes: notes.trim() || null });
      refresh(); onClose();
      modal.success({ title: `Consent ends ${formatDate(result.effectiveOn)}`, content: result.note ?? 'Disclosures that rely on this consent are blocked from that date.' });
    } catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title="Record revocation" open={Boolean(consent)} onCancel={onClose} okText="Record revocation" okButtonProps={{ danger: true, loading: saving }} onOk={() => void save()} destroyOnHidden>
      <Alert className="ss-gap-bottom" type="info" showIcon title="Revocation applies to every permission on the form." description={ascmi ? 'DHCS 0310, signed on paper or electronically.' : undefined} />
      <Form layout="vertical">
        <div className="clc-form-grid">
          <Form.Item label="Date signed" required htmlFor="clc-rev-signed"><DateInput id="clc-rev-signed" value={signedOn ?? undefined} onChange={setSignedOn} /></Form.Item>
          <Form.Item label="Date received" required htmlFor="clc-rev-received"><DateInput id="clc-rev-received" value={receivedOn ?? undefined} onChange={setReceivedOn} /></Form.Item>
        </div>
        <Form.Item label="Signature method" required>
          <Radio.Group aria-label="Signature method" value={method} onChange={(e) => setMethod(e.target.value)} options={(picklist('consent_method')?.options ?? []).filter((o) => !(ascmi && o.value === 'verbal')).map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        <Form.Item label="Notes" htmlFor="clc-rev-notes"><Input.TextArea id="clc-rev-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Form.Item>
      </Form>
      {applies && <Typography.Paragraph strong>Consent ends {formatDate(applies)}.</Typography.Paragraph>}
      {error && <Alert type="error" showIcon title={error} />}
    </Modal>
  );
}

function EndDialog({ consent, onClose }: { consent: ConsentRow | null; onClose: () => void }) {
  const { message } = App.useApp();
  const today = useToday();
  const refresh = useRefreshClinical();
  const [endedOn, setEndedOn] = useState<string | null>(today);
  const [reason, setReason] = useState('');
  const [guardianship, setGuardianship] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (consent) { setEndedOn(today); setReason(''); setGuardianship(false); setError(null); } }, [consent, today]);
  useEffect(() => setError(null), [endedOn, reason]);
  const save = async () => {
    if (!consent) return;
    if (!endedOn) { setError('End date is required.'); return; }
    if (reason.trim().length < 3) { setError('Reason is required.'); return; }
    setSaving(true); setError(null);
    try {
      await cPost(`/consents/${consent.id}/end`, { endedOn, reason: reason.trim(), guardianshipChanged: guardianship });
      message.success('Consent ended');
      refresh(); onClose();
    } catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title="End consent" open={Boolean(consent)} onCancel={onClose} okText="End consent" okButtonProps={{ loading: saving }} onOk={() => void save()} destroyOnHidden>
      <Form layout="vertical">
        <Form.Item label="End date" required htmlFor="clc-end-on"><span className="clc-date"><DateInput id="clc-end-on" value={endedOn ?? undefined} onChange={setEndedOn} /></span></Form.Item>
        <Form.Item><Checkbox checked={guardianship} onChange={(e) => { setGuardianship(e.target.checked); if (e.target.checked && !reason) setReason('Guardianship changed'); }}>Guardianship changed on this date</Checkbox></Form.Item>
        <Form.Item label="Reason" required htmlFor="clc-end-reason"><Input id="clc-end-reason" maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} /></Form.Item>
      </Form>
      {error && <Alert type="error" showIcon title={error} />}
    </Modal>
  );
}

function AscmiCard({ panel, today, onRecord, onOpen, canCreate, canSend }: { canSend: boolean; panel: ConsentPanel; today: string; onRecord: () => void; onOpen: (id: string) => void; canCreate: boolean }) {
  const { ascmi } = panel;
  const label = usePickLabel();
  const onFile = Boolean(ascmi.id); const kept = !onFile && ascmi.status === 'active';
  const record = panel.consents.find((c) => c.id === ascmi.id);
  return (
    <Section title={<span className="l-mid l-flex l-wrap l-g8">ASCMI consent <PickTag list="consent_status" value={ascmi.status} /></span>}
      extra={<div className="l-mid l-flex l-wrap l-g8">{onFile && <Button onClick={() => onOpen(ascmi.id!)}>Open</Button>}{canCreate && <Button icon={<PlusOutlined />} onClick={onRecord}>{canSend ? 'Send for signature' : onFile ? 'Record new consent' : 'Record consent'}</Button>}</div>}>
      {!onFile ? (
        <Alert type={kept ? 'info' : 'warning'} showIcon title={ascmi.message ?? 'Not on file'} />
      ) : (
        <div className="cl-stack">
          {ascmi.status === 'expiring' && <Alert type="warning" showIcon title={`Expires ${formatDate(ascmi.expiresOn)}`} />}
          {ascmi.status === 'revoked' && <Alert type="error" showIcon title={`Revoked. Ended ${formatDate(ascmi.revocationEffectiveOn)}.`} description="All “Yes” answers now count as “No”." />}
          {['expired', 'ended', 'superseded'].includes(ascmi.status) && <Alert type="warning" showIcon title="Consent not in effect" description="Disclosures that need this consent are blocked until a new form is signed." />}
          <Facts columns={4} items={[
            { label: 'Form', value: `${ascmi.formNumber ?? ''} · ${label('consent_type', ascmi.type)}` },
            { label: 'Date signed', value: formatDate(ascmi.signedOn) },
            { label: 'Expires', value: <EndsCell consent={{ expires_on: ascmi.expiresOn, status: ascmi.status }} today={today} /> },
            { label: 'Signed by', value: (ascmi.signers ?? []).map((s) => label('consent_signer', s)).join(', ') },
            { label: 'Text or phone contact', value: ascmi.contactChoice ? `${ascmi.contactChoice}${record?.contact_phone && ascmi.contactChoice !== 'No' ? ` · ${formatPhone(record.contact_phone)}` : ''}` : null },
          ]} />
          {panel.sud_notes[String(record?.id)] && <Alert type="warning" showIcon title={panel.sud_notes[String(record?.id)]} />}
          <div>
            <Typography.Text type="secondary" className="l-tiny">Permissions</Typography.Text>
            <ul className="clc-perm-list">
              {Object.keys(ascmi.choices ?? {}).map((key) => <li key={key} className="clc-perm-row"><span>{PERMISSION_LABEL[key] ?? key}</span><Answer value={ascmi.status === 'revoked' ? 'No (revoked)' : ascmi.choices?.[key]} /></li>)}
            </ul>
          </div>
        </div>
      )}
    </Section>
  );
}

function ConsentDetail({ consent, today, onRevoke, onEnd, canEdit, note }: { note?: string; consent: ConsentRow; today: string; onRevoke: () => void; onEnd: () => void; canEdit: boolean }) {
  const { personName } = useMeta();
  const label = usePickLabel();
  const live = consent.status === 'active' || consent.status === 'expiring';
  const ascmi = isAscmiType(consent.type);
  return (
    <div className="cl-stack">
      <div className="cl-row-between">
        <span className="l-mid l-flex l-wrap l-g8"><PickTag list="consent_status" value={consent.status} />{consent.declined && <Typography.Text type="secondary">Declined {formatDate(consent.declined_on)}</Typography.Text>}</span>
        {canEdit && live && <span className="l-mid l-flex l-wrap l-g8"><Button onClick={onEnd}>End consent</Button><Button data-saves danger onClick={onRevoke}>Record revocation</Button></span>}
      </div>
      {consent.revocation_effective_on && <Alert type="error" showIcon title={`Revoked. Ended ${formatDate(consent.revocation_effective_on)}.`} description={`Signed ${formatDate(consent.revocation_signed_on)} · Received ${formatDate(consent.revocation_received_on)} · ${label('consent_method', consent.revocation_method)}${consent.revocation_form ? ` · Form ${consent.revocation_form}` : ''}`} />}
      {note && <Alert type="warning" showIcon title={note} />}
      {consent.ended_on && <Alert type="warning" showIcon title={`Ended ${formatDate(consent.ended_on)}`} description={consent.ended_reason} />}
      {consent.superseded_on && <Alert type="info" showIcon title={`Superseded ${formatDate(consent.superseded_on)}`} />}
      <Facts columns={2} items={[
        { label: 'Consent', value: label('consent_type', consent.type) }, consent.title ? { label: 'Title', value: consent.title } : null,
        consent.form_number ? { label: 'Form and edition', value: `${consent.form_number}${consent.form_edition ? ` · ${consent.form_edition}` : ''}` } : null,
        { label: 'Date signed', value: formatDate(consent.signed_on) }, consent.received_on ? { label: 'Date received', value: formatDate(consent.received_on) } : null,
        { label: 'Expires', value: <EndsCell consent={consent} today={today} /> },
        { label: 'Signed by', value: (consent.signers ?? []).map((s) => label('consent_signer', s)).join(', ') },
        { label: 'Signer name', value: consent.signer_name }, consent.signer_relationship ? { label: 'Relationship to member', value: label('relationship', consent.signer_relationship) } : null,
        consent.legal_rep_authority ? { label: 'Legal authority', value: 'On file' } : null,
        consent.determined_by ? { label: 'Signer determined by', value: personName(consent.determined_by) } : null,
        typeof consent.child_treatment === 'boolean' ? { label: 'Substance use treatment', value: `${consent.child_treatment ? 'Yes' : 'No'}${consent.determined_by ? `, answered by ${personName(consent.determined_by)}` : ''}` } : null,
        { label: 'Signature method', value: label('consent_method', consent.method) },
        consent.collected_by ? { label: 'Collected by', value: personName(consent.collected_by) } : null,
        consent.document_id ? { label: 'Signed copy', value: <Link to={`/documents?doc=${consent.document_id}`} target="_blank">Open the signed copy</Link> } : consent.document_ref ? { label: 'Signed copy', value: consent.document_ref } : null, consent.witness ? { label: 'Witness', value: consent.witness } : null,
        consent.recording_ref ? { label: 'Recording', value: consent.recording_ref } : null,
        consent.reminder_on && live ? { label: 'Reminder date', value: formatDate(consent.reminder_on) } : null,
      ]} />
      {ascmi && consent.criteria && (
        <div>
          <Typography.Title level={5}>AB 133 criteria</Typography.Title>
          <ul className="clc-perm-list">{AB133_QUESTIONS.map((q) => <li key={q.key} className="clc-perm-row"><span>{q.label}</span><strong>{consent.criteria?.[q.key] === true ? 'Yes' : consent.criteria?.[q.key] === false ? 'No' : '—'}</strong></li>)}</ul>
        </div>
      )}
      {consent.type === 'part2_own' && <Facts columns={2} items={[{ label: PERMISSION_LABEL.SUD_PART2 ?? 'Substance use treatment records', value: consent.choices?.SUD_PART2 ?? '—' }]} />}
      {ascmi && consent.choices && (
        <div>
          <Typography.Title level={5}>Permissions</Typography.Title>
          <ul className="clc-perm-list">
            {Object.entries(consent.choices).map(([key, value]) => <li key={key} className="clc-perm-row"><span>{PERMISSION_LABEL[key] ?? key}</span><Answer value={value} /></li>)}
            <li className="clc-perm-row"><span>Text or phone contact</span><strong>{consent.contact_choice ?? '—'}{consent.contact_phone && consent.contact_choice !== 'No' ? ` · ${formatPhone(consent.contact_phone)}` : ''}</strong></li>
          </ul>
        </div>
      )}
      {consent.type === 'release_of_information' && (
        <Facts columns={2} items={[
          { label: 'Information covered', value: (consent.categories ?? []).map((c) => label('disclosure_category', c)).join(', ') },
          { label: 'Recipient', value: consent.recipient_name }, { label: 'Purpose', value: consent.purpose },
        ]} />
      )}
      <SharedUnder consent={consent} />
      {consent.notes && <div><Typography.Text type="secondary">Notes</Typography.Text><div className="cl-pre l-any l-pre">{consent.notes}</div></div>}
    </div>
  );
}

/** What left the agency because of this consent. */
function SharedUnder({ consent }: { consent: ConsentRow }) {
  const { can } = useMeta(); const query = useDisclosures(can('disclosure.view') ? consent.member_id : undefined); const rows = (query.data?.disclosures ?? []).filter((d) => d.consent_id === consent.id);
  return rows.length ? <Section title="Disclosures under this consent" count={rows.length}><DisclosureTable rows={rows} empty="No disclosures" /></Section> : null;
}

/** Who authorized a child's psychotropic medication, and until when. The order itself is worked in Medications. */
function MedicationConsents({ rows }: { rows: NonNullable<ConsentPanel['medications']> }) {
  const label = usePickLabel();
  if (!rows.length) return null;
  return (
    <Section title="Medication authorizations" count={rows.length}>
      <DataTable rowKey="id" size="small" pagination={false} dataSource={rows} opens={{ to: (r) => `/medications/orders/${r.id}` }} scroll={{ x: 'max-content' }} cards={['by', 'signed', 'ends', 'state']} columns={[
        { title: 'Medication', key: 'name', render: (_, r) => <strong>{r.medication}</strong> },
        { title: 'Authorized by', key: 'by', render: (_, r) => label('med_authorization', r.authorization) },
        { title: 'Date', key: 'signed', render: (_, r) => formatDate(r.on) },
        { title: 'Expires', key: 'ends', render: (_, r) => (r.expires ? formatDate(r.expires) : 'No expiration') },
        { title: 'Status', key: 'state', render: (_, r) => (r.state === 'expired' ? <Status tone="bad">Expired</Status> : r.state === 'stopped' ? <Status tone="none">Order stopped</Status> : <Status tone="good">In effect</Status>) },
        { title: 'Document', key: 'doc', render: (_, r) => (r.document_id ? <Link to={`/documents?doc=${r.document_id}`} target="_blank">Open</Link> : <span className="l-faint">Not on file</span>) },
      ]} />
    </Section>
  );
}

const BASES = [{ value: 'member_consent', label: 'The member’s signed consent' }, { value: 'care', label: 'Treatment and care coordination' }, { value: 'member_request', label: 'The member asked for it' }, { value: 'law', label: 'A law or court order' }, { value: 'other', label: 'Another basis' }];
/** Two programs of this agency, one member: why may one read what the other wrote? */
function ProgramSharing({ memberId, pairs, canRecord }: { memberId: string; pairs: NonNullable<ConsentPanel['programs']>; canRecord: boolean }) {
  const [asking, setAsking] = useState<(typeof pairs)[number] | null>(null);
  if (!pairs.length) return null;
  return (
    <Section title="Sharing between our programs">
      <DataTable rowKey={(p) => `${p.a.id}${p.b.id}`} size="small" pagination={false} dataSource={pairs} opens={canRecord ? { run: (p) => setAsking(p) } : null} scroll={{ x: 'max-content' }} cards={['basis', 'by']} columns={[
        { title: 'Programs', key: 'name', render: (_, p) => <strong>{p.a.name} and {p.b.name}</strong> },
        { title: 'Basis', key: 'basis', render: (_, p) => (p.basis ? <span>{BASES.find((b) => b.value === p.basis)?.label}<div className="l-faint l-tiny">{p.detail}</div></span> : <Status tone="warn">Not recorded</Status>) },
        { title: 'Recorded', key: 'by', render: (_, p) => (p.by ? `${p.by}, ${formatDate(p.at)}` : '') },
      ]} />
      {asking && (
        <Ask title={`Basis for sharing: ${asking.a.name} and ${asking.b.name}`} ok="Save" done="Basis recorded" onClose={() => setAsking(null)} initial={{ basis: asking.basis ?? undefined, detail: asking.detail ?? undefined }}
          run={(v) => act('record_program_sharing', { member_id: memberId, program_a: asking.a.id, program_b: asking.b.id, basis: v.basis, detail: v.detail })}>
          <Form.Item name="basis" label="Basis" rules={[{ required: true, message: 'Basis is required.' }]}><Choose options={BASES} /></Form.Item>
          <Form.Item name="detail" label="What it rests on" extra="The form and its date, or who decided it. Ask your lawyer which bases your agency may use." rules={[{ required: true, whitespace: true, message: 'Say what it rests on.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        </Ask>
      )}
    </Section>
  );
}

export function MemberConsentsTab({ member }: { member?: RecordRow }) {
  const { can } = useMeta();
  const label = usePickLabel();
  const today = useToday();
  const query = useConsentPanel(member?.id);
  const [wizard, setWizard] = useState<{ type: string | null } | null>(null);
  const [sending, setSending] = useState<{ type: string | null } | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ConsentRow | null>(null);
  const [ending, setEnding] = useState<ConsentRow | null>(null);
  const [disclosure, setDisclosure] = useState<DisclosurePreset | null | false>(false);
  const canCreate = can('consent.create');
  const canEdit = can('consent.edit');
  const canSend = canCreate && can('signature_request.create');
  if (!member) return null;

  const choiceSummary = (c: ConsentRow): ReactNode => {
    if (c.declined) return <span className="l-faint">Declined</span>;
    if (c.type === 'part2_own') return <span>{c.choices?.SUD_PART2 === 'Yes' ? 'Yes' : 'No'}</span>;
    if (isAscmiType(c.type) && c.choices) {
      const yes = Object.entries(c.choices).filter(([, v]) => v === 'Yes').map(([k]) => PERMISSION_LABEL[k] ?? k);
      const total = Object.keys(c.choices).length;
      return <Tooltip title={yes.length ? `Yes: ${yes.join('; ')}` : 'No to every permission'}><span>{yes.length} of {total} Yes{c.contact_choice ? ` · Contact: ${c.contact_choice}` : ''}</span></Tooltip>;
    }
    if (c.type === 'release_of_information') return <span>{(c.categories ?? []).map((k) => label('disclosure_category', k)).join(', ')}{c.recipient_name ? ` · ${c.recipient_name}` : ''}</span>;
    return <span className="ss-empty">—</span>;
  };

  return (
    <Loadable query={query}>
      {(panel) => {
        const open = panel.consents.find((c) => c.id === openId) ?? null;
        return (
          <div className="cl-stack clc-tab">
            <div className="cl-row-between cl-no-print">
              <span />
              <span className="l-mid l-flex l-wrap l-g8">{canEdit && panel.consents.some((c) => c.type === 'electronic_records' && c.signed_on && (c.status === 'active' || c.status === 'expiring')) && canEdit && <MoreActions items={[{ key: 'withdraw', label: 'Record electronic consent withdrawal', onClick: () => setWithdrawing(true) }]} />}{canCreate && <Button data-saves type={canSend ? 'default' : 'primary'} onClick={() => setWizard({ type: null })}>Record paper consent</Button>}{canSend && <Button type="primary" icon={<SendOutlined />} onClick={() => setSending({ type: null })}>Send consents</Button>}</span>
            </div>
            <WaitingConsents memberId={panel.member.id} />
            <ConsentBasisPanel memberId={panel.member.id} />
            <div className="cl-no-print"><AscmiCard panel={panel} today={today} canCreate={canCreate} canSend={canSend} onRecord={() => (canSend ? setSending({ type: 'ascmi_ab133' }) : setWizard({ type: 'ascmi_ab133' }))} onOpen={setOpenId} /></div>

            {(panel.plain ?? []).length > 0 && <div className="cl-no-print"><Notice of={(panel.plain ?? []).map((p) => ({ tone: 'warn' as const, title: `${p.name} was signed${p.signed_on ? ` on ${formatDate(p.signed_on)}` : ''} without its choices (${p.number})`, why: 'It was sent as a plain paper to sign, so its questions were not asked and no consent is on record. Ask again with the consent form.', action: canCreate && canSend ? <Button size="small" onClick={() => setSending({ type: p.type })}>Ask again</Button> : undefined }))} /></div>}
            <Section className="cl-no-print" title="Consent checklist">
              {panel.checklist.length === 0 ? <div className="clc-pad"><Blank>No checklist</Blank></div> : (
                <ul className="clc-checklist">
                  {panel.checklist.map((item) => (
                    <li key={item.type} className="clc-check-row">
                      <span className="clc-check-name">{label('consent_type', item.type)}</span>
                      <PickTag list="consent_status" value={item.status} />
                      <span className="clc-check-dates l-faint">{item.signedOn ? `Signed ${formatDate(item.signedOn)}` : ''}{item.expiresOn ? ` · expires ${formatDate(item.expiresOn)}` : ''}</span>
                      <span className="clc-check-actions">
                        {item.consentId && <Button size="small" onClick={() => setOpenId(item.consentId)}>Open</Button>}
                        {canCreate && !['active'].includes(item.status) && <Button size="small" onClick={() => (canSend && item.type !== 'electronic_records' ? setSending({ type: item.type }) : setWizard({ type: item.type }))}>{canSend && item.type !== 'electronic_records' ? 'Send' : 'Record'}</Button>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section className="cl-no-print" title="All consents" count={panel.consents.length}>
              <div className="cl-table cl-table-plain">
                <DataTable<ConsentRow> opens={{ run: (row) => setOpenId(row.id) }}
                  rowKey="id" size="small" dataSource={panel.consents} pagination={panel.consents.length > 15 ? { pageSize: 15 } : false} scroll={{ x: 980 }}
                  locale={{ emptyText: <Blank action={canCreate ? <Button data-saves onClick={() => setWizard({ type: null })}>Record consent</Button> : undefined}>No consents</Blank> }}
                  columns={[
                    { title: 'Consent', key: 'type', render: (_, c) => <span><strong>{label('consent_type', c.type)}</strong>{c.title ? <div className="l-faint l-tiny">{c.title}</div> : null}</span> },
                    { title: 'Form', key: 'form', render: (_, c) => (c.form_number ? <span>{c.form_number}<div className="l-faint l-tiny">{c.form_edition}</div></span> : <span className="ss-empty">—</span>) },
                    { title: 'Choices', key: 'choices', render: (_, c) => <>{choiceSummary(c)}{panel.sud_notes[c.id] && <div className="l-faint l-tiny">{panel.sud_notes[c.id]}</div>}</> },
                    { title: 'Signer', key: 'signer', width: 240, render: (_, c) => <>{c.signer_name ? <span>{c.signer_name}<div className="l-faint l-tiny">{c.signer_relationship ? label('relationship', c.signer_relationship) : (c.signers ?? []).map((s) => label('consent_signer', s)).join(', ')}</div></span> : <span className="ss-empty">—</span>}{(c.consent_basis || (c.signed_on && c.signature_request_id && c.type !== 'electronic_records')) && <div className="l-faint l-tiny">{c.consent_basis ?? 'Not recorded at the time'}</div>}</> },
                    { title: 'Signature method', dataIndex: 'method', render: (v: string | null) => label('consent_method', v) || <span className="ss-empty">—</span> },
                    { title: 'Date signed', dataIndex: 'signed_on', width: 120, render: (v: string | null, c) => (v ? <span className="ss-num">{formatDate(v)}</span> : c.declined_on ? <span className="l-faint">Declined {formatDate(c.declined_on)}</span> : <span className="ss-empty">—</span>) },
                    { title: 'Expires', key: 'ends', render: (_, c) => (c.signed_on ? <EndsCell consent={c} today={today} /> : <span className="ss-empty">—</span>) },
                    { title: 'Status', dataIndex: 'status', width: 130, render: (v: string) => <PickTag list="consent_status" value={v} /> },
                  ]}
                />
              </div>
            </Section>
            <MedicationConsents rows={panel.medications ?? []} />
            <ProgramSharing memberId={panel.member.id} pairs={panel.programs ?? []} canRecord={canCreate} />

            {(panel.restricted ?? []).length > 0 && (
              <Section title="Restricted consents" count={panel.restricted!.length}>
                <p className="ss-quiet">Ask someone who can open them before you share information or offer a new form.</p>
                <DataTable opens={null} rowKey="key" size="small" pagination={false} scroll={{ x: 560 }} cards={['name', 'status', 'signed', 'ends']} dataSource={panel.restricted!.map((c, key) => ({ ...c, key }))}
                  columns={[
                    { title: 'Consent', key: 'name', render: () => <strong>Restricted consent</strong> },
                    { title: 'Date signed', key: 'signed', width: 160, render: (_, c) => (c.signed_on ? <span className="ss-num">{formatDate(c.signed_on)}</span> : c.declined_on ? <span className="l-faint">Declined {formatDate(c.declined_on)}</span> : <span className="ss-empty">—</span>) },
                    { title: 'Expires', key: 'ends', width: 160, render: (_, c) => (c.ended_on ? <span className="l-faint">Ended {formatDate(c.ended_on)}</span> : c.expires_on ? <span className="ss-num">{formatDate(c.expires_on)}</span> : <span className="ss-empty">No expiration</span>) },
                    { title: 'Status', key: 'status', width: 130, render: (_, c) => <PickTag list="consent_status" value={c.status} /> },
                  ]} />
              </Section>
            )}

            <div className="cl-no-print"><ShareCheckTool memberId={panel.member.id} onLog={(q) => setDisclosure(q)} /></div>
            <DisclosureLog memberId={panel.member.id} memberName={panel.member.name} onNew={() => setDisclosure(null)} />

            <Drawer title={open ? `${open.number ?? 'Consent'}: ${label('consent_type', open.type)}` : ''} open={Boolean(open)} onClose={() => setOpenId(null)} size="large" rootClassName="clc-drawer">
              {open && <ConsentDetail note={panel.sud_notes[open.id]} consent={open} today={today} canEdit={canEdit} onRevoke={() => setRevoking(open)} onEnd={() => setEnding(open)} />}
            </Drawer>
            {withdrawing && <WithdrawElectronic memberId={panel.member.id} name={panel.member.name} onClose={() => setWithdrawing(false)} />}
            {sending && <SendConsents memberId={panel.member.id} preset={sending.type} onClose={() => setSending(null)} />}
            <ConsentWizard open={Boolean(wizard)} onClose={() => setWizard(null)} panel={panel} presetType={wizard?.type} />
            <RevokeDialog consent={revoking} onClose={() => setRevoking(null)} />
            <EndDialog consent={ending} onClose={() => setEnding(null)} />
            <NewDisclosureDrawer open={disclosure !== false} onClose={() => setDisclosure(false)} memberId={panel.member.id} preset={disclosure || null} />
          </div>
        );
      }}
    </Loadable>
  );
}
