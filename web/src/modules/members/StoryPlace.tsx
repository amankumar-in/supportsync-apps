// "Case and history" of a member: where the case stands, what happened, the few facts about the case and the records the agency keeps. All dates with their rules, the core services and the papers stand on
// "All details of the case"; the whole timeline with its search on its own page. Drawn in design/member-pages; precedents on Mobbin: the timeline of an order in Shopify, the stages of a deal in Attio.
import { useInfiniteQuery } from '@tanstack/react-query';
import { Button, Dropdown, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, count, formatDate, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { recordPath } from '../../platform/FieldValue';
import { PlaceActions, useParts } from '../../platform/Places';
import { Band } from '../../ui/Cards';
import { Icon, type IconName } from '../../ui/Icon';
import { MoreActions, Nothing, Panel } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { AssignDialog } from './AssignDialog';
import { useCase, type Overview } from './case';
import { CaseChoice } from './CaseChoice';
import { OpenCase } from './OpenCase';
import { FactList } from './Reach';
import { ICON, said, turn, type Entry } from './TimelineTab';
import '../../styles/story-member.css';

const thisYear = () => agencyToday().slice(0, 4);
const day = (d: string) => formatDate(d).replace(new RegExp(`, ${thisYear()}$`), '');

/** The newest referral of the member, with who sent it. */
function useReferral(memberId: string) {
  const { can, option } = useMeta(); const ref = useRecords('referral', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'referral_date', dir: 'desc' }], pageSize: 1 }, can('referral.view')).data?.records[0];
  const from = ref ? String(ref._labels?.source_organization_id ?? ref.referrer_name ?? (ref.origin ? option('referral_origin', ref.origin)?.label ?? '' : '')) : '';
  const on = ref ? String(ref.referral_date ?? ref.received_at ?? '') : '';
  return { ref, from, on: on ? day(on) : '' };
}

/** The program, who leads, and the stages of the case with what is on file under each. */
function CaseCard({ member, d }: { member: RecordRow; d: Overview }) {
  const { can, personName, meta: { user } } = useMeta(); const phone = useSize() === 'phone'; const [handing, setHanding] = useState(false); const ep = d.episode!; const referral = useReferral(String(member.id));
  const program = d.cases.find((c) => c.id === ep.id)?.program ?? 'Case'; const stages = d.stages.filter((s) => s.key !== 'closing' || s.state === 'current'); const current = d.stages.find((s) => s.state === 'current'); const at = current ? stages.findIndex((s) => s.key === current.key) : stages.length;
  const lead = ep.care_manager_id ? personName(ep.care_manager_id) : null;
  const stands = [ep.enrolled_on && ['enrolled', 'closing'].includes(ep.stage) ? `Enrolled since ${day(ep.enrolled_on)}.` : current ? `${current.label}.` : 'Closed.', lead ? (lead === user.name ? 'You lead the case.' : `${lead} leads the case.`) : 'Nobody leads the case yet.'].join(' ');
  const referred = ep.key_dates?.find((k) => /referral/i.test(k.label))?.on;
  const under = (key: string): string => {
    if (key === 'referral') return [referral.on || (referred ? day(referred) : ''), referral.from && `by ${referral.from}`].filter(Boolean).join(', ');
    if (key === 'outreach') return ep.outreach_attempts > 0 ? count(ep.outreach_attempts, 'try', 'tries') : '';
    if (key === 'enrolled' && ep.enrolled_on) { const n = Math.round((Date.parse(d.today) - Date.parse(ep.enrolled_on.slice(0, 10))) / 86_400_000); return current?.key === 'enrolled' && n >= 0 ? `${count(n, 'day')} so far` : `Since ${day(ep.enrolled_on)}`; }
    return '';
  };
  const late = [!ep.assessment_done && ep.assessment_due && ep.assessment_due < d.today && ['assessments', `Assessment was due ${day(ep.assessment_due)}`], !ep.care_plan_done && ep.care_plan_due && ep.care_plan_due < d.today && ['care-plan', `Care plan was due ${day(ep.care_plan_due)}`]].filter(Boolean) as Array<[string, string]>;
  return (
    <section className="pg-panel sm-case" aria-label="Case">
      <div className="sm-head">
        <div><h2>{program}</h2><p>{stands}</p></div>
        {can('episode.edit') && ep.stage !== 'closed' && <Button onClick={() => setHanding(true)}>Hand over</Button>}
      </div>
      <ol className="sm-steps" aria-label="Where the case stands">
        {stages.map((s, i) => { const state = i < at ? 'done' : i === at ? 'current' : 'todo'; const note = phone ? '' : under(s.key); return (
          <li key={s.key} className={`is-${state}`} aria-current={state === 'current' ? 'step' : undefined}><span className="sm-dot" aria-hidden>{state === 'done' && <Icon name="check" size={12} />}</span><b>{s.key === 'referral' ? 'Referred' : s.label}</b>{note && <small>{note}</small>}</li>
        ); })}
      </ol>
      {late.map(([place, words]) => <Link key={place} className="sm-late" to={`?tab=${place}`}>{words}</Link>)}
      {handing && <AssignDialog episodeId={String(ep.id)} member={d.member.name} onClose={() => setHanding(false)} />}
    </section>
  );
}

/** What happened, by month: what matters, or every change. */
function History({ member }: { member: RecordRow }) {
  const phone = useSize() === 'phone'; const [all, setAll] = useState(false); const [shown, setShown] = useState(8); const full = useParts().find((p) => p.key === 'timeline');
  const referral = useReferral(String(member.id));
  const q = useInfiniteQuery({
    queryKey: ['member-timeline', member.id, 'story', all], initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<{ entries: Entry[]; more: boolean }>(`/api/members/${member.id}/timeline?${new URLSearchParams({ ...(all ? {} : { told: '1' }), ...(pageParam ? { before: pageParam } : {}) })}`),
    getNextPageParam: (last) => (last.more ? last.entries.filter((e) => e.object !== 'message').at(-1)?.at ?? null : null),
  });
  const seen = new Set<string>();
  const told = (q.data?.pages ?? []).flatMap((p) => p.entries).map((e) => ({ e, words: all ? said(e) : turn(e, e.recordId === referral.ref?.id ? referral.from : undefined) })).filter((x) => { if (!x.words) return false; if (all) return true; const key = `${x.e.recordId}${x.words}`; if (seen.has(key)) return false; seen.add(key); return true; });
  const months = told.slice(0, shown).reduce<Array<{ title: string; of: typeof told }>>((list, x) => { const at = zoned(x.e.at); const title = at.format(at.format('YYYY') === thisYear() ? 'MMMM' : 'MMMM YYYY'); const last = list.at(-1); if (last?.title === title) last.of.push(x); else list.push({ title, of: [x] }); return list; }, []);
  const views = [{ key: 'important', label: 'Important' }, { key: 'everything', label: 'Everything' }]; const picked = all ? 'everything' : 'important';
  return (
    <section className="pg-panel sm-history" aria-label="History">
      <div className="sm-tools">
        <h2>History</h2>
        {phone
          ? <Dropdown trigger={['click']} placement="bottomRight" menu={{ selectable: true, selectedKeys: [picked], items: [...views, ...(full ? [{ type: 'divider' as const }, { key: 'find', label: <Link to={full.to}>Search and filter</Link> }] : [])], onClick: ({ key }) => { if (key !== 'find') { setAll(key === 'everything'); setShown(8); } } }}><Button type="text" className="sm-view">{all ? 'Everything' : 'Important'}<Icon name="down" /></Button></Dropdown>
          : <div className="sm-views" role="group" aria-label="What the history shows">{views.map((v) => <button key={v.key} type="button" aria-pressed={picked === v.key} onClick={() => { setAll(v.key === 'everything'); setShown(8); }}>{v.label}</button>)}</div>}
      </div>
      {q.isPending ? <Skeleton active paragraph={{ rows: 5 }} /> : q.error ? <Nothing title="The history could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : !told.length ? <p className="sm-none">{all ? 'Nothing happened yet.' : 'Nothing important yet.'}</p> : months.map((m) => (
        <section key={m.title}>
          <h3>{m.title}</h3>
          <ol className="sm-line">{m.of.map(({ e, words }) => {
            const to = e.object !== 'message' && e.object !== 'member' ? recordPath(e.object, e.recordId) : undefined; const note = [all ? e.summary : null, e.reason, e.userName].filter(Boolean).join('. ').replace(/\.\. /g, '. ').replace(/(Trace number: )?\b[A-Z]{2,4}-\d{3,}\b,? ?/g, '');
            const row = <><span className="sm-sign"><Icon name={(ICON[e.object] ?? 'file') as IconName} size={20} /></span><span className="sm-words"><b>{words}</b>{note && <small>{note}</small>}</span><time>{zoned(e.at).format('MMM D')}</time></>;
            return <li key={e.id}>{to ? <Link to={to}>{row}</Link> : <div>{row}</div>}</li>;
          })}</ol>
        </section>
      ))}
      <div className="sm-foot">
        {(told.length > shown || q.hasNextPage) && <Button loading={q.isFetchingNextPage} onClick={() => { setShown(shown + 20); if (told.length <= shown + 20 && q.hasNextPage) void q.fetchNextPage(); }}>Show earlier</Button>}
        {!phone && full && <Link to={full.to}>Search and filter</Link>}
      </div>
    </section>
  );
}

function AboutCase({ member, d }: { member: RecordRow; d: Overview }) {
  const { personName, can } = useMeta(); const ep = d.episode!; const parts = useParts(); const cases = parts.find((p) => p.key === 'rel-episode-member_id'); const details = parts.find((p) => p.key === 'case-details'); const { ref } = useReferral(String(member.id)); const others = d.cases.length - 1;
  return (
    <Panel title="Case" extra={can('episode.edit') && details && <Link to={`${details.to}&case-edit=1`}>Edit</Link>}>
      <FactList of={[
        Boolean(ref?.reason) && ['Reason', String(ref!.reason)],
        ['Backup', ep.backup_care_manager_id ? personName(ep.backup_care_manager_id) : 'Nobody yet'],
        Boolean(ep.supervisor_id) && ['Supervisor', personName(ep.supervisor_id!)],
        ['Earlier cases', others > 0 && cases ? <Link key="all" to={cases.to}>{others}</Link> : others > 0 ? others : 'None'],
      ]} />
    </Panel>
  );
}

/** What the agency has to be able to show: each opens alone. */
const KEEPING: Array<[key: string, icon: IconName, words?: string]> = [['case-workflow', 'numbers', 'Stages and tasks of the case'], ['rel-referral-member_id', 'inbox', 'Incoming referral'], ['compliance', 'warning'], ['history', 'edit', 'Changes to this record'], ['openings', 'view', 'Who opened this record'], ['activity', 'chat'], ['foster', 'home']];
function Records({ member }: { member: RecordRow }) {
  const parts = useParts(); const { from, on } = useReferral(String(member.id));
  const items = KEEPING.flatMap(([key, icon, words]) => { const p = parts.find((x) => x.key === key); return p ? [{ key, icon, to: p.to, title: words ?? p.label, note: key === 'rel-referral-member_id' ? [from, on].filter(Boolean).join(', ') : '' }] : []; });
  return items.length ? (
    <Panel title="Records">
      <ul className="sm-records">{items.map((x) => <li key={x.key}><Link to={x.to}><Icon name={x.icon} size={20} /><span className="sm-words"><b>{x.title}</b>{x.note && <small>{x.note}</small>}</span><Icon name="right" /></Link></li>)}</ul>
    </Panel>
  ) : null;
}

export function StoryPlace({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const q = useCase(member.id); const d = q.data; const ep = d?.episode; const parts = useParts(); const details = parts.find((p) => p.key === 'case-details'); const cases = parts.find((p) => p.key === 'rel-episode-member_id');
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (q.error || !d) return <Panel><Nothing title="The case could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Panel>;
  const open = ep && ['referral', 'outreach', 'enrolled'].includes(ep.stage) && can('episode.edit');
  const more = [
    ...(details ? [{ key: 'details', label: <Link to={details.to}>All details of the case</Link> }] : []),
    ...(cases ? [{ key: 'cases', label: <Link to={cases.to}>All cases</Link> }] : []),
    ...(open ? [{ key: 'close', label: <Link to={`/closing/${ep.id}`}>Close case</Link> }] : []),
  ];
  return (
    <div className="sm-page">
      <PlaceActions>{more.length > 0 && <MoreActions items={more} label="More actions for the case" />}</PlaceActions>
      {d.cases.length > 1 && ep && <CaseChoice cases={d.cases} value={ep.id} />}
      {ep?.stage === 'closing' && <Band mark={<Icon name="flag" size={24} />} title="This case is being closed" actions={can('episode.edit') ? <Link to={`/closing/${ep.id}`}><Button type="primary">Continue closing</Button></Link> : undefined}>The steps you finished are saved.</Band>}
      <div className="sm">
        <div className="sm-main">{ep ? <CaseCard member={member} d={d} /> : <Panel title="No open case"><p className="sm-none">A case opens when a referral is accepted.</p>{(can('referral.view') || can('episode.create')) && <div className="mb-acts"><OpenCase member={member} second /></div>}</Panel>}<History member={member} /></div>
        <aside className="sm-side" aria-label="About the case">{ep && <AboutCase member={member} d={d} />}<Records member={member} /></aside>
      </div>
    </div>
  );
}
