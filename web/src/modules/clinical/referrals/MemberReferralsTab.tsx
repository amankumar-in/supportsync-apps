// The place "Referrals out" of a member (design/member-pages, referrals): first what a screening found and nobody was asked about, then what is open, each with how far it got and its one next
// action, then what the member got. Precedents: the list of cases of Unite Us (state, last update, next step on the row) and the order tracking of a shop (four steps as a line).
import { Button, Skeleton, type MenuProps } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAsked } from '../../../lib/asked';
import { agencyToday, count, formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { PlaceActions, useInPlace } from '../../../platform/Places';
import { whole } from '../../../ui/whole';
import { Icon, type IconName } from '../../../ui/Icon';
import { MoreActions, Nothing } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { diffDays } from '../../calendar/time';
import { inCase, ListCase, useListCase } from '../../members/ListCase';
import { errorText } from '../api';
import { usePickLabel } from '../shared';
import { useMemberReferrals, type From } from './data';
import { NewReferralDrawer, useNeeds } from './NewReferral';
import { PlanDialog } from './PlanContact';
import { FollowUpDialog, ReferAgainDialog, StatusDialog } from './ReferralActions';
import '../../../styles/referrals-member.css';

/** Which referral services help with a need that a social screening found. */
const HELPS: Record<string, string[]> = { food: ['food_assistance', 'medically_tailored_meals'], housing: ['housing_navigation', 'housing_deposits', 'tenancy_services', 'recuperative_care'], transportation: ['transportation'], utilities: ['benefits_enrollment'], safety: ['domestic_violence_services', 'legal_aid'], finance: ['benefits_enrollment'], employment: ['employment'], education: ['education', 'child_care'] };
const SIGN: Record<string, IconName> = { food_assistance: 'heart', medically_tailored_meals: 'heart', housing_navigation: 'home', housing_deposits: 'home', tenancy_services: 'home', transportation: 'car', primary_care: 'clinical', mental_health_services: 'heart', dental: 'clinical', vision: 'view', legal_aid: 'file', employment: 'briefcase' };
const NEED_SIGN: Record<string, IconName> = { food: 'heart', housing: 'home', transportation: 'car', safety: 'shield', employment: 'briefcase' };
type Ask = { do: 'send' | 'follow' | 'answer' | 'plan' | 'again'; r: RecordRow };
const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);

/** How far a referral got, as four steps: the ones behind it, the one it stands at, and what is wrong there. */
interface Far { names: string[]; done: number; now: number | null; look?: 'warn' | 'bad' }
function farOf(r: RecordRow, late: boolean): Far {
  const names = ['Sent', 'Accepted', 'Set up', 'Helped']; const status = String(r.status ?? ''); const loop = String(r.loop_status ?? '');
  if (!r.sent_on) return { names: ['Not sent', ...names.slice(1)], done: 0, now: 0 };
  if (status === 'declined' || loop === 'declined') return { names: ['Sent', 'Declined', 'Set up', 'Helped'], done: 1, now: 1, look: 'bad' };
  if (status === 'service_provided') return { names, done: 4, now: null };
  if (status === 'service_scheduled' || r.first_service_on) return { names, done: 3, now: 3 };
  if (status === 'accepted' || r.accepted_on || loop === 'accepted' || loop === 'outreach_initiated') return { names, done: 2, now: 2 };
  return late ? { names: ['Sent', 'No answer', 'Set up', 'Helped'], done: 1, now: 1, look: 'warn' } : { names: ['Sent', 'Waiting', 'Set up', 'Helped'], done: 1, now: 1 };
}
function Steps({ far }: { far: Far }) {
  return (
    <ol className="rm-steps" aria-label={`Stands at ${far.now === null ? far.names.at(-1) : far.names[far.now]}`}>
      {far.names.map((n, i) => <li key={n} className={i === far.now ? `is-now${far.look ? ` is-${far.look}` : ''}` : i < far.done ? 'is-done' : undefined}>{n}</li>)}
    </ol>
  );
}
const Tile = ({ name }: { name: IconName }) => <span className="rm-tile" aria-hidden><Icon name={name} size={20} /></span>;

export function MemberReferralsTab({ member }: { member?: RecordRow }) {
  const { can, personName, meta } = useMeta(); const placed = useInPlace(); const navigate = useNavigate(); const label = usePickLabel(); const today = agencyToday(); const chosen = useListCase(member?.id); const phone = useSize() === 'phone'; const [creating, stop, create] = useAsked('refer'); const [from, setFrom] = useState<From | null>(null); const [ask, setAsk] = useState<Ask | null>(null); const [old, setOld] = useState(false);
  const see = can('referral_out.view'); const all = useMemberReferrals(see ? member?.id : undefined); const mine = [{ field: 'member_id', op: 'eq' as const, value: member?.id }];
  const shared = useRecords('resource_share', { filters: mine, sort: [{ field: 'shared_at', dir: 'desc' }], pageSize: 50 }, Boolean(member) && can('resource_share.view')).data?.records ?? [];
  const found = useRecords('identified_need', { filters: [...mine, { field: 'status', op: 'not_in', value: ['dismissed'] }], sort: [{ field: 'found_on', dir: 'desc' }], pageSize: 50 }, Boolean(member) && can('identified_need.view')).data?.records;
  const kinds = useNeeds(can('need_category.view') && Boolean(found?.length)).data;
  // An organization's own number, for a referral that names none.
  const orgIds = [...new Set((all.data ?? []).filter((r) => !r.closed_on && !r.contact_phone && r.organization_id).map((r) => String(r.organization_id)))];
  const orgs = useRecords('organization', { filters: [{ field: 'id', op: 'in', value: orgIds }], pageSize: 50 }, orgIds.length > 0 && can('organization.view')).data?.records;
  if (!member) return null; const id = String(member.id); const name = String(member.preferred_name || member.first_name || member._name || 'this member');
  if (!see) return <Nothing title="Your role does not see referrals">An administrator can change that.</Nothing>;

  const rows = (all.data ?? []).filter((r) => inCase(chosen, r as { episode_id?: unknown })); const edit = can('referral_out.edit'); const add = can('referral_out.create'); const directory = can('resource.view');
  const follow = (r: RecordRow) => (r.sent_on && !r.closed_on ? day(r.follow_up_date) : null); const late = (r: RecordRow) => Boolean(follow(r) && follow(r)! < today); const order = (r: RecordRow) => (r.sent_on ? follow(r) ?? '9' : '0');
  const open = rows.filter((r) => !r.closed_on).sort((x, y) => Number(late(y)) - Number(late(x)) || order(x).localeCompare(order(y))); const closed = rows.filter((r) => r.closed_on).sort((x, y) => day(y.closed_on)!.localeCompare(day(x.closed_on)!));
  const helped = closed.filter((r) => r.outcome === 'connected' || r.status === 'service_provided'); const other = closed.filter((r) => !helped.includes(r));
  const service = (r: RecordRow) => label('referral_out_service', r.service); const where = (r: RecordRow) => String(r.organization_name ?? r._labels?.organization_id ?? '') || 'No organization yet'; const plan = (r: RecordRow) => r.plan_tracked === true && !r.authorization_decision_on;
  const start = (f: From | null) => { setFrom(f); create(); };
  const more = (r: RecordRow): NonNullable<MenuProps['items']> => [
    { key: 'o', label: 'Open', onClick: () => void navigate(`/referrals-out/${r.id}`) },
    ...(edit && !r.closed_on && !r.sent_on ? [{ key: 's', label: 'Send', onClick: () => setAsk({ do: 'send', r }) }] : []),
    ...(edit && !r.closed_on && r.sent_on ? [{ key: 'a', label: 'Record the answer', onClick: () => setAsk({ do: plan(r) ? 'plan' : 'answer', r }) }, { key: 'f', label: 'Record a follow-up', onClick: () => setAsk({ do: 'follow', r }) }] : []),
    ...(edit && r.sent_on && add ? [{ key: 'g', label: 'Refer to another organization', onClick: () => setAsk({ do: 'again', r }) }] : []),
  ];

  const row = (r: RecordRow) => {
    const isLate = late(r); const far = farOf(r, isLate); const sent = day(r.sent_on); const f = follow(r);
    const number = String(r.contact_phone ?? orgs?.find((o) => o.id === r.organization_id)?.phone ?? '') || null;
    const word = r.plan_tracked === true ? (r.loop_status ? label('referral_loop_status', r.loop_status) : sent ? 'Waiting for the plan’s decision' : 'Draft') : label('referral_out_status', r.status);
    // A line of its own only where it says more than the four steps above it: never their words again, and nothing that reads as another state than theirs.
    const head = sent && far.look === 'warn' ? `Waiting for ${count(diffDays(sent, today), 'day')}` : sent && ![...far.names, 'Sent', 'Draft', 'Accepted', 'Declined'].some((n) => n.toLowerCase() === String(word).toLowerCase()) ? word : null;
    const owner = r.follow_up_owner_id ? (r.follow_up_owner_id === meta.user.id ? 'you' : personName(String(r.follow_up_owner_id))) : null;
    // The follow-up says whose it is in its first words, and a late one stands in the late color. A date never breaks over two lines.
    const on = (d: string) => formatDate(d).replace(/,\s\d{4}$/, d.slice(0, 4) === today.slice(0, 4) ? '' : '$&').replace(/ /g, '\u00a0');
    const said = [sent && `Sent ${on(sent)}`, r.service_detail && String(r.service_detail)].filter(Boolean).map((s) => String(s).replace(/\.$/, '')).join('. ');
    const follows = !f ? null : isLate ? (owner === 'you' ? `Your follow\u2011up was due ${on(f)}` : `Follow\u2011up was due ${on(f)}${owner ? `, ${owner}` : ''}`) : `${f === today ? 'Follow up today' : `Follow up by ${on(f)}`}${owner && owner !== 'you' ? `, ${owner}` : ''}`;
    const act = !edit ? null : !sent ? <Button onClick={() => setAsk({ do: 'send', r })}>Send</Button> : isLate && !number ? <Button onClick={() => setAsk({ do: 'follow', r })}>Follow up</Button> : null;
    const call = number && sent ? <Button href={`tel:${number.replace(/[^\d+]/g, '')}`} icon={phone ? undefined : <Icon name="phone" />} aria-label={`Call ${where(r)}, ${formatPhone(number)}`}>Call</Button> : null;
    return (
      <li key={r.id} className="rm-row">
        <Link to={`/referrals-out/${r.id}`} className="rm-what"><Tile name={SIGN[String(r.service)] ?? 'referrals'} /><span><b>{service(r)}</b><small>{whole(where(r))}</small></span></Link>
        <div className="rm-far">
          <Steps far={far} />
          {head && <b className={far.look ? `is-${far.look}` : undefined}>{head}</b>}
          {said && <small>{whole(`${said}.`)}</small>}{follows && <small className={isLate ? 'rm-late' : undefined}>{whole(follows)}.</small>}
        </div>
        <div className="rm-do">{act ?? call}<MoreActions label={`More for ${service(r)}`} items={more(r)} /></div>
      </li>
    );
  };
  const outcome = (r: RecordRow) => String(r.outcome_notes ?? '').split('\n')[0] || (r.first_service_on ? `Since ${formatDate(day(r.first_service_on))}` : r.plan_tracked ? label('referral_loop_closure', r.closure_reason) : label('referral_out_outcome', r.outcome));
  const past = (r: RecordRow, good: boolean) => (
    <li key={r.id} className="rm-past">
      <Link to={`/referrals-out/${r.id}`} className="rm-what">{!phone && <Tile name={SIGN[String(r.service)] ?? 'referrals'} />}<span><b>{service(r)}</b><small>{whole(where(r))}</small></span></Link>
      <span className="rm-said"><i className={good ? 'rm-tick' : 'rm-tick is-off'} aria-hidden><Icon name={good ? 'check' : 'close'} /></i><span>{phone && <b>{service(r)}</b>}<small>{whole(outcome(r))}</small></span></span>
      {!phone && <time>{formatDate(day(r.closed_on))}</time>}
      {!phone && <MoreActions label={`More for ${service(r)}`} items={more(r)} />}
    </li>
  );

  // A need stands here until somebody was asked to help with it, whoever that is.
  const needs = [...new Map((found ?? []).filter((n) => inCase(chosen, n as { episode_id?: unknown }) && !rows.some((r) => HELPS[String(n.domain)]?.includes(String(r.service)) && (!r.closed_on || !day(n.found_on) || (day(r.sent_on) ?? '') >= day(n.found_on)!))).map((n) => [String(n.domain), n])).values()];
  const categories = (domain: string) => (kinds ?? []).filter((k) => k.services?.some((s) => HELPS[domain]?.includes(s))).map((k) => k.id);
  const need = (n: RecordRow) => {
    const domain = String(n.domain); const said = n.detail && !/^Need identified/.test(String(n.detail)) ? String(n.detail) : null; const ids = categories(domain); const title = label('social_need_domain', domain);
    const refer = () => start({ service: HELPS[domain]?.[0] ?? null, reason: said, screeningId: n.response_id ? String(n.response_id) : null, episodeId: n.episode_id ? String(n.episode_id) : null });
    const line = [said, n.found_on && `Found ${formatDate(day(n.found_on))}`, 'Nobody has been asked yet'].filter(Boolean).map((s) => String(s).replace(/\.$/, '')).join('. ');
    return (
      <section key={n.id} className="pg-panel rm-card rm-need" aria-label={title}>
        <Tile name={NEED_SIGN[domain] ?? 'flag'} />
        <span className="rm-words">{n.response_id ? <Link to={`/forms/responses/${String(n.response_id)}`}><b>{title}</b></Link> : <b>{title}</b>}<small>{whole(line)}.</small></span>
        <span className="rm-do">
          {directory ? <Button onClick={() => void navigate(`/directory?member=${id}${ids.length ? `&needs=${ids.join(',')}` : ''}`)}>{phone ? 'Find' : 'Find a service'}</Button> : add && <Button onClick={refer}>Refer out</Button>}
          {directory && add && <MoreActions label={`More for ${title}`} items={[{ key: 'r', label: 'Refer out', onClick: refer }]} />}
        </span>
      </section>
    );
  };

  // Nothing was sent, found or shared: the one button then stands in the middle and not a second time beside the title.
  const none = !all.isLoading && !all.error && !rows.length && !needs.length && !shared.length;
  const tools = <>
    {add && !none && <Button type="primary" icon={<Icon name="plus" />} onClick={() => start(null)}>{phone ? 'Refer' : 'New referral'}</Button>}
    {directory && !needs.length && <MoreActions label="More for referrals" items={[{ key: 'd', label: 'Find a service', onClick: () => void navigate(`/directory?member=${id}`) }]} />}
  </>;
  const folded = other.length + shared.length;
  return (
    <div className="plc-stack rm">
      {placed ? <PlaceActions>{tools}</PlaceActions> : <div className="rm-do">{tools}</div>}
      <ListCase memberId={id} />
      {needs.map(need)}
      {all.isLoading ? <section className="pg-panel rm-card"><Skeleton active paragraph={{ rows: 5 }} /></section>
        : all.error ? <section className="pg-panel rm-card"><Nothing title="The referrals could not be loaded" action={<Button onClick={() => void all.refetch()}>Try again</Button>}>{errorText(all.error)}</Nothing></section>
          : none ? <section className="pg-panel rm-card"><Nothing sign="referrals" title="No referrals yet" action={add && <Button onClick={() => start(null)}>New referral</Button>}>Ask another organization for food, housing, a ride or a doctor.</Nothing></section>
            : open.length > 0 && <section className="pg-panel rm-card"><h3>Open</h3><ul>{open.map(row)}</ul></section>}
      {helped.length > 0 && <section className="pg-panel rm-card"><h3>{name} got help</h3><ul>{helped.map((r) => past(r, true))}</ul></section>}
      {folded > 0 && <section className="pg-panel rm-card">
        <button type="button" className="rm-fold" aria-expanded={old} onClick={() => setOld(!old)}><span>{other.length ? 'Closed without help' : 'Given to the member'}</span><b>{other.length || shared.length}</b><Icon name={old ? 'up' : 'down'} /></button>
        {old && <ul>
          {other.map((r) => past(r, false))}
          {shared.map((s) => <li key={s.id} className="rm-past"><Link to={`/directory/shared/${s.id}`} className="rm-what"><Tile name="send" /><span><b>{String(s.summary ?? 'Services')}</b><small>{['Given to the member', label('resource_share_method', s.method).toLowerCase(), s._labels?.shared_by, formatDate(s.shared_at)].filter(Boolean).join(', ')}</small></span></Link></li>)}
        </ul>}
      </section>}
      {creating && add && <NewReferralDrawer open from={from} onClose={() => { stop(); setFrom(null); }} member={{ id, name: [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') || String(member._name ?? '') }} />}
      {ask?.do === 'send' && <NewReferralDrawer open draft={ask.r} onClose={() => setAsk(null)} />}{ask?.do === 'follow' && <FollowUpDialog referral={ask.r} onClose={() => setAsk(null)} />}{ask?.do === 'answer' && <StatusDialog referral={ask.r} onClose={() => setAsk(null)} />}
      {ask?.do === 'plan' && <PlanDialog ask="answer" object="referral_out" id={ask.r.id} onClose={() => setAsk(null)} />}{ask?.do === 'again' && <ReferAgainDialog referral={ask.r} onClose={() => setAsk(null)} />}
    </div>
  );
}
