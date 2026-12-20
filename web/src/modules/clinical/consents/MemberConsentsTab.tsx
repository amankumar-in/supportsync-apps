// Consents and disclosures on the member chart: the ASCMI panel, the agency's checklist, the consent ledger,
// recording, revoking and ending a consent, the "Can we share this?" check and the disclosure log.
import { CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled, MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Drawer, Form, Input, Modal, Radio, Table, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput } from '../../../platform/FieldInput';
import { cPost, errorText, useRefreshClinical, useToday } from '../api';
import { Blank, Facts, Loadable, PickTag, usePickLabel } from '../shared';
import { ConsentWizard } from './ConsentWizard';
import { AB133_QUESTIONS, day, daysUntil, isAscmiType, PERMISSION_LABEL, useConsentPanel, type ConsentPanel, type ConsentRow } from './data';
import { DisclosureLog, NewDisclosureDrawer, type DisclosurePreset } from './DisclosureLog';
import { ShareCheckTool } from './ShareCheck';

const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : null);

function EndsCell({ consent, today }: { consent: { expires_on?: string | null; expiry_event?: string | null; status: string }; today: string }) {
  const ends = day(consent.expires_on);
  if (!ends) return consent.expiry_event ? <span>{consent.expiry_event}</span> : <span className="ss-empty">No end date</span>;
  const left = daysUntil(ends, today) ?? 0;
  const live = consent.status === 'active' || consent.status === 'expiring';
  return (
    <span className="clc-ends">
      <span className="ss-num">{formatDate(ends)}</span>
      {live && consent.status === 'expiring' && <Tag color="gold" variant="outlined" icon={<ExclamationCircleFilled />}>{left <= 0 ? 'Ends today' : left === 1 ? '1 day left' : `${left} days left`}</Tag>}
    </span>
  );
}

function Answer({ value }: { value: string | undefined }) {
  if (value === 'Yes') return <span className="clc-answer clc-answer-yes"><CheckCircleFilled aria-hidden /> Yes</span>;
  if (!value) return <span className="clc-answer cl-muted"><MinusCircleOutlined aria-hidden /> Not answered</span>;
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
  const ascmi = isAscmiType(consent?.type);
  const applies = later(signedOn, receivedOn);
  const save = async () => {
    if (!consent) return;
    if (!signedOn || !receivedOn) { setError('Enter both the date the revocation was signed and the date it was received.'); return; }
    if (receivedOn < signedOn) { setError('The revocation cannot be received before it is signed.'); return; }
    if (!method) { setError('Choose how the revocation was signed.'); return; }
    setSaving(true); setError(null);
    try {
      const result = await cPost<{ effectiveOn: string; note: string | null }>(`/consents/${consent.id}/revoke`, { signedOn, receivedOn, method, notes: notes.trim() || null });
      refresh(); onClose();
      modal.success({ title: `The consent stops applying on ${formatDate(result.effectiveOn)}`, content: result.note ?? 'Sharing that relied on this consent is refused from that date. Earlier sharing is not affected.' });
    } catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title="Record that the member took back this consent" open={Boolean(consent)} onCancel={onClose} okText="Record revocation" okButtonProps={{ danger: true, loading: saving }} onOk={() => void save()} destroyOnHidden>
      <Alert className="ss-gap-bottom" type="info" showIcon title="How a revocation works" description={<ul className="clc-problems">
        <li>It applies from the later of the date it was signed and the date the agency received it.</li>
        <li>It applies to every permission on the form. To change only some choices, record a new form instead.</li>
        <li>Sharing that already happened is not affected. Information not yet shared is held back from that date.</li>
        {ascmi && <li>The state form for this is DHCS 0310. It is made in writing (paper or electronic signature).</li>}
      </ul>} />
      <Form layout="vertical">
        <div className="clc-form-grid">
          <Form.Item label="Date the revocation was signed" required htmlFor="clc-rev-signed"><DateInput id="clc-rev-signed" value={signedOn ?? undefined} onChange={setSignedOn} /></Form.Item>
          <Form.Item label="Date the agency received it" required htmlFor="clc-rev-received"><DateInput id="clc-rev-received" value={receivedOn ?? undefined} onChange={setReceivedOn} /></Form.Item>
        </div>
        <Form.Item label="How it was signed" required>
          <Radio.Group aria-label="How the revocation was signed" value={method} onChange={(e) => setMethod(e.target.value)} options={(picklist('consent_method')?.options ?? []).filter((o) => !(ascmi && o.value === 'verbal')).map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        <Form.Item label="Notes (optional)" htmlFor="clc-rev-notes"><Input.TextArea id="clc-rev-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Form.Item>
      </Form>
      {applies && <Typography.Paragraph strong>With these dates the consent stops applying on {formatDate(applies)}.</Typography.Paragraph>}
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
  const save = async () => {
    if (!consent) return;
    if (!endedOn) { setError('Enter the date it ended.'); return; }
    if (reason.trim().length < 3) { setError('Say why the consent ended.'); return; }
    setSaving(true); setError(null);
    try {
      await cPost(`/consents/${consent.id}/end`, { endedOn, reason: reason.trim(), guardianshipChanged: guardianship });
      message.success('Consent ended. A task was created to offer the member a new form.');
      refresh(); onClose();
    } catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title="End this consent" open={Boolean(consent)} onCancel={onClose} okText="End consent" okButtonProps={{ loading: saving }} onOk={() => void save()} destroyOnHidden>
      <Typography.Paragraph type="secondary">Use this when the consent stops for a reason other than the member taking it back: for example a guardianship change, or the member no longer meets an AB 133 condition. If the member took it back, record a revocation instead.</Typography.Paragraph>
      <Form layout="vertical">
        <Form.Item label="Date it ended" required htmlFor="clc-end-on"><span className="clc-date"><DateInput id="clc-end-on" value={endedOn ?? undefined} onChange={setEndedOn} /></span></Form.Item>
        <Form.Item><Checkbox checked={guardianship} onChange={(e) => { setGuardianship(e.target.checked); if (e.target.checked && !reason) setReason('Guardianship changed'); }}>Guardianship changed on this date</Checkbox></Form.Item>
        <Form.Item label="Why it ended" required htmlFor="clc-end-reason"><Input id="clc-end-reason" maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} /></Form.Item>
      </Form>
      {error && <Alert type="error" showIcon title={error} />}
    </Modal>
  );
}

function AscmiCard({ panel, today, onRecord, onOpen, canCreate }: { panel: ConsentPanel; today: string; onRecord: () => void; onOpen: (id: string) => void; canCreate: boolean }) {
  const { ascmi } = panel;
  const label = usePickLabel();
  const onFile = Boolean(ascmi.id);
  const live = ascmi.status === 'active' || ascmi.status === 'expiring';
  const record = panel.consents.find((c) => c.id === ascmi.id);
  return (
    <Card className={`cl-card clc-ascmi clc-ascmi-${live ? 'live' : onFile ? 'ended' : 'none'}`}
      title={<span className="cl-row">ASCMI data-sharing consent <PickTag list="consent_status" value={ascmi.status} /></span>}
      extra={<div className="cl-row">{onFile && <Button onClick={() => onOpen(ascmi.id!)}>Open</Button>}{canCreate && <Button type={live ? 'default' : 'primary'} icon={<PlusOutlined />} onClick={onRecord}>{onFile ? 'Record a new form' : 'Record the form'}</Button>}</div>}>
      {!onFile ? (
        <Alert type="warning" showIcon title="Not on file" description={ascmi.message ?? 'No ASCMI form is on file.'} />
      ) : (
        <div className="cl-stack">
          {ascmi.status === 'expiring' && <Alert type="warning" showIcon title={`This consent ends on ${formatDate(ascmi.expiresOn)}`} description="Offer the member a new form before then so sharing is not interrupted." />}
          {ascmi.status === 'revoked' && <Alert type="error" showIcon title={`The member took this consent back. It stopped applying on ${formatDate(ascmi.revocationEffectiveOn)}.`} description="Every “Yes” below now counts as “No”. Offer a new form if the member wishes." />}
          {['expired', 'ended', 'superseded'].includes(ascmi.status) && <Alert type="warning" showIcon title="This form is no longer in effect" description="Sharing that needs consent is held until a new form is signed. Care is not held up." />}
          <Facts columns={4} items={[
            { label: 'Form', value: `${ascmi.formNumber ?? ''} (${label('consent_type', ascmi.type)})` },
            { label: 'Signed', value: formatDate(ascmi.signedOn) },
            { label: 'Ends', value: <EndsCell consent={{ expires_on: ascmi.expiresOn, status: ascmi.status }} today={today} /> },
            { label: 'Signed by', value: (ascmi.signers ?? []).map((s) => label('consent_signer', s)).join(' and ') },
            { label: 'Text or phone contact', value: ascmi.contactChoice ? `${ascmi.contactChoice}${record?.contact_phone && ascmi.contactChoice !== 'No' ? `, ${formatPhone(record.contact_phone)}` : ''}` : null },
          ]} />
          <div>
            <Typography.Text type="secondary" className="cl-small">Permissions on the form</Typography.Text>
            <ul className="clc-perm-list">
              {Object.keys(ascmi.choices ?? {}).map((key) => <li key={key} className="clc-perm-row"><span>{PERMISSION_LABEL[key] ?? key}</span><Answer value={ascmi.status === 'revoked' ? 'No (consent taken back)' : ascmi.choices?.[key]} /></li>)}
            </ul>
          </div>
        </div>
      )}
    </Card>
  );
}

function ConsentDetail({ consent, today, onRevoke, onEnd, canEdit }: { consent: ConsentRow; today: string; onRevoke: () => void; onEnd: () => void; canEdit: boolean }) {
  const { personName } = useMeta();
  const label = usePickLabel();
  const live = consent.status === 'active' || consent.status === 'expiring';
  const ascmi = isAscmiType(consent.type);
  return (
    <div className="cl-stack">
      <div className="cl-row-between">
        <span className="cl-row"><PickTag list="consent_status" value={consent.status} />{consent.declined && <Typography.Text type="secondary">The member chose not to sign on {formatDate(consent.declined_on)}.</Typography.Text>}</span>
        {canEdit && live && <span className="cl-row"><Button onClick={onEnd}>End for another reason</Button><Button danger onClick={onRevoke}>Record a revocation</Button></span>}
      </div>
      {consent.revocation_effective_on && <Alert type="error" showIcon title={`Taken back. Stopped applying on ${formatDate(consent.revocation_effective_on)}.`} description={`Revocation signed ${formatDate(consent.revocation_signed_on)}, received ${formatDate(consent.revocation_received_on)} (${label('consent_method', consent.revocation_method)})${consent.revocation_form ? `, form ${consent.revocation_form}` : ''}. It applies from the later of the two dates.`} />}
      {consent.ended_on && <Alert type="warning" showIcon title={`Ended on ${formatDate(consent.ended_on)}`} description={consent.ended_reason} />}
      {consent.superseded_on && <Alert type="info" showIcon title={`Replaced by a newer form on ${formatDate(consent.superseded_on)}`} />}
      <Facts columns={2} items={[
        { label: 'Consent', value: label('consent_type', consent.type) }, consent.title ? { label: 'Title', value: consent.title } : null,
        consent.form_number ? { label: 'Form number and edition', value: `${consent.form_number}${consent.form_edition ? `, ${consent.form_edition}` : ''}` } : null,
        { label: 'Date signed', value: formatDate(consent.signed_on) }, consent.received_on ? { label: 'Date received', value: formatDate(consent.received_on) } : null,
        { label: 'Ends', value: <EndsCell consent={consent} today={today} /> },
        { label: 'Who signed', value: (consent.signers ?? []).map((s) => label('consent_signer', s)).join(' and ') },
        { label: 'Signer name', value: consent.signer_name }, consent.signer_relationship ? { label: 'Relationship to member', value: label('relationship', consent.signer_relationship) } : null,
        consent.legal_rep_authority ? { label: 'Legal authority', value: 'On file' } : null,
        consent.determined_by ? { label: 'Staff who determined who signs', value: personName(consent.determined_by) } : null,
        { label: 'How it was signed', value: label('consent_method', consent.method) },
        consent.collected_by ? { label: 'Collected by', value: personName(consent.collected_by) } : null,
        consent.document_ref ? { label: 'Signed copy', value: consent.document_ref } : null, consent.witness ? { label: 'Witness', value: consent.witness } : null,
        consent.recording_ref ? { label: 'Recording', value: consent.recording_ref } : null,
        consent.reminder_on && live ? { label: 'Reminder task on', value: formatDate(consent.reminder_on) } : null,
      ]} />
      {ascmi && consent.criteria && (
        <div>
          <Typography.Title level={5}>Questions that chose the form</Typography.Title>
          <ul className="clc-perm-list">{AB133_QUESTIONS.map((q) => <li key={q.key} className="clc-perm-row"><span>{q.label}</span><strong>{consent.criteria?.[q.key] === true ? 'Yes' : consent.criteria?.[q.key] === false ? 'No' : '—'}</strong></li>)}</ul>
        </div>
      )}
      {ascmi && consent.choices && (
        <div>
          <Typography.Title level={5}>What the member chose</Typography.Title>
          <ul className="clc-perm-list">
            {Object.entries(consent.choices).map(([key, value]) => <li key={key} className="clc-perm-row"><span>{PERMISSION_LABEL[key] ?? key}</span><Answer value={value} /></li>)}
            <li className="clc-perm-row"><span>Text or phone contact</span><strong>{consent.contact_choice ?? '—'}{consent.contact_phone && consent.contact_choice !== 'No' ? `, ${formatPhone(consent.contact_phone)}` : ''}</strong></li>
          </ul>
        </div>
      )}
      {consent.type === 'release_of_information' && (
        <Facts columns={2} items={[
          { label: 'Kinds of information covered', value: (consent.categories ?? []).map((c) => label('disclosure_category', c)).join(', ') },
          { label: 'Who may receive it', value: consent.recipient_name }, { label: 'Purpose', value: consent.purpose },
        ]} />
      )}
      {consent.notes && <div><Typography.Text type="secondary">Notes</Typography.Text><div className="cl-pre">{consent.notes}</div></div>}
      <Typography.Text type="secondary" className="cl-small">A signed consent is never edited. A change of choices is a new form; ending it is a revocation.</Typography.Text>
    </div>
  );
}

export function MemberConsentsTab({ member }: { member?: RecordRow }) {
  const { can } = useMeta();
  const label = usePickLabel();
  const today = useToday();
  const query = useConsentPanel(member?.id);
  const [wizard, setWizard] = useState<{ type: string | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ConsentRow | null>(null);
  const [ending, setEnding] = useState<ConsentRow | null>(null);
  const [disclosure, setDisclosure] = useState<DisclosurePreset | null | false>(false);
  const canCreate = can('consent.create');
  const canEdit = can('consent.edit');
  if (!member) return null;

  const choiceSummary = (c: ConsentRow): ReactNode => {
    if (c.declined) return <span className="cl-muted">Chose not to sign</span>;
    if (isAscmiType(c.type) && c.choices) {
      const yes = Object.entries(c.choices).filter(([, v]) => v === 'Yes').map(([k]) => PERMISSION_LABEL[k] ?? k);
      const total = Object.keys(c.choices).length;
      return <Tooltip title={yes.length ? `Yes to: ${yes.join('; ')}` : 'No to every permission'}><span>{yes.length} of {total} permissions Yes{c.contact_choice ? `; contact: ${c.contact_choice}` : ''}</span></Tooltip>;
    }
    if (c.type === 'release_of_information') return <span>{(c.categories ?? []).map((k) => label('disclosure_category', k)).join(', ')}{c.recipient_name ? ` to ${c.recipient_name}` : ''}</span>;
    return <span className="ss-empty">—</span>;
  };

  return (
    <Loadable query={query}>
      {(panel) => {
        const open = panel.consents.find((c) => c.id === openId) ?? null;
        return (
          <div className="cl-stack clc-tab">
            <div className="cl-row-between cl-no-print">
              <Typography.Text type="secondary">Not having a consent never holds up care. It limits what may be shared outside the agency.</Typography.Text>
              {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => setWizard({ type: null })}>Record a consent</Button>}
            </div>
            <div className="cl-no-print"><AscmiCard panel={panel} today={today} canCreate={canCreate} onRecord={() => setWizard({ type: 'ascmi_ab133' })} onOpen={setOpenId} /></div>

            <Card className="cl-card cl-card-flush cl-no-print" title="Agency consents and notices">
              {panel.checklist.length === 0 ? <div className="clc-pad"><Blank>The agency has not set up a checklist of consents and notices.</Blank></div> : (
                <ul className="clc-checklist">
                  {panel.checklist.map((item) => (
                    <li key={item.type} className="clc-check-row">
                      <span className="clc-check-name">{label('consent_type', item.type)}</span>
                      <PickTag list="consent_status" value={item.status} />
                      <span className="clc-check-dates cl-muted">{item.signedOn ? `Signed ${formatDate(item.signedOn)}` : 'Not on file'}{item.expiresOn ? `, ends ${formatDate(item.expiresOn)}` : ''}</span>
                      <span className="clc-check-actions">
                        {item.consentId && <Button size="small" onClick={() => setOpenId(item.consentId)}>Open</Button>}
                        {canCreate && !['active'].includes(item.status) && <Button size="small" type={item.consentId ? 'default' : 'primary'} ghost={!item.consentId} onClick={() => setWizard({ type: item.type })}>Record</Button>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="cl-card cl-card-flush cl-no-print" title={`Consent ledger (${panel.consents.length})`}>
              <div className="cl-table cl-table-plain">
                <Table<ConsentRow>
                  rowKey="id" size="small" dataSource={panel.consents} pagination={panel.consents.length > 15 ? { pageSize: 15 } : false} scroll={{ x: 980 }}
                  locale={{ emptyText: <Blank action={canCreate ? <Button type="primary" onClick={() => setWizard({ type: null })}>Record a consent</Button> : undefined}>No consents are recorded for this member yet.</Blank> }}
                  onRow={(row) => ({ onClick: () => setOpenId(row.id), onKeyDown: (e) => { if (e.key === 'Enter') setOpenId(row.id); }, tabIndex: 0, className: 'clc-click-row' })}
                  columns={[
                    { title: 'Consent', key: 'type', render: (_, c) => <span><strong>{label('consent_type', c.type)}</strong>{c.title ? <div className="cl-muted cl-small">{c.title}</div> : null}</span> },
                    { title: 'Form and edition', key: 'form', render: (_, c) => (c.form_number ? <span>{c.form_number}<div className="cl-muted cl-small">{c.form_edition}</div></span> : <span className="ss-empty">—</span>) },
                    { title: 'Choices', key: 'choices', render: (_, c) => choiceSummary(c) },
                    { title: 'Signer', key: 'signer', render: (_, c) => (c.signer_name ? <span>{c.signer_name}<div className="cl-muted cl-small">{c.signer_relationship ? label('relationship', c.signer_relationship) : (c.signers ?? []).map((s) => label('consent_signer', s)).join(' and ')}</div></span> : <span className="ss-empty">—</span>) },
                    { title: 'Method', dataIndex: 'method', render: (v: string | null) => label('consent_method', v) || <span className="ss-empty">—</span> },
                    { title: 'Signed', dataIndex: 'signed_on', width: 120, render: (v: string | null, c) => (v ? <span className="ss-num">{formatDate(v)}</span> : c.declined_on ? <span className="cl-muted">Declined {formatDate(c.declined_on)}</span> : <span className="ss-empty">—</span>) },
                    { title: 'Ends', key: 'ends', render: (_, c) => (c.signed_on ? <EndsCell consent={c} today={today} /> : <span className="ss-empty">—</span>) },
                    { title: 'Status', dataIndex: 'status', width: 130, render: (v: string) => <PickTag list="consent_status" value={v} /> },
                  ]}
                />
              </div>
            </Card>

            <div className="cl-no-print"><ShareCheckTool memberId={panel.member.id} onLog={(q) => setDisclosure(q)} /></div>
            <DisclosureLog memberId={panel.member.id} memberName={panel.member.name} onNew={() => setDisclosure(null)} />

            <Drawer title={open ? `${open.number ?? 'Consent'}: ${label('consent_type', open.type)}` : ''} open={Boolean(open)} onClose={() => setOpenId(null)} size="large" rootClassName="clc-drawer">
              {open && <ConsentDetail consent={open} today={today} canEdit={canEdit} onRevoke={() => setRevoking(open)} onEnd={() => setEnding(open)} />}
            </Drawer>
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
