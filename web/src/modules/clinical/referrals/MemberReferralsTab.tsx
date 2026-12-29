// The place "Referrals out" of a member: what they were sent for and what became of it. Open ones first, each with how it stands, until when somebody follows up, and its one next action;
// then needs that a screening found and nobody was asked to help with; then what is closed and what was shared. Precedents, looked at on Mobbin on 2026-12-28: the list of cases of Unite Us
// (state, last update, next step on the row), Navan's trips (the next one on the tint, the past ones folded).
import { Button, Skeleton } from 'antd';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAsked } from '../../../lib/asked';
import { agencyToday, count, dueWords, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { PlaceActions, useInPlace } from '../../../platform/Places';
import { Band, Rows, type RowItem } from '../../../ui/Cards';
import { Icon, type IconName } from '../../../ui/Icon';
import { MoreActions, Nothing, Panel } from '../../../ui/Page';
import { inCase, ListCase, useListCase } from '../../members/ListCase';
import { errorText } from '../api';
import { usePickLabel } from '../shared';
import { useMemberReferrals, useWorklist, type From } from './data';
import { NewReferralDrawer, useNeeds } from './NewReferral';
import { PlanDialog } from './PlanContact';
import { FollowUpDialog, ReferAgainDialog, StatusDialog } from './ReferralActions';
import { StateTag } from './ReferralViews';
import '../../../styles/member-contact.css';

/** Which referral services help with a need that a social screening found. */
const HELPS: Record<string, string[]> = { food: ['food_assistance', 'medically_tailored_meals'], housing: ['housing_navigation', 'housing_deposits', 'tenancy_services', 'recuperative_care'], transportation: ['transportation'], utilities: ['benefits_enrollment'], safety: ['domestic_violence_services', 'legal_aid'], finance: ['benefits_enrollment'], employment: ['employment'], education: ['education', 'child_care'] };
const SIGN: Record<string, IconName> = { food_assistance: 'heart', medically_tailored_meals: 'heart', housing_navigation: 'visit', housing_deposits: 'visit', tenancy_services: 'visit', transportation: 'car', primary_care: 'clinical', mental_health_services: 'heart', dental: 'clinical', vision: 'view', legal_aid: 'file', employment: 'briefcase' };
type Ask = { do: 'send' | 'follow' | 'answer' | 'plan' | 'again'; r: RecordRow };

export function MemberReferralsTab({ member }: { member?: RecordRow }) {
  const { can, personName, meta } = useMeta(); const placed = useInPlace(); const navigate = useNavigate(); const label = usePickLabel(); const today = agencyToday(); const chosen = useListCase(member?.id); const [creating, stop, create] = useAsked('refer'); const [from, setFrom] = useState<From | null>(null); const [ask, setAsk] = useState<Ask | null>(null); const [old, setOld] = useState(false);
  const see = can('referral_out.view'); const all = useMemberReferrals(see ? member?.id : undefined); const work = useWorklist({ memberId: member?.id }); const mine = [{ field: 'member_id', op: 'eq' as const, value: member?.id }];
  const shared = useRecords('resource_share', { filters: mine, sort: [{ field: 'shared_at', dir: 'desc' }], pageSize: 50 }, Boolean(member) && can('resource_share.view')).data?.records ?? [];
  const found = useRecords('identified_need', { filters: [...mine, { field: 'status', op: 'not_in', value: ['dismissed'] }], sort: [{ field: 'found_on', dir: 'desc' }], pageSize: 50 }, Boolean(member) && can('identified_need.view')).data?.records;
  const kinds = useNeeds(can('need_category.view') && Boolean(found?.length)).data; const aging = useMemo(() => new Map((work.data?.referrals ?? []).map((r) => [r.id, r.aging])), [work.data]);
  if (!member) return null; const id = String(member.id); const name = String(member.preferred_name || member.first_name || member._name || 'this member');
  if (!see) return <Nothing title="Your role does not see referrals">An administrator can change that.</Nothing>;

  const day = (v: unknown) => (v ? String(v).slice(0, 10) : null); const rows = (all.data ?? []).filter((r) => inCase(chosen, r as { episode_id?: unknown })); const edit = can('referral_out.edit'); const add = can('referral_out.create'); const directory = can('resource.view');
  const follow = (r: RecordRow) => (r.sent_on && !r.closed_on ? day(r.follow_up_date) : null); const late = (r: RecordRow) => Boolean(follow(r) && follow(r)! < today); const order = (r: RecordRow) => (r.sent_on ? follow(r) ?? '9' : '0');
  const open = rows.filter((r) => !r.closed_on).sort((x, y) => Number(late(y)) - Number(late(x)) || order(x).localeCompare(order(y))); const closed = rows.filter((r) => r.closed_on).sort((x, y) => day(y.closed_on)!.localeCompare(day(x.closed_on)!));
  const service = (r: RecordRow) => label('referral_out_service', r.service); const where = (r: RecordRow) => String(r.organization_name ?? r._labels?.organization_id ?? '') || 'No organization yet'; const plan = (r: RecordRow) => r.plan_tracked === true && !r.authorization_decision_on;
  const lead = edit ? open.find(late) : undefined; const start = (f: From | null) => { setFrom(f); create(); };
  // The one next action of a referral, and what else can be done with it.
  const next = (r: RecordRow): { words: string; ask: Ask } => (!r.sent_on ? { words: 'Send', ask: { do: 'send', r } } : late(r) ? { words: 'Follow up', ask: { do: 'follow', r } } : { words: 'Record the answer', ask: { do: plan(r) ? 'plan' : 'answer', r } });
  const row = (r: RecordRow): RowItem => {
    const n = next(r); const f = follow(r); const due = f ? dueWords(f, today) : null; const old = aging.get(r.id); const owner = r.follow_up_owner_id ? (r.follow_up_owner_id === meta.user.id ? 'you' : personName(String(r.follow_up_owner_id))) : null;
    return {
      key: r.id, icon: SIGN[String(r.service)] ?? 'referrals', next: r === lead, title: <>{service(r)}, {where(r)} <StateTag r={r} /></>, to: `/referrals-out/${r.id}`,
      note: <><span>{r.sent_on ? [`Sent ${formatDate(day(r.sent_on))}`, old?.stale && `no news for ${count(old.daysSinceUpdate, 'day')}`].filter(Boolean).join(', ') : 'Not sent yet'}{r.service_detail ? `, ${String(r.service_detail)}` : ''}</span>{due && <span className={due.look === 'is-late' ? 'mc-late' : undefined}>{due.look === 'is-late' ? `Follow-up was due ${formatDate(f)}` : `Follow up ${due.look === 'is-today' ? 'today' : `by ${formatDate(f)}`}`}{owner ? `, ${owner}` : ''}</span>}</>,
      actions: edit ? <>{r !== lead && <Button size="small" onClick={() => setAsk(n.ask)}>{n.words}</Button>}<MoreActions label={`More for ${service(r)}`} items={[
        { key: 'o', label: 'Open', onClick: () => void navigate(`/referrals-out/${r.id}`) }, ...(r.sent_on && n.ask.do !== 'follow' ? [{ key: 'f', label: 'Record a follow-up', onClick: () => setAsk({ do: 'follow', r }) }] : []), ...(r.sent_on && n.ask.do === 'follow' ? [{ key: 'a', label: 'Record the answer', onClick: () => setAsk({ do: plan(r) ? 'plan' : 'answer', r }) }] : []),
        ...(r.sent_on && add ? [{ key: 'g', label: 'Refer to another organization', onClick: () => setAsk({ do: 'again', r }) }] : []),
      ]} /></> : undefined,
    };
  };
  // A need stands here until somebody was asked to help with it, whoever that is.
  const needs = [...new Map((found ?? []).filter((n) => inCase(chosen, n as { episode_id?: unknown }) && !rows.some((r) => HELPS[String(n.domain)]?.includes(String(r.service)) && (!r.closed_on || !day(n.found_on) || (day(r.sent_on) ?? '') >= day(n.found_on)!))).map((n) => [String(n.domain), n])).values()];
  const categories = (domain: string) => (kinds ?? []).filter((k) => k.services?.some((s) => HELPS[domain]?.includes(s))).map((k) => k.id);
  const need = (n: RecordRow): RowItem => {
    const domain = String(n.domain); const said = n.detail && !/^Need identified/.test(String(n.detail)) ? String(n.detail) : null; const ids = categories(domain); const refer = () => start({ service: HELPS[domain]?.[0] ?? null, reason: said, screeningId: n.response_id ? String(n.response_id) : null, episodeId: n.episode_id ? String(n.episode_id) : null }); const find = `/directory?member=${id}${ids.length ? `&needs=${ids.join(',')}` : ''}`;
    return { key: n.id, icon: 'flag', tone: 'warn', title: label('social_need_domain', domain), note: [said, `Found${n.found_on ? ` ${formatDate(day(n.found_on))}` : ''}${n.found_by ? ` in ${String(n.found_by).replace(/ FR-\d+$/, '')}` : ''}`].filter(Boolean).map((s) => String(s).replace(/\.$/, '')).join('. '), to: n.response_id ? `/forms/responses/${String(n.response_id)}` : undefined,
      actions: <>{directory ? <Link to={find}><Button size="small">Find a service</Button></Link> : add && <Button size="small" onClick={refer}>Refer out</Button>}{directory && add && <MoreActions label={`More for ${label('social_need_domain', domain)}`} items={[{ key: 'r', label: 'Refer out', onClick: refer }]} />}</> };
  };
  // Nothing was sent, found or shared: the one button then stands in the middle and not a second time beside the title.
  const none = !all.isLoading && !all.error && !rows.length && !needs.length && !shared.length;
  const tools = <>{directory && <Link to={`/directory?member=${id}`}><Button icon={<Icon name="search" />}>Find a service</Button></Link>}{add && !none && <Button type={lead ? 'default' : 'primary'} icon={<Icon name="referrals" />} onClick={() => start(null)}>Refer out</Button>}</>;
  return (
    <div className="plc-stack mc-place">
      {placed ? <PlaceActions>{tools}</PlaceActions> : <div className="mc-tools">{tools}</div>}
      <ListCase memberId={id} />
      {lead && <Band mark={<Icon name="late" size={24} />} title={`Ask ${where(lead)} what became of it`} actions={<Button type="primary" onClick={() => setAsk({ do: 'follow', r: lead })}>Record follow-up</Button>}><span className="is-late">The follow-up was due {formatDate(follow(lead))}.</span> {service(lead)} for {name}, sent {formatDate(day(lead.sent_on))}.</Band>}
      {all.isLoading ? <Panel><Skeleton active paragraph={{ rows: 5 }} /></Panel>
        : all.error ? <Panel><Nothing title="The referrals could not be loaded" action={<Button onClick={() => void all.refetch()}>Try again</Button>}>{errorText(all.error)}</Nothing></Panel>
          : !open.length && needs.length > 0 ? null : open.length > 0 ? <Panel title="Open" count={open.length}><Rows items={open.map(row)} /></Panel>
            : none ? <Panel><Nothing sign="referrals" title="No referrals yet" action={add && <Button onClick={() => start(null)}>Refer out</Button>}>Ask another organization for food, housing, a ride or a doctor.</Nothing></Panel>
              : <Panel><Nothing title="No open referral" /></Panel>}
      {needs.length > 0 && <Panel title="Found, and nobody asked yet" count={needs.length}><Rows items={needs.map(need)} /></Panel>}
      {(closed.length > 0 || shared.length > 0) && <Panel>
        {closed.length > 0 && <button type="button" className="cd-row mc-fold" aria-expanded={old} onClick={() => setOld(!old)}><span className="cd-sign"><Icon name="check" size={20} /></span><span className="cd-row-words"><b>Closed</b><small>{closed.slice(0, 3).map((r) => service(r)).join(', ')}</small></span><span className="cd-row-end">{closed.length}</span><Icon name={old ? 'up' : 'down'} size={16} className="cd-go" /></button>}
        {old && <Rows label="Closed referrals" items={closed.map((r) => ({ key: r.id, day: day(r.closed_on)!, past: true, title: <>{service(r)}, {where(r)}</>, note: (r.plan_tracked ? label('referral_loop_closure', r.closure_reason) : label('referral_out_outcome', r.outcome)) || undefined, end: <StateTag r={r} />, to: `/referrals-out/${r.id}` }))} />}
        {shared.length > 0 && <Rows label="Shared with the member" items={shared.map((s) => ({ key: s.id, icon: 'send', tone: 'none', title: String(s.summary ?? 'Services'), note: ['Given to the member', label('resource_share_method', s.method).toLowerCase(), s._labels?.shared_by].filter(Boolean).join(', '), end: formatDate(s.shared_at), to: `/directory/shared/${s.id}` }))} />}
      </Panel>}
      {creating && add && <NewReferralDrawer open from={from} onClose={() => { stop(); setFrom(null); }} member={{ id, name: [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') || String(member._name ?? '') }} />}
      {ask?.do === 'send' && <NewReferralDrawer open draft={ask.r} onClose={() => setAsk(null)} />}{ask?.do === 'follow' && <FollowUpDialog referral={ask.r} onClose={() => setAsk(null)} />}{ask?.do === 'answer' && <StatusDialog referral={ask.r} onClose={() => setAsk(null)} />}
      {ask?.do === 'plan' && <PlanDialog ask="answer" object="referral_out" id={ask.r.id} onClose={() => setAsk(null)} />}{ask?.do === 'again' && <ReferAgainDialog referral={ask.r} onClose={() => setAsk(null)} />}
    </div>
  );
}
