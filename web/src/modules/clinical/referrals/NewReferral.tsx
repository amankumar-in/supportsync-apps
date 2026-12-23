// New referral out in guided steps. When information about the member goes with it, the sharing check runs
// while the form is filled in, and the server runs it again and logs the disclosure when the referral is saved.
import { WriteWithAi } from '../../ai/WriteWithAi';
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Select, Space, Steps, Switch, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useClinicalSettings, useMemberEpisodes, useRefreshClinical, useToday } from '../api';
import { checkSharing, type ShareCheck } from '../consents/data';
import { Part2Notice } from '../consents/Part2Notice';
import { ShareDecisions } from '../consents/ShareCheck';
import { Facts, usePickLabel } from '../shared';

interface Draft {
  member_id: string | null; episode_id: string | null; service: string | null; service_detail: string; priority: string; reason: string;
  organization_id: string | null; organization_name: string; contact_name: string; contact_phone: string;
  what_was_sent: string; shared: string[]; consent_basis: string | null; route: string | null; sent_on: string | null;
  follow_up_date: string | null; follow_up_owner_id: string | null; plan_tracked: boolean; authorization_decision_on: string | null; plan_denied: boolean;
}
const STEPS = ['Member and service', 'Organization', 'Disclosure', 'Follow-up', 'Review'];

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
  const part2 = Boolean(check?.decisions.some((d) => d.category === 'sud_part2' && d.allowed && d.consent_id)); const [noticeSent, setNoticeSent] = useState(false);
  const blockedKinds = check ? check.decisions.filter((d) => !d.allowed) : [];
  // A task to offer the member the sharing form. The blocked kinds are unticked so the referral can go on meanwhile.
  const askMember = async () => {
    if (!draft.member_id) return;
    setAsking(true);
    try {
      await cPost('/referrals-out/consent-task', { memberId: draft.member_id, episodeId: draft.episode_id, categories: blockedKinds.map((d) => d.category), recipientName: draft.organization_name.trim() || null });
      set({ shared: draft.shared.filter((k) => !blockedKinds.some((d) => d.category === k)) });
      message.success('Task created to request member consent');
    } catch (e) { message.error(errorText(e)); }
    finally { setAsking(false); }
  };
  const validate = (at: number): string[] => {
    const out: string[] = [];
    if (at === 0) {
      if (!draft.member_id) out.push('Member is required.');
      if (!draft.service) out.push('Service is required.');
      if (!draft.reason.trim()) out.push('Reason for referral is required.');
    }
    if (at === 1 && !draft.organization_id && !draft.organization_name.trim()) out.push('Organization is required.');
    if (at === 2) {
      if (blockedKinds.length) out.push('Some selected information cannot be shared. Clear it or obtain consent.');
      if (part2 && !noticeSent) out.push('Confirm that the notice page goes with the substance use treatment records.');
      if (!draft.sent_on) out.push('Date sent is required.');
      else if (draft.sent_on > today) out.push('Date sent cannot be in the future.');
      if (!draft.shared.length && !draft.consent_basis) out.push('Sharing basis is required.');
    }
    if (at === 3) {
      if (draft.follow_up_date && draft.sent_on && draft.follow_up_date < draft.sent_on) out.push('Follow-up date is before the date sent.');
      if (draft.plan_denied && !draft.authorization_decision_on) out.push('Plan decision date is required.');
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
        ...(draft.shared.length ? { shared_categories: draft.shared, part2_notice: part2 && noticeSent } : {}), ...(from?.goalId ? { goal_id: from.goalId } : {}), ...(from?.noteId ? { note_id: from.noteId } : {}),
      });
      message.success(`Referral ${result.referral.number ?? ''} created${draft.shared.length ? ' · disclosure logged' : ''}`);
      refresh(); onClose(); onCreated?.(result.referral);
    } catch (e) { setProblems([errorText(e)]); }
    finally { setSaving(false); }
  };

  return (
    <Drawer title="New referral" open={open} onClose={onClose} size="large" rootClassName="clc-drawer" destroyOnHidden
      footer={<div className="clc-drawer-foot">
        <Button onClick={() => (step === 0 ? onClose() : goTo(step - 1))}>{step === 0 ? 'Cancel' : 'Back'}</Button><span className="cl-grow" />
        {step < 4 ? <Button type="primary" onClick={() => goTo(step + 1)}>Next</Button> : <Button type="primary" loading={saving} onClick={() => void save()}>Create referral</Button>}
      </div>}>
      <div className="cl-stack">
        <Steps size="small" current={step} onChange={goTo} responsive={false} className="clc-steps" items={STEPS.map((title) => ({ title }))} />
        <Form layout="vertical" className="clc-wizard-form">
          {step === 0 && (
            <>
              {member ? <Form.Item required label="Member"><Typography.Text strong>{member.name}</Typography.Text></Form.Item> : (
                <Form.Item label="Member" required htmlFor="clc-ref-member"><LookupInput id="clc-ref-member" object="member" value={draft.member_id ?? undefined} onPick={(name) => setMemberName(name ?? '')} onChange={(v) => set({ member_id: v, episode_id: null })} /></Form.Item>
              )}
              {(episodes.data?.length ?? 0) > 1 && (
                <Form.Item required label="Episode" htmlFor="clc-ref-episode"><Select id="clc-ref-episode" className="ss-full" value={episodeId ?? undefined} onChange={(v) => set({ episode_id: v })} options={(episodes.data ?? []).map((e) => ({ value: e.id, label: String(e._name ?? e.number ?? 'Episode') }))} /></Form.Item>
              )}
              <div className="clc-form-grid">
                <Form.Item label="Service" required htmlFor="clc-ref-service"><PicklistInput id="clc-ref-service" picklist="referral_out_service" value={draft.service ?? undefined} onChange={(v) => set({ service: v as string | null })} /></Form.Item>
                <Form.Item required label="Priority" htmlFor="clc-ref-priority"><PicklistInput id="clc-ref-priority" picklist="priority" value={draft.priority} onChange={(v) => set({ priority: (v as string) ?? 'normal' })} /></Form.Item>
              </div>
              <Form.Item label="Service details" htmlFor="clc-ref-detail"><Input id="clc-ref-detail" maxLength={250} value={draft.service_detail} onChange={(e) => set({ service_detail: e.target.value })} /></Form.Item>
              <WriteWithAi place="referral" memberId={draft.member_id} field="reason" name="Reason for referral" value={draft.reason} onChange={(v) => set({ reason: v })} canStartEmpty={Boolean(draft.service)} label={<label htmlFor="clc-ref-reason" className="ant-form-item-required">Reason for referral</label>} className="ss-gap-bottom" around={() => ({ Service: label('referral_out_service', draft.service), 'Service details': draft.service_detail })}><Input.TextArea id="clc-ref-reason" rows={3} maxLength={4000} value={draft.reason} onChange={(e) => set({ reason: e.target.value })} /></WriteWithAi>
            </>
          )}
          {step === 1 && (
            <>
              <Form.Item label="Organization" htmlFor="clc-ref-org">
                <LookupInput id="clc-ref-org" object="organization" value={draft.organization_id ?? undefined} onChange={(v) => set({ organization_id: v })} />
              </Form.Item>
              <Form.Item label={draft.organization_id ? 'Display name' : 'Organization name'} required={!draft.organization_id} htmlFor="clc-ref-org-name"><Input id="clc-ref-org-name" maxLength={250} value={draft.organization_name} onChange={(e) => set({ organization_name: e.target.value })} /></Form.Item>
              <div className="clc-form-grid">
                <Form.Item label="Contact name" htmlFor="clc-ref-contact"><Input id="clc-ref-contact" autoComplete="off" maxLength={200} value={draft.contact_name} onChange={(e) => set({ contact_name: e.target.value })} /></Form.Item>
                <Form.Item label="Contact phone" htmlFor="clc-ref-phone"><Input id="clc-ref-phone" type="tel" inputMode="tel" autoComplete="off" value={draft.contact_phone} onChange={(e) => set({ contact_phone: e.target.value })} /></Form.Item>
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <Form.Item label="Documents sent" htmlFor="clc-ref-sent"><Input.TextArea id="clc-ref-sent" rows={3} maxLength={4000} value={draft.what_was_sent} onChange={(e) => set({ what_was_sent: e.target.value })} /></Form.Item>
              <Form.Item label="Information disclosed">
                <Checkbox.Group className="clc-category-grid" value={draft.shared} onChange={(v) => set({ shared: v as string[] })} options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
              </Form.Item>
              {check && <div className="ss-gap-bottom"><Typography.Text strong>Consent check</Typography.Text><ShareDecisions check={check} /></div>}
              {part2 && draft.member_id && <div className="ss-gap-bottom"><Part2Notice memberId={draft.member_id} recipientName={draft.organization_name} organizationId={draft.organization_id} purpose="care_coordination" value={noticeSent} onChange={setNoticeSent} /></div>}
              {blockedKinds.length > 0 && (
                <Alert className="ss-gap-bottom" type="warning" showIcon title="Member consent required for some information"
                  description="The referral can proceed without the blocked information."
                  action={<Space orientation="vertical">
                    <Button size="small" onClick={() => set({ shared: draft.shared.filter((k) => !blockedKinds.some((d) => d.category === k)) })}>Remove blocked items</Button>
                    <Button size="small" loading={asking} onClick={() => void askMember()}>Request consent</Button>
                  </Space>} />
              )}
              {check?.allowed && <Alert className="ss-gap-bottom" type="success" showIcon title="Disclosure allowed" />}
              <div className="clc-form-grid">
                <Form.Item label="Sharing basis" required={!draft.shared.length} htmlFor="clc-ref-basis">
                  <Select id="clc-ref-basis" className="ss-full" allowClear placeholder="Select" value={draft.consent_basis ?? undefined} onChange={(v) => set({ consent_basis: v ?? null })} options={(picklist('sharing_basis')?.options ?? []).filter((o) => o.value !== 'none' || !draft.shared.length).map((o) => ({ value: o.value, label: o.value === 'none' ? 'No member information shared' : o.label }))} />
                </Form.Item>
                <Form.Item label="Submission method" htmlFor="clc-ref-route"><PicklistInput id="clc-ref-route" picklist="share_route" value={draft.route ?? undefined} onChange={(v) => set({ route: v as string | null })} /></Form.Item>
                <Form.Item label="Date sent" required htmlFor="clc-ref-sent-on"><DateInput id="clc-ref-sent-on" value={draft.sent_on ?? undefined} onChange={(v) => set({ sent_on: v })} /></Form.Item>
              </div>
            </>
          )}
          {step === 3 && (
            <>
              <div className="clc-form-grid">
                <Form.Item label="Follow-up date" htmlFor="clc-ref-follow" extra={followDays ? `Default: ${followDays} ${followDays === 1 ? 'day' : 'days'} after the date sent` : undefined}><DateInput id="clc-ref-follow" value={draft.follow_up_date ?? undefined} onChange={(v) => set({ follow_up_date: v })} /></Form.Item>
                <Form.Item label="Follow-up owner" htmlFor="clc-ref-owner"><UserInput id="clc-ref-owner" value={draft.follow_up_owner_id ?? undefined} onChange={(v) => set({ follow_up_owner_id: v as string | null })} /></Form.Item>
              </div>
              <Form.Item required label="Plan authorization required" htmlFor="clc-ref-tracked">
                <Switch id="clc-ref-tracked" checked={draft.plan_tracked} onChange={(v) => set({ plan_tracked: v })} checkedChildren="Yes" unCheckedChildren="No" />
              </Form.Item>
              {draft.plan_tracked && (
                <div className="clc-form-grid">
                  <Form.Item required={draft.plan_denied} label="Plan decision date" htmlFor="clc-ref-decision"><DateInput id="clc-ref-decision" value={draft.authorization_decision_on ?? undefined} onChange={(v) => set({ authorization_decision_on: v })} /></Form.Item>
                  <Form.Item label="Plan decision"><Checkbox checked={draft.plan_denied} onChange={(e) => set({ plan_denied: e.target.checked })}>Denied</Checkbox></Form.Item>
                </div>
              )}
            </>
          )}
          {step === 4 && (
            <>
              <Facts columns={2} items={[
                { label: 'Member', value: member?.name ?? (memberName || 'Member') },
                { label: 'Service', value: [label('referral_out_service', draft.service), draft.service_detail].filter(Boolean).join(': ') },
                { label: 'Organization', value: draft.organization_name || 'Organization on file' },
                { label: 'Contact', value: [draft.contact_name, draft.contact_phone].filter(Boolean).join(' · ') },
                { label: 'Date sent', value: `${formatDate(draft.sent_on)}${draft.route ? ` · ${label('share_route', draft.route)}` : ''}` },
                { label: 'Information disclosed', value: draft.shared.length ? draft.shared.map((c) => label('disclosure_category', c)).join(', ') : 'None' },
                { label: 'Sharing basis', value: draft.consent_basis ? label('sharing_basis', draft.consent_basis) : 'Consent check' },
                { label: 'Follow-up date', value: draft.follow_up_date ? formatDate(draft.follow_up_date) : followDays ? `${followDays} ${followDays === 1 ? 'day' : 'days'} after date sent` : 'Agency default' },
                { label: 'Follow-up owner', value: draft.follow_up_owner_id ? personName(draft.follow_up_owner_id) : null },
                { label: 'Plan authorization required', value: draft.plan_tracked ? 'Yes' : 'No' },
              ]} />
              {draft.shared.length > 0 && <Alert className="ss-gap-top" type="info" showIcon title="The consent check runs again when you create the referral." />}
            </>
          )}
        </Form>
        {problems.length > 0 && <Alert type="error" showIcon title={step === 4 ? 'Referral not created' : 'Resolve before continuing'} description={<ul className="clc-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
      </div>
    </Drawer>
  );
}
