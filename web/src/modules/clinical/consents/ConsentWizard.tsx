// Record a consent in guided steps: which form applies, explain it, capture the choices, who signed, review.
// Nothing is pre-selected and no name is prefilled. The ASCMI permission wording comes from the server.
import { UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Radio, Select, Spin, Steps, Typography, Upload } from 'antd';
import { uploadFile as uploadDocument } from '../../documents/api';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { listRecords } from '../../../lib/records';
import { formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useClinicalSettings, useMemberEpisodes, useRefreshClinical, useToday } from '../api';
import { Facts, usePickLabel } from '../shared';
import { AB133_QUESTIONS, isAscmiType, loadAscmiForm, PERMISSION_LABEL, type AscmiForm, type ConsentPanel } from './data';

type Criteria = Partial<Record<'managed_care' | 'bh_services' | 'ji_prerelease', boolean>>;
interface Draft {
  kind: 'ascmi' | 'other' | null; type: string | null; criteria: Criteria; explained: boolean; choices: Record<string, string>; contact_choice: string | null; contact_phone: string;
  categories: string[]; recipient_name: string; recipient_organization_id: string | null; purpose: string; expires_on: string | null; expiry_event: string; title: string;
  signers: string[]; signer_name: string; signer_relationship: string | null; legal_rep_authority: boolean; determined_by: string | null; method: string | null;
  signed_on: string | null; received_on: string | null; document_ref: string; witness: string; recording_ref: string; notes: string; episode_id: string | null; signature_request_id: string | null; document_id: string | null;
}
const blank = (today: string, type?: string | null): Draft => ({
  kind: type ? (isAscmiType(type) ? 'ascmi' : 'other') : null, type: type && !isAscmiType(type) ? type : null, criteria: {}, explained: false, choices: {}, contact_choice: null, contact_phone: '',
  categories: [], recipient_name: '', recipient_organization_id: null, purpose: '', expires_on: null, expiry_event: '', title: '',
  signers: [], signer_name: '', signer_relationship: null, legal_rep_authority: false, determined_by: null, method: null, signed_on: today, received_on: null,
  document_ref: '', witness: '', recording_ref: '', notes: '', episode_id: null, signature_request_id: null, document_id: null,
});
const STEPS = ['Which form', 'Explain', 'Choices', 'Signature', 'Review'];

export function ConsentWizard({ open, onClose, panel, presetType }: { open: boolean; onClose: () => void; panel: ConsentPanel; presetType?: string | null }) {
  const { picklist, personName } = useMeta();
  const { message } = App.useApp();
  const label = usePickLabel();
  const today = useToday();
  const refresh = useRefreshClinical();
  const settings = useClinicalSettings();
  const episodes = useMemberEpisodes(panel.member.id);
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => blank(today, presetType));
  const [form, setForm] = useState<AscmiForm | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const navigate = useNavigate();
  const [declining, setDeclining] = useState(false);
  const [declineNote, setDeclineNote] = useState('');
  const set = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch })); setProblems([]); };

  useEffect(() => {
    if (open) { setStep(0); setDraft(blank(today, presetType)); setForm(null); setProblems([]); setDeclining(false); setDeclineNote(''); }
  }, [open, presetType, today]);

  // Answers already given for the member's open episode (in the workflow) start the questions, so nobody asks twice.
  useEffect(() => {
    if (!open) return;
    const ep = (episodes.data ?? []).find((e) => ['ab133_managed_care', 'ab133_bh_services', 'ab133_ji_prerelease'].every((k) => typeof (e as Record<string, unknown>)[k] === 'boolean')) as Record<string, unknown> | undefined;
    if (ep) setDraft((d) => (Object.keys(d.criteria).length ? d : { ...d, criteria: { managed_care: ep.ab133_managed_care as boolean, bh_services: ep.ab133_bh_services as boolean, ji_prerelease: ep.ab133_ji_prerelease as boolean } }));
  }, [open, episodes.data]);
  // Completed signature requests for this member: an electronic signature is one of these, signed in the signer's own session.
  const signed = useQuery({
    queryKey: ['records', 'signature_request', 'member-completed', panel.member.id],
    queryFn: () => listRecords('signature_request', { filters: [{ field: 'member_id', op: 'eq', value: panel.member.id }, { field: 'status', op: 'eq', value: 'completed' }], sort: [{ field: 'completed_at', dir: 'desc' }], pageSize: 50 }),
    enabled: open,
  });
  // The form is chosen by the server from the three answers. It is asked again whenever an answer changes.
  const criteriaKey = AB133_QUESTIONS.map((q) => String(draft.criteria[q.key])).join(',');
  const criteriaDone = AB133_QUESTIONS.every((q) => typeof draft.criteria[q.key] === 'boolean');
  useEffect(() => {
    if (!open || draft.kind !== 'ascmi') return;
    setForm(null);
    if (!criteriaDone) return;
    let live = true;
    setFormBusy(true);
    loadAscmiForm(draft.criteria as Required<Criteria>)
      .then((result) => { if (live) { setForm(result); setDraft((d) => ({ ...d, type: result.type, choices: {} })); } })
      .catch((e) => { if (live) setProblems([errorText(e)]); })
      .finally(() => { if (live) setFormBusy(false); });
    return () => { live = false; };
    // criteriaKey stands for the three answers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draft.kind, criteriaKey]);

  const ascmi = draft.kind === 'ascmi';
  const release = draft.type === 'release_of_information';
  const otherTypes = (picklist('consent_type')?.options ?? []).filter((o) => !isAscmiType(o.value) && o.active !== false);
  const verbalAllowed = Boolean(settings.data?.settings.verbalConsentAccepted) && !(ascmi && draft.choices.SUD_PART2 === 'Yes');
  const episodeId = draft.episode_id ?? (episodes.data?.[0]?.id as string | undefined) ?? null;

  const check = (at: number): string[] => {
    const out: string[] = [];
    if (at === 0) {
      if (!draft.kind) out.push('Choose the kind of consent.');
      else if (ascmi && !criteriaDone) out.push('Answer all three questions so the right state form is used.');
      else if (ascmi && !form) out.push('The form could not be loaded yet. Try again in a moment.');
      else if (!ascmi && !draft.type) out.push('Choose the consent or notice.');
    }
    if (at === 1 && !draft.explained) out.push('Tick the box to confirm you went through the form with the signer.');
    if (at === 2) {
      if (ascmi && form) {
        for (const p of form.permissions) if (!draft.choices[p.key]) out.push(`Record the answer for “${PERMISSION_LABEL[p.key] ?? p.key}”.`);
        if (!draft.contact_choice) out.push('Record the choice about text and phone contact.');
        else if (draft.contact_choice !== 'No' && draft.contact_phone.replace(/\D/g, '').length < 10) out.push('Enter the phone number the member agreed to be contacted on.');
      }
      if (release) {
        if (!draft.categories.length) out.push('Choose the kinds of information this release covers.');
        if (!draft.recipient_name.trim() && !draft.recipient_organization_id) out.push('Name who may receive the information.');
        if (!draft.expires_on && !draft.expiry_event.trim()) out.push('A release needs an end date or an event that ends it.');
      }
      if (draft.expires_on && draft.signed_on && draft.expires_on < draft.signed_on) out.push('The end date is before the date signed.');
    }
    if (at === 3) {
      if (!draft.signers.length) out.push('Record who signed.');
      if (!draft.signer_name.trim()) out.push('Type the name of the person who signed.');
      if (draft.signers.includes('representative') && !draft.signer_relationship) out.push('Choose the representative’s relationship to the member.');
      if (ascmi && !draft.determined_by) out.push('Choose the staff member who determined who signs.');
      if (!draft.method) out.push('Choose how it was signed.');
      if (draft.method === 'electronic' && !draft.signature_request_id) out.push(ascmi ? 'Use “Send for signature” above: the consent is recorded when the signer signs. Or pick a request they already signed.' : 'Pick the completed signature request. An electronic signature is made by the signer in their own session, not typed here.');
      if (draft.method === 'written' && !draft.document_id) out.push('Upload the scanned signed form.');
      if (!draft.signed_on) out.push('Enter the date signed.');
      else if (draft.signed_on > today) out.push('The date signed cannot be in the future.');
    }
    return out;
  };
  const next = () => { const found = check(step); setProblems(found); if (!found.length) setStep(step + 1); };
  const goTo = (target: number) => {
    if (target <= step) { setProblems([]); setStep(target); return; }
    for (let i = step; i < target; i++) { const found = check(i); if (found.length) { setProblems(found); setStep(i); return; } }
    setStep(target);
  };

  const base = () => ({ member_id: panel.member.id, episode_id: episodeId, type: draft.type, ...(ascmi ? { criteria: draft.criteria } : {}), ...(draft.title.trim() ? { title: draft.title.trim() } : {}) });
  const save = async () => {
    const found = [0, 1, 2, 3].flatMap(check);
    if (found.length) { setProblems(found); return; }
    setSaving(true);
    try {
      await cPost('/consents', {
        ...base(),
        ...(ascmi ? { choices: draft.choices, contact_choice: draft.contact_choice, contact_phone: draft.contact_choice === 'No' ? null : draft.contact_phone.trim() } : {}),
        ...(release ? { categories: draft.categories, recipient_name: draft.recipient_name.trim() || null, recipient_organization_id: draft.recipient_organization_id, purpose: draft.purpose.trim() || null } : {}),
        ...(!ascmi ? { expires_on: draft.expires_on, expiry_event: draft.expiry_event.trim() || null } : {}),
        signers: draft.signers, signer_name: draft.signer_name.trim(), signer_relationship: draft.signers.includes('representative') ? draft.signer_relationship : null,
        legal_rep_authority: draft.legal_rep_authority, determined_by: draft.determined_by, method: draft.method, signed_on: draft.signed_on, received_on: draft.received_on,
        document_ref: draft.document_ref.trim() || null, document_id: draft.method === 'written' ? draft.document_id : null, signature_request_id: draft.method === 'electronic' ? draft.signature_request_id : null, witness: draft.witness.trim() || null, recording_ref: draft.method === 'verbal' ? draft.recording_ref.trim() || null : null, notes: draft.notes.trim() || null,
      });
      message.success('Consent recorded');
      refresh(); onClose();
    } catch (e) { setProblems([errorText(e)]); }
    finally { setSaving(false); }
  };
  // Electronic signature of the state's form: the request carries the answers, and the consent is recorded when it is signed.
  const sendForSignature = async () => {
    const found = [0, 1, 2].flatMap(check);
    if (!draft.signer_name.trim()) found.push('Enter the name of the person who signs.');
    if (found.length) { setProblems(found); return; }
    setSending(true); setProblems([]);
    try {
      const sent = await cPost<{ requestId: string; number: string }>('/consents/for-signature', {
        ...base(), choices: draft.choices, contact_choice: draft.contact_choice, contact_phone: draft.contact_choice === 'No' ? null : draft.contact_phone.trim(),
        signers: draft.signers, signer_name: draft.signer_name.trim(), signer_relationship: draft.signers.includes('representative') ? draft.signer_relationship : null, legal_rep_authority: draft.legal_rep_authority, determined_by: draft.determined_by, notes: draft.notes.trim() || null,
      });
      message.success(`Sent for signature (${sent.number}). The consent is recorded when it is signed.`);
      refresh(); onClose(); navigate(`/documents/signing/${sent.requestId}`);
    } catch (e) { setProblems([errorText(e)]); }
    finally { setSending(false); }
  };
  // The form is still to be signed when it goes out for an electronic signature.
  const toSign = draft.method === 'electronic' && !draft.signature_request_id;
  const saveDeclined = async () => {
    setSaving(true);
    try {
      await cPost('/consents', { ...base(), declined: true, declined_on: today, notes: declineNote.trim() || null });
      message.success('Recorded that the member chose not to sign');
      refresh(); onClose();
    } catch (e) { setProblems([errorText(e)]); }
    finally { setSaving(false); }
  };

  const typeLabel = ascmi ? (form ? `ASCMI, ${form.formNumber}` : 'ASCMI') : label('consent_type', draft.type);
  const review = useMemo(() => [
    { label: 'Consent', value: typeLabel },
    ascmi && form ? { label: 'Form edition', value: form.edition } : null,
    ...(ascmi && form ? form.permissions.map((p) => ({ label: PERMISSION_LABEL[p.key] ?? p.key, value: draft.choices[p.key] })) : []),
    ascmi ? { label: 'Text or phone contact', value: draft.contact_choice === 'No' || !draft.contact_choice ? draft.contact_choice : `${draft.contact_choice}, ${formatPhone(draft.contact_phone)}` } : null,
    release ? { label: 'Kinds of information', value: draft.categories.map((c) => label('disclosure_category', c)).join(', ') } : null,
    release ? { label: 'Who may receive it', value: draft.recipient_name || (draft.recipient_organization_id ? 'Organization on file' : '') } : null,
    release && draft.purpose ? { label: 'Purpose', value: draft.purpose } : null,
    !ascmi ? { label: 'Ends', value: draft.expires_on ? formatDate(draft.expires_on) : draft.expiry_event || 'No end date' } : { label: 'Ends', value: 'Worked out when saved: one year after signing, or sooner at the 18th birthday' },
    { label: 'Who signed', value: draft.signers.map((s) => label('consent_signer', s)).join(' and ') },
    { label: 'Signer name', value: draft.signer_name },
    draft.signers.includes('representative') ? { label: 'Relationship', value: label('relationship', draft.signer_relationship) } : null,
    draft.determined_by ? { label: 'Staff who determined who signs', value: personName(draft.determined_by) } : null,
    { label: 'How it was signed', value: label('consent_method', draft.method) },
    { label: 'Date signed', value: formatDate(draft.signed_on) },
    draft.document_ref ? { label: 'Signed copy', value: draft.document_ref } : null,
  ], [typeLabel, ascmi, form, release, draft, label, personName]);

  return (
    <Drawer
      title={declining ? 'Member chose not to sign' : 'Record a consent'} open={open} onClose={onClose} size="large" rootClassName="clc-drawer" destroyOnHidden
      footer={declining ? (
        <div className="clc-drawer-foot"><Button onClick={() => setDeclining(false)}>Back</Button><Button type="primary" loading={saving} onClick={() => void saveDeclined()}>Save as not signed</Button></div>
      ) : (
        <div className="clc-drawer-foot">
          <Button onClick={() => (step === 0 ? onClose() : goTo(step - 1))}>{step === 0 ? 'Cancel' : 'Back'}</Button>
          <span className="cl-grow" />
          {step >= 1 && step < 4 && <Button onClick={() => { const found = check(0); if (found.length) { setProblems(found); setStep(0); } else setDeclining(true); }}>Member chose not to sign</Button>}
          {step < 4 ? <Button type="primary" onClick={next}>Next</Button> : <Button type="primary" loading={saving} onClick={() => void save()}>Save consent</Button>}
        </div>
      )}
    >
      {declining ? (
        <div className="cl-stack">
          <Alert type="info" showIcon title={`${typeLabel}: not signed`} description="Care, notes and tasks continue. Information that needs this consent will not be shared, and the sharing check will say why." />
          <Form layout="vertical">
            <Form.Item label="Date"><Typography.Text>{formatDate(today)}</Typography.Text></Form.Item>
            <Form.Item label="Note (optional)" htmlFor="clc-decline-note"><Input.TextArea id="clc-decline-note" rows={3} maxLength={2000} value={declineNote} onChange={(e) => setDeclineNote(e.target.value)} placeholder="What the member said, or when to offer it again" /></Form.Item>
          </Form>
          {problems.length > 0 && <Alert type="error" showIcon title="This could not be saved" description={<ul className="clc-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
        </div>
      ) : (
        <div className="cl-stack">
          <Steps size="small" current={step} onChange={goTo} responsive={false} className="clc-steps" items={STEPS.map((title) => ({ title }))} />
          <Form layout="vertical" className="clc-wizard-form">
            {step === 0 && (
              <>
                <Form.Item label="What are you recording?" required>
                  <Radio.Group className="clc-radio-cards" value={draft.kind} onChange={(e) => set({ kind: e.target.value, type: null })}>
                    <Radio value="ascmi" className="clc-radio-card"><strong>ASCMI data-sharing consent</strong><span className="clc-radio-sub">The state form that lets Care Partners share information (DHCS 0303 or DHCS 0309).</span></Radio>
                    <Radio value="other" className="clc-radio-card"><strong>Another consent, release or notice</strong><span className="clc-radio-sub">Release of information, privacy notice, consent for services, telehealth and the agency’s other forms.</span></Radio>
                  </Radio.Group>
                </Form.Item>
                {ascmi && (
                  <>
                    <Typography.Paragraph type="secondary">Answer all three questions. They decide which state form applies; nothing is guessed.</Typography.Paragraph>
                    {AB133_QUESTIONS.map((q) => (
                      <Form.Item key={q.key} label={q.label} required>
                        <Radio.Group aria-label={q.label} value={draft.criteria[q.key]} onChange={(e) => set({ criteria: { ...draft.criteria, [q.key]: e.target.value } })} options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} />
                      </Form.Item>
                    ))}
                    {formBusy && <Spin size="small" />}
                    {form && <Alert type="success" showIcon title={`Use form ${form.formNumber} (${form.type === 'ascmi_ab133' ? 'AB 133 form' : 'Non-AB 133 form'})`} description={`Edition: ${form.edition}. It has ${form.permissions.length} permissions to answer.`} />}
                  </>
                )}
                {draft.kind === 'other' && (
                  <>
                    <Form.Item label="Consent or notice" required htmlFor="clc-consent-type">
                      <Select id="clc-consent-type" className="ss-full" placeholder="Choose" showSearch={{ optionFilterProp: 'label' }} value={draft.type ?? undefined} onChange={(v) => set({ type: v })} options={otherTypes.map((o) => ({ value: o.value, label: o.label }))} />
                    </Form.Item>
                    <Form.Item label="Title (optional)" htmlFor="clc-consent-title" extra="For example the name of the agency’s own form."><Input id="clc-consent-title" maxLength={200} value={draft.title} onChange={(e) => set({ title: e.target.value })} /></Form.Item>
                  </>
                )}
                {(episodes.data?.length ?? 0) > 1 && (
                  <Form.Item label="Episode" htmlFor="clc-consent-episode">
                    <Select id="clc-consent-episode" className="ss-full" value={episodeId ?? undefined} onChange={(v) => set({ episode_id: v })} options={(episodes.data ?? []).map((e) => ({ value: e.id, label: String(e._name ?? e.number ?? 'Episode') }))} />
                  </Form.Item>
                )}
              </>
            )}
            {step === 1 && (
              <>
                <Typography.Title level={5}>Go through the form with the signer</Typography.Title>
                <ul className="clc-notes">
                  {(ascmi && form ? form.notes : ['Go through the agency’s form with the member in their own language and answer their questions.', 'Signing is the member’s choice.', 'Record each answer exactly as the member gave it.']).map((n) => <li key={n}>{n}</li>)}
                </ul>
                {panel.member.minor && <Alert className="ss-gap-bottom" type="warning" showIcon title="This member is under 18" description="Staff decide who signs (the member, a parent or guardian, or both) and record who made that decision. The product does not decide it." />}
                {ascmi && form && <Typography.Paragraph type="secondary">Form {form.formNumber}, edition {form.edition}. A consent can be taken back later with form {form.revocationForm.number}.</Typography.Paragraph>}
                <Checkbox checked={draft.explained} onChange={(e) => set({ explained: e.target.checked })}>I went through this form with the signer and answered their questions.</Checkbox>
              </>
            )}
            {step === 2 && (
              <>
                {ascmi && form && (
                  <>
                    <Typography.Paragraph type="secondary">Record each answer exactly as it is on the signed form. Nothing is selected for you.</Typography.Paragraph>
                    {form.permissions.map((p) => (
                      <fieldset key={p.key} className="clc-permission">
                        <legend className="clc-permission-name">{PERMISSION_LABEL[p.key] ?? p.key}</legend>
                        <blockquote className="clc-permission-text">{p.text}</blockquote>
                        <Radio.Group aria-label={PERMISSION_LABEL[p.key] ?? p.key} className="clc-answer-group" value={draft.choices[p.key]} onChange={(e) => set({ choices: { ...draft.choices, [p.key]: e.target.value } })} options={p.answers.map((a) => ({ value: a, label: a }))} />
                      </fieldset>
                    ))}
                    <Form.Item label="May we contact the member by text or phone call?" required>
                      <Radio.Group aria-label="Text or phone contact" className="clc-answer-group" value={draft.contact_choice} onChange={(e) => set({ contact_choice: e.target.value })} options={form.contactChoices.map((a) => ({ value: a, label: a }))} />
                    </Form.Item>
                    {draft.contact_choice && draft.contact_choice !== 'No' && (
                      <Form.Item label="Phone number for this contact" required htmlFor="clc-consent-phone"><Input id="clc-consent-phone" type="tel" inputMode="tel" autoComplete="off" className="clc-short" placeholder="(555) 555-0100" value={draft.contact_phone} onChange={(e) => set({ contact_phone: e.target.value })} /></Form.Item>
                    )}
                  </>
                )}
                {release && (
                  <>
                    <Form.Item label="Kinds of information this release covers" required>
                      <Checkbox.Group className="clc-category-grid" value={draft.categories} onChange={(v) => set({ categories: v as string[] })} options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
                    </Form.Item>
                    <div className="clc-form-grid">
                      <Form.Item label="Who may receive it" required htmlFor="clc-release-recipient"><Input id="clc-release-recipient" maxLength={250} placeholder="Person or organization name" value={draft.recipient_name} onChange={(e) => set({ recipient_name: e.target.value })} /></Form.Item>
                      <Form.Item label="Organization on file (optional)" htmlFor="clc-release-org"><LookupInput id="clc-release-org" object="organization" value={draft.recipient_organization_id ?? undefined} onChange={(v) => set({ recipient_organization_id: v })} /></Form.Item>
                    </div>
                    <Form.Item label="Purpose" htmlFor="clc-release-purpose"><Input id="clc-release-purpose" maxLength={250} value={draft.purpose} onChange={(e) => set({ purpose: e.target.value })} /></Form.Item>
                  </>
                )}
                {!ascmi && (
                  <div className="clc-form-grid">
                    <Form.Item label={release ? 'Ends on' : 'Ends on (if it has an end date)'} htmlFor="clc-consent-expires"><DateInput id="clc-consent-expires" value={draft.expires_on ?? undefined} onChange={(v) => set({ expires_on: v })} /></Form.Item>
                    <Form.Item label="Or ends when" htmlFor="clc-consent-event" extra="For example “when services end”."><Input id="clc-consent-event" maxLength={200} value={draft.expiry_event} onChange={(e) => set({ expiry_event: e.target.value })} /></Form.Item>
                  </div>
                )}
                {ascmi && <Alert type="info" showIcon title="When it ends" description="An ASCMI consent ends one year after it is signed, or sooner on the member’s 18th birthday or a guardianship change. The date is worked out when you save." />}
              </>
            )}
            {step === 3 && (
              <>
                {panel.member.minor && <Alert className="ss-gap-bottom" type="warning" showIcon title="This member is under 18" description="Record who signed and the staff member who decided who signs. For a child under 12, permission to share Part 2 substance use information needs both the child and the parent or guardian." />}
                <Form.Item label={toSign ? 'Who signs' : 'Who signed'} required>
                  <Checkbox.Group value={draft.signers} onChange={(v) => set({ signers: v as string[] })} options={(picklist('consent_signer')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
                </Form.Item>
                <div className="clc-form-grid">
                  <Form.Item label={toSign ? 'Name of the person who signs' : 'Name of the person who signed'} required htmlFor="clc-signer-name" extra={toSign ? 'Type the signer’s name. It is never filled in for you.' : 'Type it as written on the form. It is never filled in for you.'}><Input id="clc-signer-name" autoComplete="off" maxLength={200} value={draft.signer_name} onChange={(e) => set({ signer_name: e.target.value })} /></Form.Item>
                  {draft.signers.includes('representative') && (
                    <Form.Item label="Relationship to the member" required htmlFor="clc-signer-rel"><PicklistInput id="clc-signer-rel" picklist="relationship" value={draft.signer_relationship ?? undefined} onChange={(v) => set({ signer_relationship: v as string | null })} /></Form.Item>
                  )}
                </div>
                {draft.signers.includes('representative') && <Form.Item><Checkbox checked={draft.legal_rep_authority} onChange={(e) => set({ legal_rep_authority: e.target.checked })}>The representative’s legal authority is on file</Checkbox></Form.Item>}
                <div className="clc-form-grid">
                  <Form.Item label="Staff member who determined who signs" required={ascmi} htmlFor="clc-determined-by"><UserInput id="clc-determined-by" value={draft.determined_by ?? undefined} onChange={(v) => set({ determined_by: v as string | null })} /></Form.Item>
                  <Form.Item label="Date signed" required htmlFor="clc-signed-on"><DateInput id="clc-signed-on" value={draft.signed_on ?? undefined} onChange={(v) => set({ signed_on: v })} /></Form.Item>
                </div>
                <Form.Item label="How it was signed" required extra={!verbalAllowed ? (ascmi && draft.choices.SUD_PART2 === 'Yes' ? 'Permission to share Part 2 substance use information must be in writing, so verbal consent is not offered.' : 'Recorded verbal consent is off until the agency records that its plans accept it.') : undefined}>
                  <Radio.Group aria-label="How it was signed" className="clc-answer-group" value={draft.method} onChange={(e) => set({ method: e.target.value })} options={(picklist('consent_method')?.options ?? []).map((o) => ({ value: o.value, label: o.label, disabled: o.value === 'verbal' && !verbalAllowed }))} />
                </Form.Item>
                {draft.method === 'electronic' && (
                  <Form.Item label="Completed signature request" required htmlFor="clc-sig-request"
                    extra={ascmi ? 'Only if the member already signed a request. Otherwise send the form below: the consent is recorded by itself when they sign.' : <>The signer signs in their own session; this records which request. <Link to={`/documents/signing?member=${panel.member.id}`}>Send the form for signature</Link>, then come back once it is signed.</>}>
                    <Select id="clc-sig-request" allowClear placeholder={signed.data?.records.length ? 'Choose the signed request' : 'No completed signature request for this member yet'} value={draft.signature_request_id ?? undefined} onChange={(v) => set({ signature_request_id: v ?? null })}
                      options={(signed.data?.records ?? []).map((r) => ({ value: String(r.id), label: `${String(r.number ?? '')} ${String(r.title ?? '')}${r.completed_at ? ` · signed ${formatDate(String(r.completed_at))}` : ''}`.trim() }))} />
                  </Form.Item>
                )}
                {draft.method === 'electronic' && ascmi && !draft.signature_request_id && (
                  <Alert
                    className="ss-gap-bottom" type="info" showIcon title="Send the form to the signer"
                    description="The signer sees the form with the answers recorded here, and signs or declines in their own session: in the member app, from their own link, or in person on this device. When they sign, the consent is recorded with those answers. Nobody signs for them."
                    action={<Button type="primary" loading={sending} onClick={() => void sendForSignature()}>Send for signature</Button>}
                  />
                )}
                {draft.method === 'written' && (
                  <Form.Item label="Scanned signed form" required extra="The scan is filed with the member’s documents and linked to this consent.">
                    <Upload accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff" maxCount={1} showUploadList={false} customRequest={({ file, onSuccess, onError }) => {
                      const f = file as File;
                      const sent = uploadDocument('/api/documents/upload', f, { object: 'member', record_id: panel.member.id, on_duplicate: 'keep_both' }, () => undefined);
                      sent.done.then((r) => {
                        const doc = (r.results ?? []).find((x) => x.document)?.document as { id: string; name: string } | undefined;
                        if (!doc) throw new Error((r.results ?? [])[0]?.message ?? 'The scan was not saved.');
                        set({ document_id: doc.id, document_ref: doc.name }); onSuccess?.(doc);
                      }).catch((e: unknown) => { setProblems([errorText(e)]); onError?.(e as Error); });
                    }}>
                      <Button icon={<UploadOutlined />}>{draft.document_id ? `Uploaded: ${draft.document_ref}` : 'Upload the scan'}</Button>
                    </Upload>
                  </Form.Item>
                )}
                <div className="clc-form-grid">
                  <Form.Item label="Date received (if different)" htmlFor="clc-received-on"><DateInput id="clc-received-on" value={draft.received_on ?? undefined} onChange={(v) => set({ received_on: v })} /></Form.Item>
                  <Form.Item label="Witness (optional)" htmlFor="clc-witness"><Input id="clc-witness" autoComplete="off" maxLength={200} value={draft.witness} onChange={(e) => set({ witness: e.target.value })} /></Form.Item>
                  {draft.method === 'verbal' && <Form.Item label="Where the recording is kept" htmlFor="clc-recording"><Input id="clc-recording" maxLength={250} value={draft.recording_ref} onChange={(e) => set({ recording_ref: e.target.value })} /></Form.Item>}
                </div>
                <Form.Item label="Notes (optional)" htmlFor="clc-consent-notes"><Input.TextArea id="clc-consent-notes" rows={2} maxLength={2000} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} /></Form.Item>
              </>
            )}
            {step === 4 && (
              <>
                <Typography.Title level={5}>Check it against the signed form</Typography.Title>
                <Facts columns={2} items={review} />
                <Alert className="ss-gap-top" type="warning" showIcon title="A signed consent cannot be changed after it is saved" description="To change the choices later, record a new form. To end it, record a revocation." />
              </>
            )}
          </Form>
          {problems.length > 0 && <Alert type="error" showIcon title={step === 4 ? 'This could not be saved' : 'Before you go on'} description={<ul className="clc-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
        </div>
      )}
    </Drawer>
  );
}
