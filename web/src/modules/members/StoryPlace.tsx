// "Case and history" of a member: where the case stands with the days that count now, what happened last, and the few facts about the case. All dates with their rules, the core services and the papers
// stand on "All details of the case"; the whole timeline with its search is under "See all". Drawn and agreed on 2026-12-28; precedent on Mobbin: the timeline of an order in Shopify.

import { Button, Skeleton } from 'antd';
import { Link } from 'react-router';
import { agencyToday, count, dueWords, formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { useParts } from '../../platform/Places';
import { Band, Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Nothing, Panel, Stages } from '../../ui/Page';
import { useCaseWork } from '../programs/case/data';
import { useCase, type Overview } from './case';
import { CaseChoice } from './CaseChoice';
import { OpenCase } from './OpenCase';
import { usePath } from './places';
import { FactList } from './Reach';
import { LastEvents } from './TimelineTab';

const day = (d: string) => formatDate(d).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');

/** The contacts of this month against what the agency asks for. What is still missing comes first, with the last day of the month; the next one only when the month is done. */
function useContacts(d: Overview): [string, string?] {
  const ep = d.episode!; const work = useCaseWork(ep.id); const c = work.data?.program?.contacts; const now = c?.months.at(-1); const next = ep.next_contact_due ? `Next one by ${day(ep.next_contact_due)}` : undefined;
  if (work.isLoading) return ['…'];
  if (!c || !now) return [ep.next_contact_due ? `By ${day(ep.next_contact_due)}` : 'None planned', ep.last_contact_on ? `Last on ${day(ep.last_contact_on)}` : undefined];
  const left = c.least - now.n; const [y, m] = d.today.split('-').map(Number); const end = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
  return left > 0 ? [`${count(left, 'contact')} missing by ${day(end)}`, `${now.n} of ${c.least} made this month`] : [`${now.n} of ${c.least} made this month`, next];
}

function Now({ member, d }: { member: RecordRow; d: Overview }) {
  const ep = d.episode!; const id = String(member.id); const program = d.cases.find((c) => c.id === ep.id)?.program ?? 'The case'; const at = d.stages.findIndex((s) => s.state === 'current'); const contacts = useContacts(d); const { service } = d.authorizations; const path = usePath(id);
  const on = (key: string) => (key === 'enrolled' && ep.enrolled_on ? `Since ${day(ep.enrolled_on)}` : key === 'referral' ? (ep.key_dates ?? []).find((k) => /referral/i.test(k.label))?.on : undefined); const note = (key: string) => { const v = on(key); return v && /^\d{4}-/.test(v) ? day(v) : v; };
  const go = (words: string, place: Parameters<typeof memberAddress>[1]) => <Link to={memberAddress(id, place)}>{words}</Link>; const late = (due: string | null) => Boolean(due && due < d.today); const said = (due: string | null) => (due ? dueWords(due, d.today).words.replace(/^Today$/, 'today').replace(/^(?!Late|today)/, 'Due ').replace(/^today$/, 'Due today') : 'No day set');
  const step = (key: string) => { const n = path.find((p) => p.key === key)?.note; return typeof n === 'string' && !/^(Due|Was due|Late)/.test(n) ? n : undefined; };
  return (
    <Panel title={program}>
      <Stages label="Where the case stands" at={at < 0 ? d.stages.length : at} items={d.stages.map((s) => ({ key: s.key, label: s.label, note: note(s.key) }))} />
      <FactList of={[
        ['enrolled'].includes(ep.stage) && ['Contacts', go(contacts[0], 'calls'), contacts[1]],
        ep.stage === 'outreach' && ['Tries', go(`${ep.outreach_attempts}${ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''} made`, 'calls'), ep.outreach_period ? `Until ${day(ep.outreach_period.ends)}` : undefined],
        ep.assessment_done ? ['Assessment', go(`Done ${day(ep.assessment_done)}`, 'assessments')] : ep.assessment_due ? ['Assessment', go(said(ep.assessment_due), 'assessments'), step('assessed'), late(ep.assessment_due) ? 'is-late' : undefined] : null,
        ep.care_plan_done ? ['Care plan', go(`Approved ${day(ep.care_plan_done)}`, 'care-plan')] : ep.care_plan_due ? ['Care plan', go(said(ep.care_plan_due), 'care-plan'), step('planned'), late(ep.care_plan_due) ? 'is-late' : undefined] : null,
        ['Authorization', go(service?.end_date ? `Until ${day(service.end_date)}` : service ? 'No end date' : 'None on file', 'authorization'), service?.units_authorized ? `${service.units_used ?? 0} of ${service.units_authorized} units used` : undefined],
      ]} />
    </Panel>
  );
}

function AboutCase({ member, d }: { member: RecordRow; d: Overview }) {
  const { personName, can, option } = useMeta(); const ep = d.episode!; const id = String(member.id); const parts = useParts(); const part = (k: string) => parts.find((p) => p.key === k); const ref = useRecords('referral', { filters: [{ field: 'member_id', op: 'eq', value: id }], sort: [{ field: 'referral_date', dir: 'desc' }], pageSize: 1 }, can('referral.view')).data?.records[0]; const from = ref?._labels?.source_organization_id ?? ref?.referrer_name ?? (ref?.origin ? option('referral_origin', ref.origin)?.label : null);
  const others = d.cases.length - 1; const cases = part('rel-episode-member_id'); const referrals = part('rel-referral-member_id'); const details = part('case-details'); const open = ['referral', 'outreach', 'enrolled'].includes(ep.stage) && can('episode.edit');
  return (
    <Panel title="About the case" extra={can('episode.edit') && details && <Link to={`${details.to}&case-edit=1`}>Edit</Link>}>
      <FactList of={[
        ['Care manager', <Link key="cm" to={memberAddress(id, 'person')}>{ep.care_manager_id ? personName(ep.care_manager_id) : 'Nobody yet'}</Link>], (Boolean(from) || Boolean(referrals)) && ['Referred by', referrals ? <Link key="ref" to={referrals.to}>{String(from ?? 'Not said')}</Link> : String(from)], ['Case no.', ep.number],
        ['Earlier cases', others > 0 && cases ? <Link key="all" to={cases.to}>{others}</Link> : cases ? <Link key="all" to={cases.to}>None</Link> : 'None'],
      ]} />
      <div className="mb-acts">{details && <Link to={details.to}><Button>Show all details</Button></Link>}{open && <Link to={`/closing/${ep.id}`}><Button>Close case</Button></Link>}</div>
    </Panel>
  );
}

/** What the agency has to be able to show: each opens alone. */
const KEEPING: Array<[string, string?]> = [['foster'], ['compliance'], ['activity', 'What colleagues wrote about this record'], ['case-workflow', 'The steps your agency set up'], ['history', 'What was changed, when and by whom'], ['openings', 'Every person and the day']];
function Keeping() {
  const parts = useParts(); const items = KEEPING.map(([key, note]): RowItem | null => { const p = parts.find((x) => x.key === key); return p ? { key, title: p.label, note, to: p.to } : null; }).filter((x): x is RowItem => Boolean(x));
  return items.length ? <Panel title="Record keeping"><Rows label="Record keeping" items={items} /></Panel> : null;
}

export function StoryPlace({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const q = useCase(member.id); const d = q.data; const ep = d?.episode; const all = useParts().find((p) => p.key === 'timeline');
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (q.error || !d) return <Panel><Nothing title="The case could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Panel>;
  const history = <Panel title="History" extra={all && <Link to={all.to}>See all</Link>}><LastEvents member={member} /></Panel>;
  return (
    <div className="mo">
      {d.cases.length > 1 && ep && <CaseChoice cases={d.cases} value={ep.id} />}
      {ep?.stage === 'closing' && <Band mark={<Icon name="flag" size={24} />} title="This case is being closed" actions={can('episode.edit') ? <Link to={`/closing/${ep.id}`}><Button type="primary">Continue closing</Button></Link> : undefined}>The steps you finished are saved.</Band>}
      <div className="mo-two"><div className="mo-work">{ep ? <Now member={member} d={d} /> : <Panel title="No open case"><p className="mb-none">A case opens when a referral is accepted.</p>{(can('referral.view') || can('episode.create')) && <div className="mb-acts"><OpenCase member={member} second /></div>}</Panel>}{history}</div><aside className="mo-work" aria-label="About the case">{ep && <AboutCase member={member} d={d} />}<Keeping /></aside></div>
    </div>
  );
}
