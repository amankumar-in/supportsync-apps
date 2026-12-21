// New referral out in guided steps. When information about the member goes with it, the sharing check runs
// while the form is filled in, and the server runs it again and logs the disclosure when the referral is saved.
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Select, Space, Steps, Switch, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useClinicalSettings, useMemberEpisodes, useRefreshClinical, useToday } from '../api';
import { checkSharing, type ShareCheck } from '../consents/data';
import { ShareDecisions } from '../consents/ShareCheck';
import { Facts, usePickLabel } from '../shared';

interface Draft {
  member_id: string | null; episode_id: string | null; service: string | null; service_detail: string; priority: string; reason: string;
  organization_id: string | null; organization_name: string; contact_name: string; contact_phone: string;
  what_was_sent: string; shared: string[]; consent_basis: string | null; route: string | null; sent_on: string | null;
  follow_up_date: string | null; follow_up_owner_id: string | null; plan_tracked: boolean; authorization_decision_on: string | null; plan_denied: boolean;
}
const STEPS = ['Member and service', 'Where', 'What is sent', 'Follow-up', 'Review'];

/** `from` carries where the need was found: a care plan goal or a note. The referral keeps the link. */
export function NewReferralDrawer({ open, onClose, member, from, onCreated }: { open: boolean; onClose: () => void; member?: { id: string; name: string } | null; from?: { goalId?: string | null; noteId?: string | null; episodeId?: string | null; reason?: string | null } | null; onCreated?: (referral: RecordRow) => void }) {
  const { meta, picklist, personName } = useMeta();
  const { message } = App.useApp();
  const label = usePickLabel();
  const today = useToday();
  const refresh = useRefreshClinical();
  const settings = useClinicalSettings();
  const blank = (): Draft => ({
    member_id: member?.id ?? null, episode_id: from?.episodeId ?? null, service: null, service_detail: '', priority: 'normal', reason: from?.reason ?? '', organization_id: null, organization_name: '', contact_name: '', contact_phone: '',
    what_was_sent: '', shared: [], consent_basis: null, route: null, sent_on: today, follow_up_date: null, follow_up_owner_id: meta.user.id, plan_tracked: false, authorization_decision_on: null, plan_denied: false,
  });
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(blank);
  const [memberName, setMemberName] = useState(member?.name ?? '');
  const [check, setCheck] = useState<ShareCheck | null>(null);
  const [asking, setAsking] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const episodes = useMemberEpisodes(draft.member_id ?? undefined);
  const set = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch })); setProblems([]); };
  // Starts clean each time it opens.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setStep(0); setDraft(blank()); setMemberName(member?.name ?? ''); setCheck(null); setProblems([]); } }, [open, member?.id]);

  const episodeId = draft.episode_id ?? (episodes.data?.[0]?.id as string | undefined) ?? null;
  const key = `${draft.member_id}|${draft.shared.join(',')}|${draft.organization_id}|${draft.organization_name.trim()}`;
  useEffect(() => {
    if (!open || !draft.member_id || !draft.shared.length) { setCheck(null); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      checkSharing({ memberId: draft.member_id!, categories: draft.shared, recipientName: draft.organization_name.trim() || null, recipientOrganizationId: draft.organization_id, purpose: 'care_coordination' })
        .then((r) => { if (live) setCheck(r); }).catch(() => { if (live) setCheck(null); });
    }, 300);
    return () => { live = false; window.clearTimeout(timer); };
    // key stands for the question asked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);

  const followDays = settings.data?.settings.referralFollowUpDays;
  const blockedKinds = check ? check.decisions.filter((d) => !d.allowed) : [];
  // A task to offer the member the sharing form. The blocked kinds are unticked so the referral can go on meanwhile.
  const askMember = async () => {
    if (!draft.member_id) return;
    setAsking(true);
    try {
      await cPost('/referrals-out/consent-task', { memberId: draft.member_id, episodeId: draft.episode_id, categories: blockedKinds.map((d) => d.category), recipientName: draft.organization_name.trim() || null });
      set({ shared: draft.shared.filter((k) => !blockedKinds.some((d) => d.category === k)) });
      message.success('A task was made to ask the member. Offer the sharing form from the member’s plan forms.');
    } catch (e) { message.error(errorText(e)); }
    finally { setAsking(false); }
  };
  const validate = (at: number): string[] => {
    const out: string[] = [];
    if (at === 0) {
      if (!draft.member_id) out.push('Choose the member.');
      if (!draft.service) out.push('Choose the service.');
    }
    if (at === 1 && !draft.organization_id && !draft.organization_name.trim()) out.push('Name the organization the member is referred to.');
    if (at === 2) {
      if (blockedKinds.length) out.push('Some of the information you ticked cannot be shared. Untick it, or get the member’s consent first.');
      if (!draft.sent_on) out.push('Enter the date the referral was sent.');
      else if (draft.sent_on > today) out.push('The sent date cannot be in the future.');
      if (!draft.shared.length && !draft.consent_basis) out.push('Choose the basis for sharing (or tick the kinds of information sent and it is worked out for you).');
    }
    if (at === 3) {
      if (draft.follow_up_date && draft.sent_on && draft.follow_up_date < draft.sent_on) out.push('The follow-up date is before the referral was sent.');
      if (draft.plan_denied && !draft.authorization_decision_on) out.push('Enter the date of the plan’s decision.');
    }
    return out;
  };
  const goTo = (target: number) => {
    if (target <= step) { setProblems([]); setStep(target); return; }
    for (let i = step; i < target; i++) { const found = validate(i); if (found.length) { setProblems(found); setStep(i); return; } }
    setProblems([]); setStep(target);
  };
  const save = async () => {
    const found = [0, 1, 2, 3].flatMap(validate);
    if (found.length) { setProblems(found); return; }
    setSaving(true);
    try {
      const result = await cPost<{ referral: RecordRow }>('/referrals-out', {
        member_id: draft.member_id, episode_id: episodeId, service: draft.service, service_detail: draft.service_detail.trim() || null, priority: draft.priority, reason: draft.reason.trim() || null,
        organization_id: draft.organization_id, ...(draft.organization_name.trim() ? { organization_name: draft.organization_name.trim() } : {}), contact_name: draft.contact_name.trim() || null, contact_phone: draft.contact_phone.trim() || null,
        what_was_sent: draft.what_was_sent.trim() || null, route: draft.route, sent_on: draft.sent_on, ...(draft.consent_basis ? { consent_basis: draft.consent_basis } : {}),
        ...(draft.follow_up_date ? { follow_up_date: draft.follow_up_date } : {}), follow_up_owner_id: draft.follow_up_owner_id, plan_tracked: draft.plan_tracked,
        authorization_decision_on: draft.plan_tracked ? draft.authorization_decision_on : null, plan_denied: draft.plan_tracked ? draft.plan_denied : false,
        ...(draft.shared.length ? { shared_categories: draft.shared } : {}), ...(from?.goalId ? { goal_id: from.goalId } : {}), ...(from?.noteId ? { note_id: from.noteId } : {}),
      });
      message.success(`Referral ${result.referral.number ?? ''} created${draft.shared.length ? ' and the disclosure was logged' : ''}`);
      refresh(); onClose(); onCreated?.(result.referral);
    } catch (e) { setProblems([errorText(e)]); }
    finally { setSaving(false); }
  };

  return (
    <Drawer title="New referral out" open={open} onClose={onClose} size="large" rootClassName="clc-drawer" destroyOnHidden
      footer={<div className="clc-drawer-foot">
        <Button onClick={() => (step === 0 ? onClose() : goTo(step - 1))}>{step === 0 ? 'Cancel' : 'Back'}</Button><span className="cl-grow" />
        {step < 4 ? <Button type="primary" onClick={() => goTo(step + 1)}>Next</Button> : <Button type="primary" loading={saving} onClick={() => void save()}>Create referral</Button>}
      </div>}>
      <div className="cl-stack">
        <Steps size="small" current={step} onChange={goTo} responsive={false} className="clc-steps" items={STEPS.map((title) => ({ title }))} />
        <Form layout="vertical" className="clc-wizard-form">
          {step === 0 && (
            <>
              {member ? <Form.Item label="Member"><Typography.Text strong>{member.name}</Typography.Text></Form.Item> : (
                <Form.Item label="Member" required htmlFor="clc-ref-member"><LookupInput id="clc-ref-member" object="member" value={draft.member_id ?? undefined} onChange={(v) => set({ member_id: v, episode_id: null })} /></Form.Item>
              )}
              {(episodes.data?.length ?? 0) > 1 && (
                <Form.Item label="Episode" htmlFor="clc-ref-episode"><Select id="clc-ref-episode" className="ss-full" value={episodeId ?? undefined} onChange={(v) => set({ episode_id: v })} options={(episodes.data ?? []).map((e) => ({ value: e.id, label: String(e._name ?? e.number ?? 'Episode') }))} /></Form.Item>
              )}
              <div className="clc-form-grid">
                <Form.Item label="Service" required htmlFor="clc-ref-service"><PicklistInput id="clc-ref-service" picklist="referral_out_service" value={draft.service ?? undefined} onChange={(v) => set({ service: v as string | null })} /></Form.Item>
                <Form.Item label="Priority" htmlFor="clc-ref-priority"><PicklistInput id="clc-ref-priority" picklist="priority" value={draft.priority} onChange={(v) => set({ priority: (v as string) ?? 'normal' })} /></Form.Item>
              </div>
              <Form.Item label="Service details (optional)" htmlFor="clc-ref-detail"><Input id="clc-ref-detail" maxLength={250} value={draft.service_detail} onChange={(e) => set({ service_detail: e.target.value })} /></Form.Item>
              <Form.Item label="Why the member needs it" htmlFor="clc-ref-reason"><Input.TextArea id="clc-ref-reason" rows={3} maxLength={4000} value={draft.reason} onChange={(e) => set({ reason: e.target.value })} /></Form.Item>
            </>
          )}
          {step === 1 && (
            <>
              <Form.Item label="Organization on file" htmlFor="clc-ref-org" extra="Search the agency’s organizations, or type a name below if it is not listed.">
                <LookupInput id="clc-ref-org" object="organization" value={draft.organization_id ?? undefined} onChange={(v) => set({ organization_id: v })} />
              </Form.Item>
              <Form.Item label={draft.organization_id ? 'Name to show (optional)' : 'Organization name'} required={!draft.organization_id} htmlFor="clc-ref-org-name"><Input id="clc-ref-org-name" maxLength={250} value={draft.organization_name} onChange={(e) => set({ organization_name: e.target.value })} /></Form.Item>
              <div className="clc-form-grid">
                <Form.Item label="Contact there (optional)" htmlFor="clc-ref-contact"><Input id="clc-ref-contact" autoComplete="off" maxLength={200} value={draft.contact_name} onChange={(e) => set({ contact_name: e.target.value })} /></Form.Item>
                <Form.Item label="Contact phone (optional)" htmlFor="clc-ref-phone"><Input id="clc-ref-phone" type="tel" inputMode="tel" autoComplete="off" value={draft.contact_phone} onChange={(e) => set({ contact_phone: e.target.value })} /></Form.Item>
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <Form.Item label="What is sent with the referral" htmlFor="clc-ref-sent" extra="Name the documents or facts, for example “referral form and housing history”."><Input.TextArea id="clc-ref-sent" rows={3} maxLength={4000} value={draft.what_was_sent} onChange={(e) => set({ what_was_sent: e.target.value })} /></Form.Item>
              <Form.Item label="Kinds of information about the member that are sent" extra="Tick only what really goes to the organization. Leave all empty when nothing about the member’s health or circumstances is sent.">
                <Checkbox.Group className="clc-category-grid" value={draft.shared} onChange={(v) => set({ shared: v as string[] })} options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
              </Form.Item>
              {check && <div className="ss-gap-bottom"><Typography.Text strong>Consent check</Typography.Text><ShareDecisions check={check} /></div>}
              {blockedKinds.length > 0 && (
                <Alert className="ss-gap-bottom" type="warning" showIcon title="Part of this needs the member’s permission"
                  description="The referral can still go with what may be shared. Missing permission limits sharing only; it never stops the referral or the member’s care."
                  action={<Space orientation="vertical">
                    <Button size="small" onClick={() => set({ shared: draft.shared.filter((k) => !blockedKinds.some((d) => d.category === k)) })}>Send without it</Button>
                    <Button size="small" loading={asking} onClick={() => void askMember()}>Ask the member for permission</Button>
                  </Space>} />
              )}
              {check?.allowed && <Alert className="ss-gap-bottom" type="success" showIcon title="This can be sent" description="When you create the referral the disclosure is added to the member’s disclosure log." />}
              <div className="clc-form-grid">
                <Form.Item label="Basis for sharing" required={!draft.shared.length} htmlFor="clc-ref-basis" extra={draft.shared.length ? 'Leave empty to use the basis found by the consent check.' : undefined}>
                  <Select id="clc-ref-basis" className="ss-full" allowClear placeholder="Choose" value={draft.consent_basis ?? undefined} onChange={(v) => set({ consent_basis: v ?? null })} options={(picklist('sharing_basis')?.options ?? []).filter((o) => o.value !== 'none' || !draft.shared.length).map((o) => ({ value: o.value, label: o.value === 'none' ? 'Nothing about the member is shared' : o.label }))} />
                </Form.Item>
                <Form.Item label="How it is sent" htmlFor="clc-ref-route"><PicklistInput id="clc-ref-route" picklist="share_route" value={draft.route ?? undefined} onChange={(v) => set({ route: v as string | null })} /></Form.Item>
                <Form.Item label="Sent on" required htmlFor="clc-ref-sent-on"><DateInput id="clc-ref-sent-on" value={draft.sent_on ?? undefined} onChange={(v) => set({ sent_on: v })} /></Form.Item>
              </div>
            </>
          )}
          {step === 3 && (
            <>
              <div className="clc-form-grid">
                <Form.Item label="Next follow-up" htmlFor="clc-ref-follow" extra={followDays ? `Leave empty for ${followDays} days after it is sent (the agency’s setting).` : undefined}><DateInput id="clc-ref-follow" value={draft.follow_up_date ?? undefined} onChange={(v) => set({ follow_up_date: v })} /></Form.Item>
                <Form.Item label="Who follows up" htmlFor="clc-ref-owner"><UserInput id="clc-ref-owner" value={draft.follow_up_owner_id ?? undefined} onChange={(v) => set({ follow_up_owner_id: v as string | null })} /></Form.Item>
              </div>
              <Typography.Paragraph type="secondary">A follow-up task is created for that person, and a reminder when the date passes with nothing back.</Typography.Paragraph>
              <Form.Item label="Does the health plan have to authorize this service?" htmlFor="clc-ref-tracked" extra="When yes, the state’s referral statuses apply and start after the plan’s decision.">
                <Switch id="clc-ref-tracked" checked={draft.plan_tracked} onChange={(v) => set({ plan_tracked: v })} checkedChildren="Yes" unCheckedChildren="No" />
              </Form.Item>
              {draft.plan_tracked && (
                <div className="clc-form-grid">
                  <Form.Item label="Plan’s decision date (if known)" htmlFor="clc-ref-decision"><DateInput id="clc-ref-decision" value={draft.authorization_decision_on ?? undefined} onChange={(v) => set({ authorization_decision_on: v })} /></Form.Item>
                  <Form.Item label="The plan denied authorization"><Checkbox checked={draft.plan_denied} onChange={(e) => set({ plan_denied: e.target.checked })}>Denied</Checkbox></Form.Item>
                </div>
              )}
            </>
          )}
          {step === 4 && (
            <>
              <Facts columns={2} items={[
                { label: 'Member', value: member?.name ?? (memberName || 'Chosen member') },
                { label: 'Service', value: [label('referral_out_service', draft.service), draft.service_detail].filter(Boolean).join(': ') },
                { label: 'Referred to', value: draft.organization_name || 'Organization on file' },
                { label: 'Contact', value: [draft.contact_name, draft.contact_phone].filter(Boolean).join(', ') },
                { label: 'Sent', value: `${formatDate(draft.sent_on)}${draft.route ? `, ${label('share_route', draft.route)}` : ''}` },
                { label: 'Information shared', value: draft.shared.length ? draft.shared.map((c) => label('disclosure_category', c)).join(', ') : 'Nothing about the member' },
                { label: 'Basis for sharing', value: draft.consent_basis ? label('sharing_basis', draft.consent_basis) : 'From the consent check' },
                { label: 'Next follow-up', value: draft.follow_up_date ? formatDate(draft.follow_up_date) : followDays ? `${followDays} days after it is sent` : 'Set by the agency’s setting' },
                { label: 'Who follows up', value: draft.follow_up_owner_id ? personName(draft.follow_up_owner_id) : null },
                { label: 'Plan must authorize', value: draft.plan_tracked ? 'Yes' : 'No' },
              ]} />
              {draft.shared.length > 0 && <Alert className="ss-gap-top" type="info" showIcon title="The sharing check runs again when you create the referral" description="If something may not be shared, the referral is not saved and you are told why." />}
            </>
          )}
        </Form>
        {problems.length > 0 && <Alert type="error" showIcon title={step === 4 ? 'The referral was not created' : 'Before you go on'} description={<ul className="clc-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
      </div>
    </Drawer>
  );
}
