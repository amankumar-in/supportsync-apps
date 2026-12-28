// An outgoing referral in one panel: what the member needs, who receives it, what is shared and how it goes. It is kept as a draft or recorded as sent; staff send it themselves.
// The sharing check runs while the panel is filled in, and the server runs it again and logs the disclosure. Precedents: the referral form of findhelp and Unite Us.
import { App, Button, Checkbox, Drawer, Form, Input, Select, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput, FieldInput, LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { Notice, Section } from '../../../ui/Page';
import { SuggestListings, type Suggested } from '../../ai/SuggestListings';
import { WriteWithAi } from '../../ai/WriteWithAi';
import { FormError, placeError, required } from '../../billing/shared';
import { act } from '../../cards/data';
import { cPost, errorText, useClinicalSettings, useMemberEpisodes, useRefreshClinical } from '../api';
import { checkSharing, type ShareCheck } from '../consents/data';
import { Part2Notice } from '../consents/Part2Notice';
import { ShareDecisions } from '../consents/ShareCheck';
import { usePickLabel } from '../shared';
import { useRoutesOf, type From } from './data';
import '../../../styles/member-contact.css';

interface Need extends RecordRow { services: string[] | null; required_fields: string[] | null }
/** What each kind of need asks for (Referral setup). */
export const useNeeds = (on = true) => useQuery({ queryKey: ['records', 'need_category', 'active'], enabled: on, staleTime: 60_000, queryFn: () => api<{ records: Need[] }>('/api/o/need_category/query', { json: { filters: [{ field: 'status', op: 'eq', value: 'active' }], sort: [{ field: 'position', dir: 'asc' }], pageSize: 200 } }).then((r) => r.records) });

type Values = Record<string, unknown> & { shared: string[]; tracked: 'yes' | 'no'; via: 'direct' | 'network' };
const KEEP = ['member_id', 'episode_id', 'handover', 'taken_over_by', 'taken_over_at', 'service', 'service_detail', 'priority', 'reason', 'organization_id', 'organization_name', 'contact_id', 'contact_name', 'contact_phone', 'what_was_sent', 'route', 'route_id', 'external_network', 'external_reference', 'payer_id', 'referral_type', 'referrer_kind', 'follow_up_date', 'follow_up_owner_id'];

/** `from` carries where the need was found: a care plan goal, a note, a screening, a directory listing. The referral keeps the link. `draft` continues one that was not sent yet. */
export function NewReferralDrawer({ open, onClose, member, from, draft, onCreated }: { open: boolean; onClose: () => void; member?: { id: string; name: string } | null; from?: From | null; draft?: RecordRow | null; onCreated?: (referral: RecordRow) => void }) {
  return open ? <Panel key={draft?.id ?? member?.id ?? 'new'} onClose={onClose} member={member} from={from} draft={draft} onCreated={onCreated} /> : null;
}
function Panel({ onClose, member, from, draft, onCreated }: { onClose: () => void; member?: { id: string; name: string } | null; from?: From | null; draft?: RecordRow | null; onCreated?: (referral: RecordRow) => void }) {
  const { meta, can, picklist, object } = useMeta(); const { message, modal } = App.useApp(); const label = usePickLabel(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState<'draft' | 'send' | 'ask' | null>(null); const [error, setError] = useState<string | null>(null); const [check, setCheck] = useState<ShareCheck | null>(null); const [notice, setNotice] = useState(false); const [picked, setPicked] = useState<Suggested | null>(null); const days = useClinicalSettings().data?.settings.referralFollowUpDays;
  const initial: Partial<Values> = draft ? { ...Object.fromEntries(KEEP.map((k) => [k, draft[k] ?? undefined])), shared: (draft.shared_kinds as string[] | null) ?? [], tracked: draft.plan_tracked === true ? 'yes' : 'no', via: draft.external_network ? 'network' : 'direct', sent_on: agencyToday() }
    : { member_id: member?.id, episode_id: from?.episodeId ?? undefined, handover: 'referral', service: from?.service ?? undefined, priority: 'normal', reason: from?.reason ?? from?.screeningSummary ?? undefined, organization_id: from?.organizationId ?? undefined, organization_name: from?.organizationName ?? undefined, shared: [], tracked: 'no', via: 'direct', sent_on: agencyToday(), follow_up_owner_id: meta.user.id };
  const w = <K extends string>(k: K) => Form.useWatch(k, { form, preserve: true }) as unknown; // eslint-disable-line react-hooks/rules-of-hooks
  const memberId = (w('member_id') ?? initial.member_id) as string | undefined; const service = w('service') as string | undefined; const org = w('organization_id') as string | undefined; const orgName = w('organization_name') as string | undefined; const shared = (w('shared') ?? []) as string[]; const route = w('route') as string | undefined; const tracked = w('tracked') === 'yes'; const network = w('via') === 'network'; const detail = w('service_detail') as string | undefined;
  const episodes = useMemberEpisodes(memberId); const routes = useRoutesOf(org).data; const needs = useNeeds(can('need_category.view')); const need = needs.data?.find((n) => n.services?.includes(service ?? '')); const asked = (need?.required_fields ?? []).filter((k) => !['need_id', 'member_id', 'service'].includes(k));
  const def = object('referral_out'); const extra = asked.filter((k) => !KEEP.includes(k)).map((k) => def?.fields.find((f) => f.key === k)).filter((f): f is NonNullable<typeof f> => Boolean(f));
  // One open case is the case of the referral.
  useEffect(() => { const only = episodes.data?.length === 1 ? episodes.data[0]!.id : null; if (only && !form.getFieldValue('episode_id')) form.setFieldValue('episode_id', only); }, [episodes.data, form]);
  const question = `${memberId}|${[...shared].sort().join(',')}|${org}|${orgName?.trim() ?? ''}`;
  useEffect(() => {
    if (!memberId || !shared.length) { setCheck(null); return; } let live = true;
    const timer = window.setTimeout(() => { checkSharing({ memberId, categories: shared, recipientName: orgName?.trim() || null, recipientOrganizationId: org ?? null, purpose: 'care_coordination' }).then((r) => { if (live) setCheck(r); }).catch((e: unknown) => { if (live) { setCheck(null); setError(errorText(e)); } }); }, 300);
    return () => { live = false; window.clearTimeout(timer); };
    // `question` stands for what is asked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question]);
  const blocked = (check?.decisions ?? []).filter((d) => !d.allowed); const part2 = Boolean(check?.decisions.some((d) => d.category === 'sud_part2' && d.allowed && d.consent_id)); const drop = () => form.setFieldValue('shared', shared.filter((k) => !blocked.some((d) => d.category === k)));
  const askMember = async () => {
    setBusy('ask'); try { await cPost('/referrals-out/consent-task', { memberId, episodeId: form.getFieldValue('episode_id') ?? null, categories: blocked.map((d) => d.category), recipientName: orgName?.trim() || null }); drop(); message.success('Task created: ask the member for consent'); } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const kinds = route && !tracked && !network ? routes?.kinds[route] ?? null : null; const confirmed = kinds ? routes?.routes.filter((r) => kinds.includes(r.kind)) ?? [] : []; const wired = Boolean(route && !tracked && !network && org && routes?.electronic.includes(route)); const byLink = route === 'secure_link' && !network; const refused = byLink && tracked ? 'A referral the health plan tracks goes the plan’s own way' : wired ? (byLink ? routes?.link_problem : routes?.problem) ?? null : null;
  const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  // What went wrong is never below the edge of the panel.
  useEffect(() => { if (error) document.querySelector('.cr-panel .bl-form-error')?.scrollIntoView({ block: 'center' }); }, [error]);
  const save = async (how: 'draft' | 'send') => {
    setError(null); const names = how === 'draft' ? ['member_id', 'service', 'organization_name'] : undefined; const wrong = await (names ? form.validateFields(names) : form.validateFields()).then(() => null, (e: { errorFields?: Array<{ name: Array<string | number> }> }) => e.errorFields?.[0]?.name ?? []); if (wrong) { if (wrong.length) form.scrollToField(wrong as never, { block: 'center' }); return; }
    if (how === 'send' && blocked.length) { setError('Some of the information cannot be shared. Remove it, or get the member’s consent first.'); return; } if (how === 'send' && part2 && !notice) { setError('Confirm that the notice page goes with the substance use treatment records.'); return; }
    const v = form.getFieldsValue(true) as Values; const values: Record<string, unknown> = Object.fromEntries([...KEEP, ...extra.map((f) => f.key)].map((k) => [k, typeof v[k] === 'string' ? (v[k] as string).trim() || null : v[k] ?? null]));
    if (v.via !== 'network') Object.assign(values, { external_network: null, external_reference: null }); if (v.tracked !== 'yes') Object.assign(values, { payer_id: null, referral_type: null, referrer_kind: null }); if (!kinds) values.route_id = null; if (values.organization_id && !values.organization_name) delete values.organization_name; if (!values.follow_up_date) delete values.follow_up_date; values.plan_tracked = v.tracked === 'yes';
    const share = { shared_categories: v.shared ?? [], part2_notice: part2 && notice }; const chosen = picked && (picked.organization_id ? v.organization_id === picked.organization_id : !v.organization_id && v.organization_name === picked.name) ? picked.resource_id : null; const start = !from && chosen && !draft ? { resource_id: chosen } : from && !draft ? Object.fromEntries(Object.entries({ goal_id: from.goalId, note_id: from.noteId, referral_id: from.referralId, resource_id: chosen ?? from.resourceId, screening_response_id: from.screeningId, screening_summary: from.screeningSummary }).filter(([, x]) => x)) : {};
    setBusy(how);
    try {
      let out: { referral: RecordRow };
      if (how === 'draft') out = draft ? await act<{ referral: RecordRow }>('save_referral_draft', { referral_id: draft.id, fields: values, shared_categories: share.shared_categories }) : await cPost('/referrals-out', { ...values, ...start, ...share, sent_on: null });
      else { const sent_on = byLink ? agencyToday() : v.sent_on; out = draft ? await cPost(`/referrals-out/${draft.id}/send`, { ...values, ...share, sent_on }) : await cPost('/referrals-out', { ...values, ...start, ...share, sent_on }); }
      refresh(); message.success(how === 'draft' ? 'Draft saved' : byLink ? 'Secure link sent' : 'Referral recorded as sent'); onClose(); if (onCreated) onCreated(out.referral); else if (!draft) navigate(`/referrals-out/${out.referral.id}`);
    } catch (e) { setError(placeError(form as never, e)); } finally { setBusy(null); }
  };
  const must = (key: string, words: string) => (asked.includes(key) ? [required(words)] : undefined);
  const categories = (picklist('disclosure_category')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  return (
    <Drawer open size={640} onClose={close} title={draft ? `Send referral ${String(draft.number ?? '')}` : member ? `Refer out: ${member.name}` : 'New referral'} rootClassName="bl-phone-drawer cr-panel mc-drawer" destroyOnHidden
      footer={<div className="bl-dialog-foot"><span><Button data-saves loading={busy === 'draft'} onClick={() => void save('draft')}>Save draft</Button></span><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy === 'send'} disabled={Boolean(refused)} onClick={() => void save('send')}>{byLink ? 'Send link' : 'Record as sent'}</Button></div>}>
      <Form<Values> form={form} layout="vertical" requiredMark="optional" initialValues={initial} className="cr-form mc-referral">
        <Section title="What is needed">
          {!draft && !member && <Form.Item name="member_id" label="Member" rules={[required('Member')]}><LookupInput object="member" onPick={() => form.setFieldValue('episode_id', undefined)} /></Form.Item>}
          {draft && <p className="cr-fixed">{member?.name ?? draft._labels?.member_id}</p>}
          {(episodes.data?.length ?? 0) > 1 && <Form.Item name="episode_id" label="Episode" rules={must('episode_id', 'Episode')}><Select allowClear placeholder="Select" showSearch={searchBox(episodes.data!.length)} options={episodes.data!.map((e) => ({ value: e.id, label: String(e._name ?? e.number ?? 'Episode') }))} /></Form.Item>}
          <Form.Item name="handover" label="Kind" rules={[required('Kind')]}><Choose label="Kind" onChange={(k) => { if (k === 'crisis_escalation') form.setFieldValue('priority', 'urgent'); }} options={(picklist('referral_handover')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          {['warm_handoff', 'crisis_escalation'].includes(String(w('handover') ?? '')) && <div className="bl-form-row"><Form.Item name="taken_over_by" label="Taken over by" rules={[required('Taken over by')]}><Input maxLength={200} autoComplete="off" /></Form.Item><Form.Item name="taken_over_at" label="Taken over" rules={[{ required: true, message: 'Taken over is required.' }]}><DateInput showTime /></Form.Item></div>}
          <div className="bl-form-row"><Form.Item name="service" label="Service" rules={[required('Service')]}><PicklistInput picklist="referral_out_service" /></Form.Item><Form.Item name="priority" label="Priority" rules={[required('Priority')]}><PicklistInput picklist="priority" /></Form.Item></div>
          <Form.Item name="service_detail" label="Service details" rules={must('service_detail', 'Service details')}><Input maxLength={250} /></Form.Item>
          <Form.Item noStyle dependencies={['reason']}>{(f) => <WriteWithAi place="referral" memberId={memberId} field="reason" name="Reason for referral" value={f.getFieldValue('reason') as string} onChange={(x) => f.setFieldValue('reason', x)} canStartEmpty={Boolean(service)} label={<b>Reason for referral</b>} around={() => ({ Service: label('referral_out_service', service), 'Service details': detail ?? '' })}><Form.Item name="reason" rules={[required('Reason for referral')]}><Input.TextArea aria-label="Reason for referral" autoSize={{ minRows: 3, maxRows: 12 }} maxLength={4000} /></Form.Item></WriteWithAi>}</Form.Item>
          {extra.map((f) => <Form.Item key={f.key} name={f.key} label={f.label} rules={[{ required: true, message: `${f.label} is required.` }]}><FieldInput field={f} /></Form.Item>)}
        </Section>
        <Section title="Who can help" extra={memberId && service && !tracked && can('resource.view') && <SuggestListings memberId={memberId} service={service} words={() => [detail, form.getFieldValue('reason') as string | undefined].filter(Boolean).join('\n').slice(0, 4000)} onPick={(l) => { setPicked(l); form.setFieldsValue({ organization_id: l.organization_id ?? undefined, organization_name: l.organization_id ? l.organization ?? l.name : l.name, contact_id: undefined, route_id: undefined }); }} />}>
          <Form.Item name="organization_id" label="Organization"><LookupInput object="organization" key={picked?.resource_id ?? 'org'} initialLabel={picked?.organization ?? draft?._labels?.organization_id ?? from?.organizationName ?? undefined} onPick={(name) => form.setFieldsValue({ organization_name: name ?? undefined, contact_id: undefined, route_id: undefined })} /></Form.Item>
          {!org && <Form.Item name="organization_name" label="Name (if not in your organizations)" rules={[required('Organization')]}><Input maxLength={250} /></Form.Item>}
          {org && <Form.Item name="contact_id" label="Contact" rules={must('contact_id', 'Contact')}><LookupInput object="contact" filters={[{ field: 'organization_id', op: 'eq', value: org }]} initialLabel={draft?._labels?.contact_id} /></Form.Item>}
          {!org && <div className="bl-form-row"><Form.Item name="contact_name" label="Contact name" rules={must('contact_name', 'Contact name')}><Input maxLength={200} autoComplete="off" /></Form.Item><Form.Item name="contact_phone" label="Contact phone" rules={must('contact_phone', 'Contact phone')}><Input type="tel" autoComplete="off" /></Form.Item></div>}
          <Form.Item name="tracked" label="Tracked by the health plan" extra={tracked ? 'ECM and Community Supports. The state’s referral statuses apply, after the plan’s decision.' : undefined} rules={[required('Tracked by the health plan')]}><Choose options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes', disabled: service === 'sobering_center' }]} /></Form.Item>
          {tracked && <><Form.Item name="payer_id" label="Health plan" extra="If blank, uses the member’s active Medi-Cal plan."><LookupInput object="payer" initialLabel={draft?._labels?.payer_id} filters={[{ field: 'type', op: 'eq', value: 'medi_cal_mcp' }]} /></Form.Item><div className="bl-form-row"><Form.Item name="referral_type" label="Referral type" rules={[required('Referral type')]}><PicklistInput picklist="referral_type" /></Form.Item><Form.Item name="referrer_kind" label="Referring individual relationship" rules={[required('Relationship')]}><PicklistInput picklist="referrer_kind" /></Form.Item></div></>}
        </Section>
        <Section title="What they are told">
          <Form.Item name="shared" aria-label="Information to share"><Checkbox.Group className="cr-kinds" options={categories} /></Form.Item>
          {check && <ShareDecisions check={check} />}
          <Notice of={[blocked.length > 0 && { tone: 'warn', title: 'The member’s consent does not cover all of it', why: 'The referral can go without that information.', action: <span className="bl-row"><Button size="small" onClick={drop}>Leave it out</Button><Button size="small" loading={busy === 'ask'} onClick={() => void askMember()}>Ask member</Button></span> }]} />
          {part2 && memberId && <Part2Notice memberId={memberId} recipientName={orgName} organizationId={org} purpose="care_coordination" value={notice} onChange={setNotice} />}
          <Form.Item name="what_was_sent" label="Documents and details sent" rules={must('what_was_sent', 'Documents and details sent')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} /></Form.Item>
        </Section>
        <Section title="How it goes there">
          <Form.Item name="via" label="Sent" rules={[required('Sent')]}><Choose options={[{ value: 'direct', label: 'To the organization' }, { value: 'network', label: 'In a referral network' }]} /></Form.Item>
          {network ? <div className="bl-form-row"><Form.Item name="external_network" label="Network" rules={[required('Network')]}><PicklistInput picklist="referral_network" /></Form.Item><Form.Item name="external_reference" label="Reference number" rules={[required('Reference number')]}><Input maxLength={100} /></Form.Item></div>
            : <Form.Item name="route" label="Submission method" extra={byLink && !refused ? 'The organization gets an email with a link. After a code it sees the member’s name, date of birth and phone, the service, the reason, the screening result and what you wrote under documents and details.' : undefined} rules={[required('Submission method')]}><PicklistInput picklist="share_route" /></Form.Item>}
          {org && !routes && kinds === null && route && !network && !tracked && <Skeleton active title={false} paragraph={{ rows: 1 }} />}
          {refused ? <Notice of={[{ tone: 'bad', title: refused, action: org && !tracked && can('partners.manage') && <Link to={`/o/organization/${org}?tab=agreements`}><Button size="small">Agreements</Button></Link> }]} />
            : kinds && confirmed.length > 0 ? <Form.Item name="route_id" label="Confirmed address or number" initialValue={confirmed.length === 1 ? confirmed[0]!.id : undefined} rules={[required('Confirmed address or number')]}><Select placeholder="Select" options={confirmed.map((r) => ({ value: r.id, label: `${r.kind === 'fax' ? formatPhone(r.value) : r.value}, confirmed ${formatDate(r.confirmed_on)} with ${r.confirmed_with}` }))} /></Form.Item>
              : kinds && routes ? <Notice of={[{ tone: 'warn', title: 'No confirmed address or number for this method is on file', why: 'Confirm it with the organization, or choose another method. The draft can be saved.', action: can('partners.manage') && <Link to={`/o/organization/${org}?tab=agreements`}><Button size="small">Add route</Button></Link> }]} /> : null}
          <div className="bl-form-row">{!byLink && <Form.Item name="sent_on" label="Date sent" rules={[required('Date sent')]}><DateInput what="Date sent" max="today" /></Form.Item>}<Form.Item name="follow_up_date" label="Follow-up date" extra={days ? `Leave blank for ${days} ${days === 1 ? 'day' : 'days'} after the date sent.` : undefined} rules={must('follow_up_date', 'Follow-up date')}><DateInput /></Form.Item></div>
          <Form.Item name="follow_up_owner_id" label="Follow-up owner" rules={[required('Follow-up owner')]}><UserInput /></Form.Item>
        </Section>
      </Form>
      <FormError>{error}</FormError>
    </Drawer>
  );
}
