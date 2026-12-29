// An outgoing referral in one panel: what the member needs, who receives it, what is shared and how it goes. It is kept as a draft or recorded as sent; staff send it themselves.
// Drawn as design/member-pages, new referral: what help, who gives it (one search: the agency's organizations, the directory, or a name typed as it is), why, what they are told; everything else is
// under "More details". Kinds of information that are seldom shared stand behind "More kinds of information"; a ticked one always shows.
// The sharing check runs while the panel is filled in, and the server runs it again and logs the disclosure. Precedents: the referral form of findhelp and Unite Us.
import { App, AutoComplete, Button, Checkbox, Drawer, Form, Input, Radio, Select, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { findRecords } from '../../../lib/lookup';
import { agencyToday, formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput, FieldInput, LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { Ways } from '../../../ui/Actions';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon, type IconName } from '../../../ui/Icon';
import { Notice } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { milesWords, useSearch } from '../../directory/data';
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
import '../../../styles/referrals-member.css';

interface Need extends RecordRow { services: string[] | null; required_fields: string[] | null }
/** What each kind of need asks for (Referral setup). */
export const useNeeds = (on = true) => useQuery({ queryKey: ['records', 'need_category', 'active'], enabled: on, staleTime: 60_000, queryFn: () => api<{ records: Need[] }>('/api/o/need_category/query', { json: { filters: [{ field: 'status', op: 'eq', value: 'active' }], sort: [{ field: 'position', dir: 'asc' }], pageSize: 200 } }).then((r) => r.records) });

/** The kinds of help asked for most; every other one is under "Other". */
const HELP: Array<{ value: string; label: string; icon: IconName }> = [{ value: 'housing_navigation', label: 'Housing', icon: 'home' }, { value: 'food_assistance', label: 'Food', icon: 'heart' }, { value: 'transportation', label: 'Rides', icon: 'car' }, { value: 'other', label: 'Other', icon: 'more' }];
const GROUP: Record<string, string[]> = { housing_navigation: ['housing_navigation', 'housing_deposits', 'tenancy_services', 'recuperative_care'], food_assistance: ['food_assistance', 'medically_tailored_meals'], transportation: ['transportation'] };

/** The kind of information that goes with a service, beside the two that are asked for most. */
const WITH: Record<string, string[]> = { housing_navigation: ['housing'], housing_deposits: ['housing'], tenancy_services: ['housing'], recuperative_care: ['housing'], mental_health_services: ['mental_health'], substance_use_treatment: ['sud_part2', 'sud_other'] };
const USUAL = ['general_medical', 'health_insurance'];

/** Who receives it, in one field: an organization on file is chosen from the list; any other name stays as typed. */
function Organization({ id, value, onChange, shown, onPick }: { id?: string; value?: string; onChange?: (v: string) => void; /** A name already chosen. */ shown?: string; onPick: (chosen: { id: string; name: string } | null) => void }) {
  const [typed, setTyped] = useState('');
  const q = useQuery({ queryKey: ['lookup', 'organization', typed], retry: false, staleTime: 10_000, queryFn: () => findRecords('organization', { q: typed }) });
  const found = q.data?.options ?? [];
  return (
    <AutoComplete id={id} className="ss-full rm-org" allowClear value={value ?? shown ?? ''} options={found.map((o) => ({ value: o.id, label: o.name }))}
      showSearch={{ filterOption: false, onSearch: setTyped }}
      onSelect={(chosen: string) => { const o = found.find((x) => x.id === chosen); if (o) { onChange?.(o.name); onPick(o); } }}
      onChange={(v: string) => { if (found.some((o) => o.id === v)) return; onChange?.(v ?? ''); onPick(null); }}>
      <Input aria-label="Organization" prefix={<Icon name="search" size={16} />} placeholder="Search, or type a name" maxLength={250} autoComplete="off" />
    </AutoComplete>
  );
}

type Values = Record<string, unknown> & { shared: string[]; tracked: 'yes' | 'no'; via: 'direct' | 'network' };
const KEEP = ['member_id', 'episode_id', 'handover', 'taken_over_by', 'taken_over_at', 'service', 'service_detail', 'priority', 'reason', 'organization_id', 'organization_name', 'contact_id', 'contact_name', 'contact_phone', 'what_was_sent', 'route', 'route_id', 'external_network', 'external_reference', 'payer_id', 'referral_type', 'referrer_kind', 'follow_up_date', 'follow_up_owner_id'];

/** `from` carries where the need was found: a care plan goal, a note, a screening, a directory listing. The referral keeps the link. `draft` continues one that was not sent yet. */
export function NewReferralDrawer({ open, onClose, member, from, draft, onCreated }: { open: boolean; onClose: () => void; member?: { id: string; name: string } | null; from?: From | null; draft?: RecordRow | null; onCreated?: (referral: RecordRow) => void }) {
  return open ? <Panel key={draft?.id ?? member?.id ?? 'new'} onClose={onClose} member={member} from={from} draft={draft} onCreated={onCreated} /> : null;
}
function Panel({ onClose, member, from, draft, onCreated }: { onClose: () => void; member?: { id: string; name: string } | null; from?: From | null; draft?: RecordRow | null; onCreated?: (referral: RecordRow) => void }) {
  const { meta, can, picklist, object } = useMeta(); const { message, modal } = App.useApp(); const label = usePickLabel(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const [form] = Form.useForm<Values>();
  const phone = useSize() === 'phone'; const [busy, setBusy] = useState<'draft' | 'send' | 'ask' | null>(null); const [more, setMore] = useState(false); const [find, setFind] = useState(''); const [other, setOther] = useState(false); const [allKinds, setAllKinds] = useState(false); const [error, setError] = useState<string | null>(null); const [check, setCheck] = useState<ShareCheck | null>(null); const [notice, setNotice] = useState(false); const [picked, setPicked] = useState<Suggested | null>(null); const days = useClinicalSettings().data?.settings.referralFollowUpDays;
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
  useEffect(() => { if (error) document.querySelector('.rm-panel .bl-form-error')?.scrollIntoView({ block: 'center' }); }, [error]);
  const save = async (how: 'draft' | 'send') => {
    setError(null); const names = how === 'draft' ? ['member_id', 'service', 'organization_name'] : undefined; const wrong = await (names ? form.validateFields(names) : form.validateFields()).then(() => null, (e: { errorFields?: Array<{ name: Array<string | number> }> }) => e.errorFields?.[0]?.name ?? []); if (wrong) { if (wrong.length) { setMore(true); window.setTimeout(() => form.scrollToField(wrong as never, { block: 'center' }), 100); } return; }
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
  // The directory's listings for this kind of help, nearest first; choosing one fills in its organization.
  const tracking = can('resource.view'); const needIds = (needs.data ?? []).filter((n) => n.services?.includes(service ?? '')).map((n) => n.id);
  const listed3 = useSearch({ q: find.trim() || undefined, needs: needIds.length ? needIds : undefined, member_id: memberId ?? null }, tracking && Boolean(service) && (needIds.length > 0 || Boolean(find.trim())));
  const listings = (listed3.data?.listings ?? []).slice(0, 3);
  const choose = (l: { resource_id: string; name: string; organization_id: string | null; organization: string | null; miles: number | null }) => { setPicked({ ...l, accepting: '', to_verify: false, why: '', quote: '' }); form.setFieldsValue({ organization_id: l.organization_id ?? undefined, organization_name: l.organization_id ? l.organization ?? l.name : l.name, contact_id: undefined, route_id: undefined }); };
  const group = service ? Object.keys(GROUP).find((k) => GROUP[k]!.includes(service)) ?? 'other' : other ? 'other' : null;
  // A kind of help named by its button needs no second question at the top; which service of that kind stands under "More details".
  const named = group !== null && group !== 'other';
  const first = member?.name.split(' ')[0];
  const must = (key: string, words: string) => (asked.includes(key) ? [required(words)] : undefined);
  const categories = (picklist('disclosure_category')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const asksFor = categories.filter((c) => allKinds || shared.includes(c.value) || USUAL.includes(c.value) || (WITH[service ?? ''] ?? []).includes(c.value));
  const serviceField = <Form.Item name="service" label="Service" rules={[required('Service')]}><PicklistInput picklist="referral_out_service" /></Form.Item>;
  return (
    <Drawer open rootClassName="sec-panel rm-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} onClose={close} title={draft ? 'Send referral' : 'New referral'} destroyOnHidden
      footer={<div className="sec-foot"><Button className="rm-keep" data-saves loading={busy === 'draft'} onClick={() => void save('draft')}>Save draft</Button>{!phone && <Button onClick={close}>Cancel</Button>}<Button type="primary" loading={busy === 'send'} disabled={Boolean(refused)} onClick={() => void save('send')}>{byLink ? 'Send link' : 'Record as sent'}</Button></div>}>
      <Form<Values> form={form} layout="vertical" requiredMark={false} initialValues={initial} className="mc-referral">
        {!draft && !member && <Form.Item name="member_id" label="Member" rules={[required('Member')]}><LookupInput object="member" onPick={() => form.setFieldValue('episode_id', undefined)} /></Form.Item>}
        <Form.Item label="Help with">
          <Radio.Group className="sec-pick rm-help" optionType="button" aria-label="Help with" value={group} onChange={(e) => { const to = String(e.target.value); setOther(to === 'other'); form.setFieldValue('service', to === 'other' ? undefined : to); }}
            options={HELP.map((h) => ({ value: h.value, label: <span className="l-flex l-mid l-g8">{!phone && <Icon name={h.icon} />}{h.label}</span> }))} />
        </Form.Item>
        {!named && serviceField}
        <Form.Item name="organization_id" hidden><Input /></Form.Item>
        {/* The AI's button stands at the field's name, as beside Reason. */}
        <div className="ai-write-head"><b>Organization</b>{memberId && service && !tracked && tracking && <SuggestListings memberId={memberId} service={service} words={() => [detail, form.getFieldValue('reason') as string | undefined].filter(Boolean).join('\n').slice(0, 4000)} onPick={(l) => { setPicked(l); form.setFieldsValue({ organization_id: l.organization_id ?? undefined, organization_name: l.organization_id ? l.organization ?? l.name : l.name, contact_id: undefined, route_id: undefined }); }} />}</div>
        <Form.Item name="organization_name" rules={org ? undefined : [required('Organization')]}>
          <Organization shown={draft?._labels?.organization_id ?? undefined} onPick={(o) => { setPicked(null); setFind(o ? '' : String(form.getFieldValue('organization_name') ?? '')); form.setFieldsValue({ organization_id: o?.id, contact_id: undefined, route_id: undefined }); }} />
        </Form.Item>
        {tracking && service && !draft && listings.length > 0 && <div className="rm-find">
          <Radio.Group className="rm-listings" aria-label="Organizations in the directory" value={picked?.resource_id ?? null} onChange={(e) => { const l = listings.find((x) => x.id === e.target.value); if (l) choose({ resource_id: l.id, name: l.name, organization_id: l.organization_id, organization: l.organization, miles: l.miles }); }}>
            {listings.map((l) => <Radio key={l.id} value={l.id}><span><b>{l.name}</b><small>{[l.needs[0], l.city].filter(Boolean).join(', ')}</small></span>{l.miles !== null && <em>{milesWords(l.miles)}</em>}</Radio>)}
          </Radio.Group>
        </div>}
        <Form.Item noStyle dependencies={['reason']}>{(f) => <WriteWithAi place="referral" memberId={memberId} field="reason" name="Reason for referral" value={f.getFieldValue('reason') as string} onChange={(x) => f.setFieldValue('reason', x)} canStartEmpty={Boolean(service)} label={<b>Reason</b>} around={() => ({ Service: label('referral_out_service', service), 'Service details': detail ?? '' })}><Form.Item name="reason" rules={[required('Reason for referral')]}><Input.TextArea aria-label="Reason for referral" autoSize={{ minRows: 3, maxRows: 12 }} maxLength={4000} /></Form.Item></WriteWithAi>}</Form.Item>
        <Form.Item name="shared" label="They receive"><Checkbox.Group className="rm-shared" options={asksFor} /></Form.Item>
        {asksFor.length < categories.length && <Ways items={[{ key: 'kinds', label: 'More kinds of information', run: () => setAllKinds(true) }]} />}
        {check && <ShareDecisions check={check} />}
        <Notice of={[blocked.length > 0 && { tone: 'warn', title: `${first ? `${first}’s` : 'The member’s'} consent does not cover all of it`, why: 'The referral can go without that information.', action: <span className="bl-row"><Button size="small" onClick={drop}>Leave it out</Button><Button size="small" loading={busy === 'ask'} onClick={() => void askMember()}>Ask member</Button></span> }]} />
        {part2 && memberId && <Part2Notice memberId={memberId} recipientName={orgName} organizationId={org} purpose="care_coordination" value={notice} onChange={setNotice} />}
        <Form.Item name="route" label="Send by" extra={byLink && !refused ? 'The organization gets an email with a link. After a code it sees the member’s name, date of birth and phone, the service, the reason, the screening result and what you wrote under documents and details.' : undefined} rules={network ? undefined : [required('Submission method')]} hidden={network}><PicklistInput picklist="share_route" /></Form.Item>
        {org && !routes && kinds === null && route && !network && !tracked && <Skeleton active title={false} paragraph={{ rows: 1 }} />}
        {refused ? <Notice of={[{ tone: 'bad', title: refused, action: org && !tracked && can('partners.manage') && <Link to={`/o/organization/${org}?tab=agreements`}><Button size="small">Agreements</Button></Link> }]} />
          : kinds && confirmed.length > 0 ? <Form.Item name="route_id" label="Confirmed address or number" initialValue={confirmed.length === 1 ? confirmed[0]!.id : undefined} rules={[required('Confirmed address or number')]}><Select placeholder="Select" options={confirmed.map((r) => ({ value: r.id, label: `${r.kind === 'fax' ? formatPhone(r.value) : r.value}, confirmed ${formatDate(r.confirmed_on)} with ${r.confirmed_with}` }))} /></Form.Item>
            : kinds && routes ? <Notice of={[{ tone: 'warn', title: 'No confirmed address or number for this method is on file', why: 'Confirm it with the organization, or choose another method. The draft can be saved.', action: can('partners.manage') && <Link to={`/o/organization/${org}?tab=agreements`}><Button size="small">Add route</Button></Link> }]} /> : null}
        <Button className="sec-add" icon={<Icon name={more ? 'up' : 'down'} />} aria-expanded={more} onClick={() => setMore(!more)}>More details</Button>
        <div hidden={!more}>
          {named && serviceField}
          {(episodes.data?.length ?? 0) > 1 && <Form.Item name="episode_id" label="Episode" rules={must('episode_id', 'Episode')}><Select allowClear placeholder="Select" showSearch={searchBox(episodes.data!.length)} options={episodes.data!.map((e) => ({ value: e.id, label: String(e._name ?? 'Episode') }))} /></Form.Item>}
          <Form.Item name="handover" label="Kind" rules={[required('Kind')]}><Choose label="Kind" onChange={(k) => { if (k === 'crisis_escalation') form.setFieldValue('priority', 'urgent'); }} options={(picklist('referral_handover')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          {['warm_handoff', 'crisis_escalation'].includes(String(w('handover') ?? '')) && <div className="bl-form-row"><Form.Item name="taken_over_by" label="Taken over by" rules={[required('Taken over by')]}><Input maxLength={200} autoComplete="off" /></Form.Item><Form.Item name="taken_over_at" label="Taken over" rules={[{ required: true, message: 'Taken over is required.' }]}><DateInput showTime /></Form.Item></div>}
          <Form.Item name="priority" label="Priority" rules={[required('Priority')]}><PicklistInput picklist="priority" /></Form.Item>
          <Form.Item name="service_detail" label="Service details" rules={must('service_detail', 'Service details')}><Input maxLength={250} /></Form.Item>
          {extra.map((f) => <Form.Item key={f.key} name={f.key} label={f.label} rules={[{ required: true, message: `${f.label} is required.` }]}><FieldInput field={f} /></Form.Item>)}
          {org && <Form.Item name="contact_id" label="Contact" rules={must('contact_id', 'Contact')}><LookupInput object="contact" filters={[{ field: 'organization_id', op: 'eq', value: org }]} initialLabel={draft?._labels?.contact_id} /></Form.Item>}
          {!org && <div className="bl-form-row"><Form.Item name="contact_name" label="Contact name" rules={must('contact_name', 'Contact name')}><Input maxLength={200} autoComplete="off" /></Form.Item><Form.Item name="contact_phone" label="Contact phone" rules={must('contact_phone', 'Contact phone')}><Input type="tel" autoComplete="off" /></Form.Item></div>}
          <Form.Item name="tracked" label="Tracked by the health plan" extra={tracked ? 'ECM and Community Supports. The state’s referral statuses apply, after the plan’s decision.' : undefined} rules={[required('Tracked by the health plan')]}><Choose options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes', disabled: service === 'sobering_center' }]} /></Form.Item>
          {tracked && <><Form.Item name="payer_id" label="Health plan" extra="If blank, uses the member’s active Medi-Cal plan."><LookupInput object="payer" initialLabel={draft?._labels?.payer_id} filters={[{ field: 'type', op: 'eq', value: 'medi_cal_mcp' }]} /></Form.Item><div className="bl-form-row"><Form.Item name="referral_type" label="Referral type" rules={[required('Referral type')]}><PicklistInput picklist="referral_type" /></Form.Item><Form.Item name="referrer_kind" label="Referring individual relationship" rules={[required('Relationship')]}><PicklistInput picklist="referrer_kind" /></Form.Item></div></>}
          <Form.Item name="what_was_sent" label="Documents and details sent" rules={must('what_was_sent', 'Documents and details sent')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} /></Form.Item>
          <Form.Item name="via" label="Sent" rules={[required('Sent')]}><Choose options={[{ value: 'direct', label: 'To the organization' }, { value: 'network', label: 'In a referral network' }]} /></Form.Item>
          {network && <div className="bl-form-row"><Form.Item name="external_network" label="Network" rules={[required('Network')]}><PicklistInput picklist="referral_network" /></Form.Item><Form.Item name="external_reference" label="Reference number" rules={[required('Reference number')]}><Input maxLength={100} /></Form.Item></div>}
          <div className="bl-form-row">{!byLink && <Form.Item name="sent_on" label="Date sent" rules={[required('Date sent')]}><DateInput what="Date sent" max="today" /></Form.Item>}<Form.Item name="follow_up_date" label="Follow-up date" extra={days ? `Leave blank for ${days} ${days === 1 ? 'day' : 'days'} after the date sent.` : undefined} rules={must('follow_up_date', 'Follow-up date')}><DateInput /></Form.Item></div>
          <Form.Item name="follow_up_owner_id" label="Follow-up owner" rules={[required('Follow-up owner')]}><UserInput /></Form.Item>
        </div>
      </Form>
      <FormError>{error}</FormError>
    </Drawer>
  );
}
