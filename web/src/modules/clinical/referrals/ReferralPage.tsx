// One outgoing referral: where it stands, what the plan or the organization answered, what was shared, and the one next step.
// Precedents: the case page of Unite Us (history of who recorded what) and the referral page of Salesforce Health Cloud.
import { useMarkInError } from '../../../platform/EnteredInError';
import { App, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate, formatDateTime, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { belongsTo } from '../../../lib/belongs';
import { useSeen } from '../../../lib/recent';
import { Back } from '../../../ui/Frame';
import { recordPath } from '../../../platform/FieldValue';
import { RecordForm } from '../../../platform/RecordForm';
import { useSensitiveTags } from '../../../platform/SensitiveTags';
import { RecordHistory } from '../../../platform/RecordPage';
import { Band, Rows } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { Columns, Facts, Fold, Folds, Head, MoreActions, Nothing, Notice, Page, Panel, Status } from '../../../ui/Page';
import { RecordFiles } from '../../documents/files/RecordFiles';
import { MemberFacts } from '../../members/Head';
import { PlanFormsCard } from '../../planforms/PlanFormsCard';
import { RestrictedRecord } from '../../security/RestrictedRecords';
import { errorText, useClinical, useRefreshClinical } from '../api';
import { SecureLinkSection } from '../../partners/SecureLink';
import { MemberLink, usePickLabel } from '../shared';
import { useReferral, useRoutesOf, type OwnEntry, type ReferralGuide } from './data';
import { NewReferralDrawer } from './NewReferral';
import { PlanDialog, PlanSteps, type PlanAsk } from './PlanContact';
import { FollowUpDialog, ReferAgainDialog, StatusDialog } from './ReferralActions';
import { StateTag } from './ReferralViews';
import '../../../styles/member-contact.css';

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null); const BACK = { to: '/referrals-out', label: 'Outgoing referrals' };
const WHO: Record<string, string> = { staff: 'Staff', receiver: 'Receiving organization', plan: 'Health plan' };
export function ReferralOutPage() {
  const { id = '' } = useParams(); const q = useReferral(id);
  if (q.isLoading) return <Page><Head title="Outgoing referral" back={BACK} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (!q.data) return <RestrictedRecord object="referral_out" id={id} title="Restricted referral" back={BACK} other={<Page><Head title="Outgoing referral" back={BACK} /><Nothing title="This referral could not be opened" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Page>} />;
  return <View key={id} r={q.data} />;
}

type Ask = 'status' | 'follow' | 'again' | 'edit' | 'send' | { suggested: { status: string; reason: string | null } } | { plan: PlanAsk };
function View({ r }: { r: RecordRow }) {
  const to = String(r.organization_name ?? r._labels?.organization_id ?? 'the organization'); const has = (k: string) => (r[k] === null || r[k] === undefined || r[k] === '' ? '' : String(r[k])); const { can, personName } = useMeta(); const { message, modal } = App.useApp(); const label = usePickLabel(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const [ask, setAsk] = useState<Ask | null>(null); const close = () => setAsk(null); const today = agencyToday();
  const draft = !r.sent_on; const closed = Boolean(r.closed_on); const live = !draft && !closed; const tracked = r.plan_tracked === true; const edit = can('referral_out.edit'); const guide = useClinical<ReferralGuide>(['referral-guide', r.id], `/referrals-out/${r.id}/guide`).data; const org = useRoutesOf(r.organization_id as string | null).data;
  const waiting = tracked && live && !r.authorization_decision_on; const follow = day(r.follow_up_date); const late = live && follow !== null && follow < today; const sensitive = useSensitiveTags('referral_out', { id: r.id, memberId: r.member_id, tags: r.sensitive_tags });
  const forwarded = r.forwarded as { organization: string; phone: string | null; reason: string; by_name: string; on: string } | null;
  const history = [...((r.status_history ?? []) as OwnEntry[])].reverse(); const statusList = tracked ? 'referral_loop_status' : 'referral_out_status'; const suggestion = live && edit ? guide?.suggestion : null; const link = (field: string, object: string) => (r[field] ? <Link to={recordPath(object, String(r[field]))}>{r._labels?.[field] ?? 'Open'}</Link> : null); const started = [link('goal_id', 'care_plan_goal'), link('note_id', 'note'), link('referral_id', 'referral'), link('screening_response_id', 'form_response')].filter(Boolean);
  useSeen('referral_out', r.id); const home = belongsTo(r, can, 'referral_out') ?? BACK; const inError = useMarkInError('referral_out', r.id, () => void navigate(home.to));
  const remove = () => modal.confirm({ title: `Delete the draft referral ${String(r.number ?? '')}?`, content: 'It was not sent to anybody.', okText: 'Delete draft', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/o/referral_out/${r.id}`, { method: 'DELETE' }); refresh(); void navigate(home.to); } catch (e) { message.error(errorText(e)); } } });
  const items = [
    ...(edit && !draft ? [{ key: 'e', label: 'Edit details', onClick: () => setAsk('edit') }] : []), ...(live && can('referral_out.create') ? [{ key: 'o', label: 'Refer to another organization', onClick: () => setAsk('again') }] : []), ...sensitive.items,
    ...(draft && can('referral_out.delete') ? [{ key: 'd', label: 'Delete draft', danger: true, onClick: remove }] : []),
  ];
  return (
    <Page cards className="mc-page">
      <Back {...home} />
      <Head tab="Outgoing referral" title={[label('referral_out_service', r.service), r.organization_name].filter(Boolean).join(', ')} status={<StateTag r={{ ...r }} />}
        about={<span className="pg-who"><MemberLink id={String(r.member_id)} name={r._labels?.member_id} /><MemberFacts id={String(r.member_id)} /><span>{String(r.number ?? '')}</span></span>}
        actions={<>{inError.dialog}{(items.length > 0 || !!r.sent_on) && <MoreActions items={[...items, ...(r.sent_on ? inError.items : [])]} />}</>} />
      {sensitive.dialog}
      <Notice of={[
        live && has('stale_since') && { tone: 'warn', title: `Nothing recorded since ${formatDate(day(r.last_status_on) ?? day(r.sent_on))}`, why: 'Ask the organization or the plan, and record what they say.' },
        forwarded && live && { tone: 'warn', title: `The organization suggests ${forwarded.organization}`, why: [forwarded.reason, forwarded.phone && formatPhone(forwarded.phone), `${forwarded.by_name}, ${formatDate(forwarded.on)}`].filter(Boolean).join(' · '), action: can('referral_out.create') && <Button size="small" onClick={() => setAsk('again')}>Refer to them</Button> },
        r.status === 'declined' && live && { tone: 'warn', title: 'The organization declined', why: String(r.decline_reason ?? ''), action: can('referral_out.create') && <Button size="small" onClick={() => setAsk('again')}>Refer to another organization</Button> },
        suggestion && { tone: 'info', title: `Suggested status: ${label(statusList, suggestion.status)}${suggestion.closureReason ? `, ${label('referral_loop_closure', suggestion.closureReason)}` : ''}`, why: suggestion.why, action: <Button size="small" onClick={() => setAsk({ suggested: { status: suggestion.status, reason: suggestion.closureReason ?? null } })}>Review</Button> },
      ]} />
      {draft ? <Band mark={<Icon name="send" size={24} />} title="Not sent yet" actions={edit && <Button type="primary" onClick={() => setAsk('send')}>Complete and send</Button>}>{to} has not heard of it.</Band>
        : closed ? <Band calm mark={<Icon name="check" size={24} />} title={`Closed ${formatDate(day(r.closed_on))}`} actions={can('referral_out.create') && <Button onClick={() => setAsk('again')}>Refer again</Button>}>{(tracked ? label('referral_loop_closure', r.closure_reason) : label('referral_out_outcome', r.outcome)) || 'No result was recorded'}{has('outcome_by') ? `, recorded by ${String(r.outcome_by)} (${WHO[String(r.outcome_source)]?.toLowerCase() ?? 'staff'})` : ''}{has('first_service_on') ? `. First service ${formatDate(day(r.first_service_on))}` : ''}.</Band>
          : <Band calm={!late} mark={<Icon name={late ? 'late' : 'clock'} size={24} />} title={late ? `Ask ${tracked && waiting ? 'the health plan' : to} what became of it` : waiting ? 'Waiting for the plan’s decision' : !tracked && r.status && r.status !== 'sent' ? `${label(statusList, r.status)}, ${to}` : `Waiting for news from ${to}`} actions={edit && <>
            <Button type={late ? 'primary' : 'default'} onClick={() => setAsk('follow')}>Record follow-up</Button><Button onClick={() => setAsk(waiting ? { plan: 'answer' } : 'status')}>{waiting ? 'Record plan decision' : 'Record status'}</Button></>}>
            {late ? <span className="is-late">The follow-up was due {formatDate(follow)}.</span> : follow ? `Next follow-up ${formatDate(follow)}${r.follow_up_owner_id ? `, ${personName(String(r.follow_up_owner_id))}` : ''}.` : 'No follow-up is planned.'}</Band>}
      <Columns side={<>
        {/* A typed name alone is already in the title: the card stands only when it says more or leads to the organization. */}
        {(r.organization_id || has('contact_id') || has('contact_name') || has('contact_phone') || has('resource_id') || org || tracked) && <Panel title="Receiving organization"><Facts items={[['Name', r.organization_id ? link('organization_id', 'organization') : String(r.organization_name ?? '')], has('contact_id') ? ['Contact', link('contact_id', 'contact')] : has('contact_name') && ['Contact', String(r.contact_name)], has('contact_phone') && ['Phone', formatPhone(String(r.contact_phone))], has('resource_id') && ['Program', link('resource_id', 'resource')],
          org && ['Agreement', org.agreement.state === 'current' ? `${label('partner_agreement_type', org.agreement.type)}${org.agreement.expires_on ? `, until ${formatDate(org.agreement.expires_on)}` : ''}` : org.agreement.state === 'expired' ? <Status key="a" tone="warn">{`Ended ${formatDate(org.agreement.expires_on)}`}</Status> : 'None on file'], tracked && ['Health plan', link('payer_id', 'payer') ?? 'Not recorded']]} /></Panel>}
        {!draft && <Panel title="Follow-up"><Facts items={[live && ['Next', follow ? late ? <Status key="l" tone="bad">{formatDate(follow)}</Status> : formatDate(follow) : 'Not set'], ['Owner', r.follow_up_owner_id ? personName(String(r.follow_up_owner_id)) : 'Unassigned'], ['Follow-ups', String(r.follow_up_count ?? 0)]]} /></Panel>}
        {(started.length > 0 || r.episode_id || has('prior_referral_id')) && <Panel title="Linked records"><Facts items={[has('episode_id') && ['Episode', link('episode_id', 'episode')], started.length > 0 && ['Started from', <span key="s" className="l-grid">{started.map((x, i) => <span key={i}>{x}</span>)}</span>], has('prior_referral_id') && ['Earlier referral', link('prior_referral_id', 'referral_out')]]} /></Panel>}
      </>}>
        {!draft && <Panel title="What happened" count={history.length}>
          {history.length === 0 ? <Nothing title="No status yet">{waiting ? 'The state’s statuses start after the plan’s decision.' : null}</Nothing> : <Rows items={history.map((h, i) => ({ key: String(i), day: h.on, past: i > 0, title: label(statusList, h.status), note: [h.closure_reason && label('referral_loop_closure', h.closure_reason), h.outcome && label('referral_out_outcome', h.outcome), h.note, `${h.by_name}${h.source && h.source !== 'staff' ? `, ${WHO[h.source]!.toLowerCase()}` : ''}`].filter(Boolean).join(', ') }))} />}
          {live && (guide?.unknown.length ?? 0) > 0 && <Folds><Fold title="Not recorded yet" summary={`${guide!.unknown.length} ${guide!.unknown.length === 1 ? 'thing' : 'things'}`}><ul className="cr-plain">{guide!.unknown.map((u) => <li key={u}>{u}</li>)}</ul></Fold></Folds>}
        </Panel>}
        {r.route === 'secure_link' && !draft && <SecureLinkSection referral={r} edit={edit} />}
        {tracked && !draft && guide && <PlanSteps duties={guide.planDuties} lines={guide.planLines} confirmed={guide.planCalendar.confirmed} notice={guide.closureNotice} onAsk={edit ? (x) => setAsk({ plan: x }) : undefined} />}
        {tracked && has('episode_id') && can('plan_form.view') && <PlanFormsCard subject={{ episodeId: String(r.episode_id) }} kinds={['referral', 'authorization']} title="Plan’s referral form" />}
        <Panel title="Referral">
          <Facts items={[has('handover') && r.handover !== 'referral' && ['Kind', label('referral_handover', r.handover)], has('taken_over_by') && ['Taken over by', `${String(r.taken_over_by)}${r.taken_over_at ? `, ${formatDateTime(String(r.taken_over_at))}` : ''}`], has('case_management_team') && ['Case management team', String(r.case_management_team)], has('service_detail') && ['Service details', String(r.service_detail)], ['Reason', <span key="r" className="cl-pre l-any l-pre">{String(r.reason ?? '') || 'Not recorded'}</span>], has('screening_summary') && ['Screening result', String(r.screening_summary)], ['Priority', label('priority', r.priority)],
            !draft && ['Date sent', [formatDate(day(r.sent_on)), r.sent_by && personName(String(r.sent_by))].filter(Boolean).join(', ')], (has('route') || has('external_network')) && ['Submission method', r.external_network ? `${label('referral_network', r.external_network)}, reference ${String(r.external_reference ?? '')}` : r.route === 'secure_link' ? label('share_route', r.route) : [label('share_route', r.route), r._labels?.route_id].filter(Boolean).join(', ')],
            [draft ? 'Information to share' : 'Information shared', ((r.shared_kinds ?? []) as string[]).map((k) => label('disclosure_category', k)).join(', ') || 'None'], ((r.shared_kinds ?? []) as string[]).length > 0 && !draft && ['Sharing basis', label('sharing_basis', r.consent_basis)], has('disclosure_id') && ['Disclosure log', link('disclosure_id', 'disclosure')], has('what_was_sent') && ['Documents and details sent', <span key="w" className="cl-pre l-any l-pre">{String(r.what_was_sent)}</span>],
            tracked && has('referral_type') && ['Referral type', label('referral_type', r.referral_type)], tracked && has('referrer_kind') && ['Referring individual relationship', label('referrer_kind', r.referrer_kind)], has('outcome_notes') && ['Follow-up comments', <span key="o" className="cl-pre l-any l-pre">{String(r.outcome_notes)}</span>]]} />
        </Panel>
        <Panel title="Documents"><RecordFiles object="referral_out" id={r.id} label={`Referral ${String(r.number)}`} category="referral" emptyText="No documents" /></Panel>
        <Folds><Fold title="Change history" summary="Who changed what, and when"><RecordHistory object="referral_out" id={r.id} /></Fold></Folds>
      </Columns>
      {ask === 'send' && <NewReferralDrawer open draft={r} onClose={close} />}{ask === 'edit' && <RecordForm object="referral_out" open record={r} title="Edit details" onClose={close} onSaved={() => { close(); refresh(); }} />}{ask === 'follow' && <FollowUpDialog referral={r} onClose={close} />}{ask === 'again' && <ReferAgainDialog referral={r} onClose={close} />}
      {ask === 'status' && <StatusDialog referral={r} onClose={close} />}{typeof ask === 'object' && ask && 'suggested' in ask && <StatusDialog referral={r} preset={ask.suggested.status} reason={ask.suggested.reason} onClose={close} />}{typeof ask === 'object' && ask && 'plan' in ask && <PlanDialog ask={ask.plan} object="referral_out" id={r.id} onClose={close} />}
    </Page>
  );
}
