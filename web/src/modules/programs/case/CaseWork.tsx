// What the program and the health plan ask of one case, on the member's Case tab and on the episode's own page: contacts by month, papers, where the dates come from, a transfer with the
// plan, time in custody, services delivered and approved remediation. Precedent: the enrollment record of CaseWorthy and the program timeline of Salesforce Health Cloud.
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Facts, Fold, Folds, MoreActions, Nothing, Section, Status } from '../../../ui/Page';
import { Amendments } from './Amendments';
import { Custody, StayPanel } from './Custody';
import { useCaseWork } from './data';
import { Deliveries, HousingUse } from './Deliveries';
import { Remediation } from './Remediation';
import { RequestTransfer, TransferAnswer } from './Transfer';

const DATES: Record<string, string> = { assessment_due: 'Assessment', care_plan_due: 'Care plan' };
const PAPER: Record<string, string> = { missing: 'Missing', expired: 'Expired', expiring: 'Expires soon' };
const sentence = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}`;
const month = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });

export function CaseWork({ episodeId }: { episodeId: string }) {
  const { can, personName, option } = useMeta(); const q = useCaseWork(episodeId); const d = q.data; const [ask, setAsk] = useState<null | 'transfer' | 'answer' | 'custody'>(null);
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (q.error || !d) return <Nothing title="The program’s part of the case could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const p = d.program; const edit = can('episode.edit'); const live = d.episode.stage !== 'closed'; const inside = (d.stays ?? []).some((s) => s.status === 'in_custody');
  const missing = (p?.papers ?? []).filter((x) => x.state !== 'present'); const sources = Object.entries(p?.sources ?? {}).filter(([, s]) => s.text); const last = (d.transfers ?? []).find((t) => t.status === 'restored' || t.status === 'done');
  const items = [
    ...(p?.can_transfer && d.transfer_to.length ? [{ key: 'transfer', label: 'Request transfer', onClick: () => setAsk('transfer') }] : []),
    ...(can('custody_stay.create') && live && !inside ? [{ key: 'custody', label: 'Record custody', onClick: () => setAsk('custody') }] : []),
  ];
  return (
    <div className="pr-case">
      {p && (
        <Section title={p.service ? `${p.name}: ${p.service.label}` : p.name} extra={items.length > 0 && <MoreActions label="Program actions" items={items} />}>
          <Facts items={[
            p.service && !p.contract.ok && p.contract.why && ['Contract', <><Status tone="warn">Not on file</Status><small className="pr-sub">{sentence(p.contract.why)}</small></>],
            p.cell && p.cell.level === null && ['Plan setup', <>{`Sending to ${p.cell.plan} is not set up for this program.`}<small className="pr-sub">{can('setup.agency') ? <Link to="/readiness">Request setup</Link> : 'An administrator requests it under Admin, Health plans and go-live.'}</small></>],
            p.contacts && ['Contacts by month', <>{p.contacts.months.map((m) => `${month(m.month)} ${m.n}`).join(', ')}<small className="pr-sub">{p.contacts.low ? `Fewer than ${p.contacts.least} a month on average` : `Agency reminder: ${p.contacts.least} a month`}</small></>],
            p.outreach && d.episode.stage === 'outreach' && ['Required outreach', <>{`${p.outreach.made.n} of ${p.outreach.attempts} attempts${p.outreach.in_person ? `, ${p.outreach.made.in_person} of ${p.outreach.in_person} in person` : ''}${p.outreach.methods ? `, ${p.outreach.made.methods} of ${p.outreach.methods} contact methods` : ''}`}<small className="pr-sub">{p.outreach.confirmed ? p.outreach.source : 'Not confirmed by the plan'}</small></>],
            p.transfer && ['Transfer', <><Status tone="info">{option('transfer_status', p.transfer.status)?.label}</Status> {p.transfer.to}{p.transfer.requested_on && `, asked ${formatDate(p.transfer.requested_on)}`}<small className="pr-sub">{p.transfer.note ?? `${personName(p.transfer.owner_user_id)} is responsible until the plan answers.`}</small></>],
            !p.transfer && last && ['Last transfer', <>{option('transfer_status', last.status)?.label}{Boolean(last.decided_on) && `, ${formatDate(String(last.decided_on).slice(0, 10))}`}<small className="pr-sub">{last.status === 'restored' ? String(last.rejection_reason ?? '') : last.to_episode_id ? <Link to={`/o/episode/${String(last.to_episode_id)}`}>{last._labels?.to_episode_id ?? 'New case'}</Link> : ''}</small></>],
          ]} />
          {p.transfer?.status === 'requested' && edit && <p className="pr-lead"><Button size="small" onClick={() => setAsk('answer')}>Record the plan’s answer</Button></p>}
          {(sources.length > 0 || p.papers.length > 0 || p.housing.length > 0 || p.guide) && (
            <Folds>
              {p.papers.length > 0 && <Fold title="Papers" summary={missing.length ? missing.map((x) => `${x.label} ${PAPER[x.state]?.toLowerCase() ?? ''}`.trim()).join(', ') : 'All on file'}><ul className="pr-past">{p.papers.map((x) => <li key={x.id}><b>{x.label}</b><span>{x.state === 'present' ? 'On file' : <Status tone={x.state === 'expired' ? 'bad' : 'warn'}>{PAPER[x.state] ?? x.state}</Status>}</span></li>)}</ul><Link to={`/o/member/${d.episode.member_id}?tab=documents`}>Member’s documents</Link></Fold>}
              {p.guide && <Fold title="Plan’s guide" summary="Not confirmed"><Facts items={[p.guide.limits && ['Limits', <span className="pr-lines">{p.guide.limits}</span>], p.guide.attachments && ['Attachments', <span className="pr-lines">{p.guide.attachments}</span>], ['Guide', <>{p.guide.document_id ? <Link to={`/o/document/${p.guide.document_id}`}>{p.guide.source}</Link> : p.guide.source}<small className="pr-sub">{formatDate(p.guide.date)}</small></>]]} /></Fold>}
              {sources.length > 0 && <Fold title="Due date rules" summary={sources.map(([k]) => DATES[k] ?? 'Date').join(', ')}><Facts items={sources.map(([k, s]) => [DATES[k] ?? 'Date', s.text])} /></Fold>}
              {p.housing.length > 0 && <Fold title="Housing services used" summary={p.housing.map((u) => u.label).join(', ')}><HousingUse rows={p.housing} /></Fold>}
            </Folds>
          )}
        </Section>
      )}
      <Custody d={d} />
      <Deliveries d={d} />
      <Remediation d={d} />
      {!live && <Amendments episodeId={d.episode.id} memberId={d.episode.member_id} rows={d.amendments} />}
      {ask === 'transfer' && <RequestTransfer d={d} onClose={() => setAsk(null)} />}
      {ask === 'answer' && p?.transfer && <TransferAnswer t={p.transfer} from={p.name} today={d.today} onClose={() => setAsk(null)} />}
      {ask === 'custody' && <StayPanel stay={null} d={d} onClose={() => setAsk(null)} />}
    </div>
  );
}
