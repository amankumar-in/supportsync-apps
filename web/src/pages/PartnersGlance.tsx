// Partners and leads, drawn for the Home of community relations: open opportunities lead, then leads, their sources, partners and campaigns.
// The figures are those of the dashboard the role gets on Home (`home_community_relations`), drawn with the parts of AgencyGlance.
// Precedents: the sales homes of HubSpot and Pipedrive (the open pipeline first, by stage, then where leads come from).
import { Skeleton } from 'antd';
import { formatMeasure } from '../modules/reports/format';
import { periodLabel, type SavedDashboard } from '../modules/reports/api';
import { Board, Card, Fact, groups, Heading, Limits, measure, num, ready, said, Split, sum, usePart, type Part } from './AgencyGlance';

const FIGURES = ['Open leads', 'Leads created in period', 'Open opportunities', 'Follow-ups due this week'];
const REPORTS = ['lead_funnel', 'leads_by_source', 'pipeline_by_stage', 'partner_leaderboard', 'source_roi_by_campaign'];
/** Whether a dashboard is the one this page draws. Its task list is the waiting list above and is not drawn twice. */
export const partnersDrawn = (board: SavedDashboard) => board.library_key === 'home_community_relations' && board.definition.widgets.every((w) => w.kind === 'tasks' || (w.kind === 'metric' ? FIGURES.includes(w.title ?? '') : REPORTS.includes(w.libraryKey ?? '')));

const MOST = 6;
/** A short ranking: how many, from whom, and how many of them went on. The whole list is the report behind the card's title. */
function Ranking({ part, rate }: { part: Part; rate: string }) {
  const rows = groups(part.result); const [at, meta] = measure(part.result, rate);
  return (
    <>
      <ol className="ag-ranked l-list">{rows.slice(0, MOST).map((r) => <li key={r.id}><b className="ss-num">{num(r) ?? 0}</b><span>{r.labels[0]}<small>{(num(r, at) ?? 0) > 0 ? `${formatMeasure(num(r, at), meta)} ${meta?.label.toLowerCase() ?? ''}` : null}</small></span></li>)}</ol>
      {rows.length > MOST && <p className="ag-foot">{rows.length - MOST} more</p>}
    </>
  );
}

export function PartnersGlance({ board }: { board: SavedDashboard }) {
  const leads = usePart(board, 'Open leads', 'Open leads'); const created = usePart(board, 'Leads created in period', 'New leads'); const open = usePart(board, 'Open opportunities', 'Open opportunities'); const follow = usePart(board, 'Follow-ups due this week', 'Follow-ups this week');
  const funnel = usePart(board, 'lead_funnel', 'Leads'); const sources = usePart(board, 'leads_by_source', 'Leads by source'); const stages = usePart(board, 'pipeline_by_stage', 'Pipeline'); const partners = usePart(board, 'partner_leaderboard', 'Partners'); const campaigns = usePart(board, 'source_roi_by_campaign', 'Campaigns');
  const all = [leads, created, open, follow, funnel, sources, stages, partners, campaigns].filter((p): p is Part => Boolean(p));
  const period = periodLabel(board.definition.filters?.date).toLowerCase();
  if (!all.length) return null;
  if (all.some((p) => p.loading && !p.result)) return <section className="ag" aria-label="Partners and leads"><Skeleton active paragraph={{ rows: 6 }} /></section>;

  const steps = ready(stages) ? groups(stages.result) : []; const [value] = measure(stages?.result, 'amount');
  const has = (p: Part | null): p is Part => ready(p) && groups(p.result).length > 0;
  const lead = (
    <Card title="Open opportunities" to={stages?.to ?? null} lead>
      <p className="ag-big ss-num">{ready(open) ? said(open.result, sum(open.result), 'count') : 'Restricted'}<small>now</small></p>
      {steps.length > 0 ? <><p className="ag-over">Closing {period}, by stage</p><Split name="Opportunities by stage" parts={steps.map((r) => ({ label: r.labels[0]!, value: num(r) ?? 0, shown: String(num(r) ?? 0) }))} /></> : ready(stages) && <p className="ag-quiet">None with a close date {period}</p>}
      <dl className="ag-facts is-ruled">
        {steps.length > 0 && (num(sum(stages!.result), value) ?? 0) > 0 && <Fact value={said(stages!.result, sum(stages!.result), 'amount')} label="Value" />}
        {steps.length > 0 && (num(sum(stages!.result), value) ?? 0) > 0 && <Fact value={said(stages!.result, sum(stages!.result), 'forecast')} label="Weighted" />}
        {ready(follow) && <Fact value={said(follow.result, sum(follow.result), 'count')} label="Follow-ups this week" />}
      </dl>
    </Card>
  );
  const byStatus = (ready(leads) || ready(created)) && (
    <Card title="Leads" to={funnel?.to ?? null}>
      {has(funnel) && <Split name="Leads by status" parts={groups(funnel.result).map((r) => ({ label: r.labels[0]!, value: num(r) ?? 0, shown: String(num(r) ?? 0) }))} />}
      <dl className={`ag-facts${has(funnel) ? ' is-ruled' : ''}`}>
        {ready(leads) && <Fact value={said(leads.result, sum(leads.result), 'count')} label="Open" />}
        {ready(created) && <Fact value={said(created.result, sum(created.result), 'count')} label={`New ${period}`} />}
      </dl>
    </Card>
  );
  const bySource = has(sources) && <Card title="Leads by source" to={sources.to}><Ranking part={sources} rate="conversion" /></Card>;
  const byPartner = has(partners) && <Card title="Partners by referrals" to={partners.to}><Ranking part={partners} rate="conversion" /></Card>;
  const byCampaign = has(campaigns) && <Card title="Leads by campaign" to={campaigns.to}><Ranking part={campaigns} rate="conversion" /></Card>;
  const none = [!has(partners) && ready(partners) && 'referrals from partners', has(funnel) && !has(campaigns) && ready(campaigns) && 'leads from campaigns'].filter(Boolean);
  return (
    <section className="ag" aria-label="Partners and leads">
      <Heading period={period}>Partners and leads</Heading>
      <Board lead={lead} pair={[byStatus]} side={[bySource, byPartner, byCampaign]} order={[lead, byStatus, bySource, byPartner, byCampaign]} />
      {none.length > 0 && <p className="ag-foot">No {none.length > 1 ? `${none.slice(0, -1).join(', ')} or ${none.at(-1)}` : none[0]} {period}</p>}
      <Limits parts={all} />
    </section>
  );
}
