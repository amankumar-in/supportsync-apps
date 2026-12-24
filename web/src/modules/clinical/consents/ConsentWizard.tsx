// Record a consent in guided steps: which form applies, explain it, capture the choices, who signed, review.
// Nothing is pre-selected and no name is prefilled. The ASCMI permission wording comes from the server.
import { UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Radio, Select, Spin, Steps, Typography, Upload } from 'antd';
import { uploadFile as uploadDocument } from '../../documents/api';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { listRecords } from '../../../lib/records';
import { formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useConsentOptions } from '../../consents/data';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useMemberEpisodes, useRefreshClinical, useToday } from '../api';
import { Facts, usePickLabel } from '../shared';
import { AB133_QUESTIONS, isAscmiType, loadAscmiForm, PERMISSION_LABEL, type AscmiForm, type ConsentPanel } from './data';

type Criteria = Partial<Record<'managed_care' | 'bh_services' | 'ji_prerelease', boolean>>;
interface Draft {
  kind: 'ascmi' | 'other' | null; type: string | null; criteria: Criteria; explained: boolean; choices: Record<string, string>; contact_choice: string | null; contact_phone: string;
  categories: string[]; recipient_name: string; recipient_organization_id: string | null; purpose: string; expires_on: string | null; expiry_event: string; title: string;
<<<<<<< HEAD
  child_treatment: boolean | null; signers: string[]; signer_name: string; signer_relationship: string | null; signer_contact_id: string | null; determined_by: string | null; method: string | null;
  signed_on: string | null; received_on: string | null; document_ref: string; witness: string; recording_ref: string; notes: string; episode_id: string | null; signature_request_id: string | null; document_id: string | null;
=======
  child_treatment: boolean | null; signers: string[]; signer_name: string; signer_relationship: string | null; legal_rep_authority: boolean; determined_by: string | null; method: string | null;
  signed_on: string | null; received_on: string | null; document_ref: string; witness: string; recording_ref: string; recording_agreed: boolean; notes: string; episode_id: string | null; signature_request_id: string | null; document_id: string | null;
>>>>>>> origin/area/member-website
}
const blank = (today: string, type?: string | null): Draft => ({
  kind: type ? (isAscmiType(type) ? 'ascmi' : 'other') : null, type: type && !isAscmiType(type) ? type : null, criteria: {}, explained: false, choices: {}, contact_choice: null, contact_phone: '',
  categories: [], recipient_name: '', recipient_organization_id: null, purpose: '', expires_on: null, expiry_event: '', title: '',
<<<<<<< HEAD
  child_treatment: null, signers: [], signer_name: '', signer_relationship: null, signer_contact_id: null, determined_by: null, method: null, signed_on: today, received_on: null,
  document_ref: '', witness: '', recording_ref: '', notes: '', episode_id: null, signature_request_id: null, document_id: null,
=======
  child_treatment: null, signers: [], signer_name: '', signer_relationship: null, legal_rep_authority: false, determined_by: null, method: null, signed_on: today, received_on: null,
  document_ref: '', witness: '', recording_ref: '', recording_agreed: false, notes: '', episode_id: null, signature_request_id: null, document_id: null,
>>>>>>> origin/area/member-website
});
const STEPS = ['Form', 'Review with signer', 'Choices', 'Signature', 'Review'];

export function ConsentWizard({ open, onClose, panel, presetType }: { open: boolean; onClose: () => void; panel: ConsentPanel; presetType?: string | null }) {
  const { picklist, personName } = useMeta();
  const { message } = App.useApp();
  const label = usePickLabel();
  const today = useToday();
  const refresh = useRefreshClinical();
  const episodes = useMemberEpisodes(panel.member.id);
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => blank(today, presetType));
  const [form, setForm] = useState<AscmiForm | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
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
  // Somebody who signs for an adult is chosen from the member's own contacts, with an authority that was checked.
  const forAdult = !panel.member.minor && draft.signers.includes('representative') && !draft.signers.includes('member');
  const people = useConsentOptions(panel.member.id, open && forAdult).data?.signers.filter((s) => s.kind === 'helper') ?? [];
  const release = draft.type === 'release_of_information';
  const otherTypes = (picklist('consent_type')?.options ?? []).filter((o) => !isAscmiType(o.value) && o.active !== false);
  const verbalAllowed = Boolean(panel.verbal?.ok) && !(ascmi && draft.choices.SUD_PART2 === 'Yes');
  const episodeId = draft.episode_id ?? (episodes.data?.[0]?.id as string | undefined) ?? null;

  const check = (at: number): string[] => {
    const out: string[] = [];
    if (at === 0) {
      if (!draft.kind) out.push('Consent kind is required.');
      else if (ascmi && !criteriaDone) out.push('Answer all three questions.');
      else if (ascmi && !form) out.push('Form not loaded. Retry.');
      else if (!ascmi && !draft.type) out.push('Consent or notice is required.');
    }
    if (at === 1 && !draft.explained) out.push('Confirm you reviewed the form with the signer.');
    if (at === 2) {
      if (ascmi && form) {
        for (const p of form.permissions) if (!draft.choices[p.key]) out.push(`${PERMISSION_LABEL[p.key] ?? p.key} is required.`);
        if (!draft.contact_choice) out.push('Text or phone contact is required.');
        else if (draft.contact_choice !== 'No' && draft.contact_phone.replace(/\D/g, '').length < 10) out.push('Contact phone is required.');
      }
      if (release) {
        if (!draft.categories.length) out.push('Information covered is required.');
        if (!draft.recipient_name.trim() && !draft.recipient_organization_id) out.push('Recipient is required.');
        if (!draft.expires_on && !draft.expiry_event.trim()) out.push('End date or end event is required.');
      }
      if (draft.expires_on && draft.signed_on && draft.expires_on < draft.signed_on) out.push('End date is before the date signed.');
    }
    if (at === 3) {
      if (!draft.signers.length) out.push('Signed by is required.');
      if (ascmi && panel.member.under_own_age && draft.child_treatment === null) out.push('Say whether this child gets substance use treatment.');
      if (forAdult) { if (!draft.signer_contact_id) out.push('Choose who signed for the member.'); } else if (!draft.signer_name.trim()) out.push('Signer name is required.');
      if (!forAdult && draft.signers.includes('representative') && !draft.signer_relationship) out.push('Relationship to member is required.');
      if (ascmi && !draft.determined_by) out.push('Signer determined by is required.');
      if (!draft.method) out.push('Signature method is required.');
      if (draft.method === 'electronic' && !draft.signature_request_id) out.push('Select a completed signature request.');
      if (draft.method === 'written' && !draft.document_id) out.push('Scanned signed form is required.');
      if (!draft.signed_on) out.push('Date signed is required.');
      else if (draft.signed_on > today) out.push('Date signed cannot be in the future.');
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
        child_treatment: ascmi && panel.member.under_own_age ? draft.child_treatment : null, signers: draft.signers, signer_name: draft.signer_name.trim(), signer_relationship: draft.signers.includes('representative') ? draft.signer_relationship : null,
<<<<<<< HEAD
        signer_contact_id: forAdult ? draft.signer_contact_id : null, determined_by: draft.determined_by, method: draft.method, signed_on: draft.signed_on, received_on: draft.received_on,
        document_ref: draft.document_ref.trim() || null, document_id: draft.method === 'written' ? draft.document_id : null, signature_request_id: draft.method === 'electronic' ? draft.signature_request_id : null, witness: draft.witness.trim() || null, recording_ref: draft.method === 'verbal' ? draft.recording_ref.trim() || null : null, notes: draft.notes.trim() || null,
=======
        legal_rep_authority: draft.legal_rep_authority, determined_by: draft.determined_by, method: draft.method, signed_on: draft.signed_on, received_on: draft.received_on,
        document_ref: draft.document_ref.trim() || null, document_id: draft.method === 'written' ? draft.document_id : null, signature_request_id: draft.method === 'electronic' ? draft.signature_request_id : null, witness: draft.witness.trim() || null, recording_ref: draft.method === 'verbal' ? draft.recording_ref.trim() || null : null,
        recording_agreed: draft.method === 'verbal' && Boolean(draft.recording_ref.trim()) && draft.recording_agreed, notes: draft.notes.trim() || null,
>>>>>>> origin/area/member-website
      });
      message.success('Consent recorded');
      refresh(); onClose();
    } catch (e) { setProblems([errorText(e)]); }
    finally { setSaving(false); }
  };
  const saveDeclined = async () => {
    setSaving(true);
    try {
      await cPost('/consents', { ...base(), declined: true, declined_on: today, notes: declineNote.trim() || null });
      message.success('Declined consent recorded');
      refresh(); onClose();
    } catch (e) { setProblems([errorText(e)]); }
    finally { setSaving(false); }
  };

  const typeLabel = ascmi ? (form ? `ASCMI ${form.formNumber}` : 'ASCMI') : label('consent_type', draft.type);
  const review = useMemo(() => [
    { label: 'Consent', value: typeLabel },
    ascmi && form ? { label: 'Edition', value: form.edition } : null,
    ...(ascmi && form ? form.permissions.map((p) => ({ label: PERMISSION_LABEL[p.key] ?? p.key, value: draft.choices[p.key] })) : []),
    ascmi ? { label: 'Text or phone contact', value: draft.contact_choice === 'No' || !draft.contact_choice ? draft.contact_choice : `${draft.contact_choice} · ${formatPhone(draft.contact_phone)}` } : null,
    release ? { label: 'Information covered', value: draft.categories.map((c) => label('disclosure_category', c)).join(', ') } : null,
    release ? { label: 'Recipient', value: draft.recipient_name || (draft.recipient_organization_id ? 'Organization on file' : '') } : null,
    release && draft.purpose ? { label: 'Purpose', value: draft.purpose } : null,
    !ascmi ? { label: 'Expires', value: draft.expires_on ? formatDate(draft.expires_on) : draft.expiry_event || 'No end date' } : { label: 'Expires', value: 'One year after signing, or at age 18' },
    { label: 'Signed by', value: draft.signers.map((s) => label('consent_signer', s)).join(' and ') },
    { label: 'Signer name', value: draft.signer_name },
    draft.signers.includes('representative') ? { label: 'Relationship', value: label('relationship', draft.signer_relationship) } : null,
    draft.determined_by ? { label: 'Signer determined by', value: personName(draft.determined_by) } : null,
    { label: 'Signature method', value: label('consent_method', draft.method) },
    { label: 'Date signed', value: formatDate(draft.signed_on) },
    draft.document_ref ? { label: 'Signed copy', value: draft.document_ref } : null,
  ], [typeLabel, ascmi, form, release, draft, label, personName]);

  return (
    <Drawer
      title={declining ? 'Consent declined' : 'Record consent'} open={open} onClose={onClose} size="large" rootClassName="clc-drawer" destroyOnHidden
      footer={declining ? (
        <div className="clc-drawer-foot"><Button onClick={() => setDeclining(false)}>Back</Button><Button type="primary" loading={saving} onClick={() => void saveDeclined()}>Record declined</Button></div>
      ) : (
        <div className="clc-drawer-foot">
          <Button onClick={() => (step === 0 ? onClose() : goTo(step - 1))}>{step === 0 ? 'Cancel' : 'Back'}</Button>
          <span className="cl-grow" />
          {step >= 1 && step < 4 && <Button onClick={() => { const found = check(0); if (found.length) { setProblems(found); setStep(0); } else setDeclining(true); }}>Member declined</Button>}
          {step < 4 ? <Button type="primary" onClick={next}>Next</Button> : <Button type="primary" loading={saving} onClick={() => void save()}>Save consent</Button>}
        </div>
      )}
    >
      {declining ? (
        <div className="cl-stack">
          <Alert type="info" showIcon title={`${typeLabel}: declined`} description="Information that requires this consent will not be shared." />
          <Form layout="vertical">
            <Form.Item required label="Date"><Typography.Text>{formatDate(today)}</Typography.Text></Form.Item>
            <Form.Item label="Comments" htmlFor="clc-decline-note"><Input.TextArea id="clc-decline-note" rows={3} maxLength={2000} value={declineNote} onChange={(e) => setDeclineNote(e.target.value)} /></Form.Item>
          </Form>
          {problems.length > 0 && <Alert type="error" showIcon title="Not saved" description={<ul className="clc-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
        </div>
      ) : (
        <div className="cl-stack">
          <Steps size="small" current={step} onChange={goTo} responsive={false} className="clc-steps" items={STEPS.map((title) => ({ title }))} />
          <Form layout="vertical" className="clc-wizard-form">
            {step === 0 && (
              <>
                <Form.Item label="Consent kind" required>
                  <Radio.Group className="clc-radio-cards" value={draft.kind} onChange={(e) => set({ kind: e.target.value, type: null })}>
                    <Radio value="ascmi" className="clc-radio-card"><strong>ASCMI data-sharing consent</strong><span className="clc-radio-sub">DHCS 0303 or DHCS 0309</span></Radio>
                    <Radio value="other" className="clc-radio-card"><strong>Other consent, release, or notice</strong></Radio>
                  </Radio.Group>
                </Form.Item>
                {ascmi && (
                  <>
                    {AB133_QUESTIONS.map((q) => (
                      <Form.Item key={q.key} label={q.label} required>
                        <Radio.Group aria-label={q.label} value={draft.criteria[q.key]} onChange={(e) => set({ criteria: { ...draft.criteria, [q.key]: e.target.value } })} options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} />
                      </Form.Item>
                    ))}
                    {formBusy && <Spin size="small" />}
                    {form && <Alert type="success" showIcon title={`Use form ${form.formNumber} (${form.type === 'ascmi_ab133' ? 'AB 133 form' : 'Non-AB 133 form'})`} description={`Edition ${form.edition} · ${form.permissions.length} ${form.permissions.length === 1 ? 'permission' : 'permissions'}`} />}
                  </>
                )}
                {draft.kind === 'other' && (
                  <>
                    <Form.Item label="Consent or notice" required htmlFor="clc-consent-type">
                      <Select id="clc-consent-type" className="ss-full" placeholder="Select" showSearch={{ optionFilterProp: 'label' }} value={draft.type ?? undefined} onChange={(v) => set({ type: v })} options={otherTypes.map((o) => ({ value: o.value, label: o.label }))} />
                    </Form.Item>
                    <Form.Item label="Title" htmlFor="clc-consent-title"><Input id="clc-consent-title" maxLength={200} value={draft.title} onChange={(e) => set({ title: e.target.value })} /></Form.Item>
                  </>
                )}
                {(episodes.data?.length ?? 0) > 1 && (
                  <Form.Item required label="Episode" htmlFor="clc-consent-episode">
                    <Select id="clc-consent-episode" className="ss-full" value={episodeId ?? undefined} onChange={(v) => set({ episode_id: v })} options={(episodes.data ?? []).map((e) => ({ value: e.id, label: String(e._name ?? e.number ?? 'Episode') }))} />
                  </Form.Item>
                )}
              </>
            )}
            {step === 1 && (
              <>
                <Typography.Title level={5}>Review the form with the signer</Typography.Title>
                <ul className="clc-notes">
                  {(ascmi && form ? form.notes : ['Review the form with the member in their language.', 'Signing is voluntary.', 'Record each answer as the member gave it.']).map((n) => <li key={n}>{n}</li>)}
                </ul>
                {panel.member.minor && <Alert className="ss-gap-bottom" type="warning" showIcon title={`Member is under ${panel.member.adult_age}`} description="Staff decide who signs and record who decided." />}
                {ascmi && form && <Typography.Paragraph type="secondary">Form {form.formNumber} · Edition {form.edition} · Revocation form {form.revocationForm.number}</Typography.Paragraph>}
                <Checkbox checked={draft.explained} onChange={(e) => set({ explained: e.target.checked })}>I reviewed this form with the signer and answered their questions.</Checkbox>
              </>
            )}
            {step === 2 && (
              <>
                {ascmi && form && (
                  <>
                    {form.permissions.map((p) => (
                      <fieldset key={p.key} className="clc-permission">
                        <legend className="clc-permission-name">{PERMISSION_LABEL[p.key] ?? p.key}</legend>
                        <blockquote className="clc-permission-text">{p.text}</blockquote>
                        <Radio.Group aria-label={PERMISSION_LABEL[p.key] ?? p.key} className="clc-answer-group" value={draft.choices[p.key]} onChange={(e) => set({ choices: { ...draft.choices, [p.key]: e.target.value } })} options={p.answers.map((a) => ({ value: a, label: a }))} />
                      </fieldset>
                    ))}
                    <Form.Item label="Text or phone contact" required>
                      <Radio.Group aria-label="Text or phone contact" className="clc-answer-group" value={draft.contact_choice} onChange={(e) => set({ contact_choice: e.target.value })} options={form.contactChoices.map((a) => ({ value: a, label: a }))} />
                    </Form.Item>
                    {draft.contact_choice && draft.contact_choice !== 'No' && (
                      <Form.Item label="Contact phone" required htmlFor="clc-consent-phone"><Input id="clc-consent-phone" type="tel" inputMode="tel" autoComplete="off" className="clc-short" value={draft.contact_phone} onChange={(e) => set({ contact_phone: e.target.value })} /></Form.Item>
                    )}
                  </>
                )}
                {release && (
                  <>
                    <Form.Item label="Information covered" required>
                      <Checkbox.Group className="clc-category-grid" value={draft.categories} onChange={(v) => set({ categories: v as string[] })} options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
                    </Form.Item>
                    <div className="clc-form-grid">
                      <Form.Item label="Recipient" required htmlFor="clc-release-recipient"><Input id="clc-release-recipient" maxLength={250} value={draft.recipient_name} onChange={(e) => set({ recipient_name: e.target.value })} /></Form.Item>
                      <Form.Item label="Organization" htmlFor="clc-release-org"><LookupInput id="clc-release-org" object="organization" value={draft.recipient_organization_id ?? undefined} onChange={(v) => set({ recipient_organization_id: v })} /></Form.Item>
                    </div>
                    <Form.Item label="Purpose" htmlFor="clc-release-purpose"><Input id="clc-release-purpose" maxLength={250} value={draft.purpose} onChange={(e) => set({ purpose: e.target.value })} /></Form.Item>
                  </>
                )}
                {!ascmi && (
                  <div className="clc-form-grid">
                    <Form.Item label={'Expiration date'} required={draft.type === 'release_of_information' && !draft.expiry_event?.trim()} htmlFor="clc-consent-expires"><DateInput id="clc-consent-expires" value={draft.expires_on ?? undefined} onChange={(v) => set({ expires_on: v })} /></Form.Item>
                    <Form.Item label="Expiration event" htmlFor="clc-consent-event"><Input id="clc-consent-event" maxLength={200} value={draft.expiry_event} onChange={(e) => set({ expiry_event: e.target.value })} /></Form.Item>
                  </div>
                )}
                {ascmi && <Alert type="info" showIcon title="Expires one year after signing, or at age 18 or a guardianship change." />}
              </>
            )}
            {step === 3 && (
              <>
                {panel.member.minor && <Alert className="ss-gap-bottom" type="warning" showIcon title={`Member is under ${panel.member.adult_age}`} description={panel.member.under_own_age
                  ? `For a child under ${panel.member.own_age}, the parent or guardian signs. The child signs too only when in substance use treatment that is to be shared.`
                  : `From age ${panel.member.own_age}, only the member can permit sharing substance use information.`} />}
                {ascmi && panel.member.under_own_age && (
                  <Form.Item label="Does this child get substance use treatment?" required>
                    <Radio.Group aria-label="Does this child get substance use treatment?" value={draft.child_treatment} onChange={(e) => set({ child_treatment: e.target.value })} options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} />
                  </Form.Item>
                )}
                <Form.Item label={'Signed by'} required>
                  <Checkbox.Group value={draft.signers} onChange={(v) => set({ signers: v as string[], signer_contact_id: null, ...(draft.signer_contact_id ? { signer_name: '', signer_relationship: null } : {}) })} options={(picklist('consent_signer')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
                </Form.Item>
                {forAdult ? (people.some((s) => !s.blocked)
                  ? <Form.Item label="Signed for the member by" required htmlFor="clc-signer-contact"><Select id="clc-signer-contact" value={draft.signer_contact_id ?? undefined} onChange={(v) => { const s = people.find((x) => x.contact_id === v); set({ signer_contact_id: v, signer_name: s?.name ?? '', signer_relationship: s?.relationship ?? null }); }} options={people.map((s) => ({ value: s.contact_id!, disabled: Boolean(s.blocked), label: `${s.name}${s.blocked ? `: ${s.blocked}` : ''}` }))} /></Form.Item>
                  : <Alert className="ss-gap-bottom" type="warning" showIcon title="Nobody on file may sign for this member" description={people.length ? people.map((s) => `${s.name}: ${s.blocked}`).join(' ') : 'Add the person under Family and helpers, with the document that gives them authority, and have it checked.'} />)
                : <div className="clc-form-grid">
                  <Form.Item label={'Signer name'} required htmlFor="clc-signer-name"><Input id="clc-signer-name" autoComplete="off" maxLength={200} value={draft.signer_name} onChange={(e) => set({ signer_name: e.target.value })} /></Form.Item>
                  {draft.signers.includes('representative') && (
                    <Form.Item label="Relationship to member" required htmlFor="clc-signer-rel"><PicklistInput id="clc-signer-rel" picklist="relationship" value={draft.signer_relationship ?? undefined} onChange={(v) => set({ signer_relationship: v as string | null })} /></Form.Item>
                  )}
                </div>}
                <div className="clc-form-grid">
                  <Form.Item label="Signer determined by" required={ascmi} htmlFor="clc-determined-by"><UserInput id="clc-determined-by" value={draft.determined_by ?? undefined} onChange={(v) => set({ determined_by: v as string | null })} /></Form.Item>
                  <Form.Item label="Date signed" required htmlFor="clc-signed-on"><DateInput id="clc-signed-on" value={draft.signed_on ?? undefined} onChange={(v) => set({ signed_on: v })} /></Form.Item>
                </div>
                <Form.Item label="Signature method" required extra={!verbalAllowed ? (ascmi && draft.choices.SUD_PART2 === 'Yes' ? '42 CFR Part 2 consent must be written.' : panel.verbal?.why ?? undefined) : undefined}>
                  <Radio.Group aria-label="Signature method" className="clc-answer-group" value={draft.method} onChange={(e) => set({ method: e.target.value })} options={(picklist('consent_method')?.options ?? []).map((o) => ({ value: o.value, label: o.label, disabled: o.value === 'verbal' && !verbalAllowed }))} />
                </Form.Item>
                {draft.method === 'electronic' && (
                  <Form.Item label="Completed signature request" required htmlFor="clc-sig-request"
                    extra={ascmi ? undefined : <Link to={`/documents/signing?member=${panel.member.id}`}>Request signature</Link>}>
                    <Select id="clc-sig-request" allowClear placeholder={signed.data?.records.length ? 'Select' : 'No completed signature requests'} value={draft.signature_request_id ?? undefined} onChange={(v) => set({ signature_request_id: v ?? null })}
                      options={(signed.data?.records ?? []).map((r) => ({ value: String(r.id), label: `${String(r.number ?? '')} ${String(r.title ?? '')}${r.completed_at ? ` · signed ${formatDate(String(r.completed_at))}` : ''}`.trim() }))} />
                  </Form.Item>
                )}
                {draft.method === 'written' && (
                  <Form.Item label="Scanned signed form" required>
                    <Upload accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff" maxCount={1} showUploadList={false} customRequest={({ file, onSuccess, onError }) => {
                      const f = file as File;
                      const sent = uploadDocument('/api/documents/upload', f, { object: 'member', record_id: panel.member.id, on_duplicate: 'keep_both' }, () => undefined);
                      sent.done.then((r) => {
                        const doc = (r.results ?? []).find((x) => x.document)?.document as { id: string; name: string } | undefined;
                        if (!doc) throw new Error((r.results ?? [])[0]?.message ?? 'Scan not saved.');
                        set({ document_id: doc.id, document_ref: doc.name }); onSuccess?.(doc);
                      }).catch((e: unknown) => { setProblems([errorText(e)]); onError?.(e as Error); });
                    }}>
                      <Button icon={<UploadOutlined />}>{draft.document_id ? `Uploaded: ${draft.document_ref}` : 'Upload scan'}</Button>
                    </Upload>
                  </Form.Item>
                )}
                <div className="clc-form-grid">
                  <Form.Item label="Date received" htmlFor="clc-received-on"><DateInput id="clc-received-on" value={draft.received_on ?? undefined} onChange={(v) => set({ received_on: v })} /></Form.Item>
                  <Form.Item label="Witness" htmlFor="clc-witness"><Input id="clc-witness" autoComplete="off" maxLength={200} value={draft.witness} onChange={(e) => set({ witness: e.target.value })} /></Form.Item>
                  {draft.method === 'verbal' && <Form.Item label="Recording reference" htmlFor="clc-recording"><Input id="clc-recording" maxLength={250} value={draft.recording_ref} onChange={(e) => set({ recording_ref: e.target.value })} /></Form.Item>}
                  {draft.method === 'verbal' && draft.recording_ref.trim() && <Form.Item><Checkbox checked={draft.recording_agreed} onChange={(e) => set({ recording_agreed: e.target.checked })}>Everyone on the call agreed to the recording</Checkbox></Form.Item>}
                </div>
                <Form.Item label="Notes" htmlFor="clc-consent-notes"><Input.TextArea id="clc-consent-notes" rows={2} maxLength={2000} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} /></Form.Item>
              </>
            )}
            {step === 4 && (
              <>
                <Typography.Title level={5}>Review against the signed form</Typography.Title>
                <Facts columns={2} items={review} />
                <Alert className="ss-gap-top" type="warning" showIcon title="A saved consent cannot be edited. Record a new consent or a revocation." />
              </>
            )}
          </Form>
          {problems.length > 0 && <Alert type="error" showIcon title={step === 4 ? 'Not saved' : 'Resolve before continuing'} description={<ul className="clc-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
        </div>
      )}
    </Drawer>
  );
}
