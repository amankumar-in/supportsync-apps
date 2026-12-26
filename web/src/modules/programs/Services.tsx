// Which services of a program the agency gives itself, by health plan and contract, beside what the plan prints in its own list. A service without a contract is referred out.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Nothing, Status, type Tone } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { ServicePanel } from './ServicePanel';

export interface Line {
  id: string; service: string; label: string; payer_id: string; payer: string; counties: string[] | null; site_id: string | null; site: string | null; product: string | null; mode: string; contract_id: string | null; contract: string | null; contract_evidence: string | null; approval_reference: string | null; subcontractor: string | null;
  effective_from: string | null; effective_to: string | null; election: string | null; offer: string | null; offer_text: string | null; offer_source: string | null; offer_date: string | null; notes: string | null; guide_limits: string | null; guide_attachments: string | null; guide_source: string | null; guide_date: string | null; guide_document_id: string | null; guide_document: string | null; state: 'referral' | 'later' | 'ended' | 'current';
}
interface View { services: Line[]; can_edit: boolean; contracted: boolean; choices: Array<{ value: string; label: string }> }
const STATE: Record<Line['state'], [Tone, string]> = { current: ['good', 'In effect'], later: ['info', 'Starts later'], ended: ['none', 'Ended'], referral: ['none', 'Referral only'] };

export function Services({ programId }: { programId: string }) {
  const { option } = useMeta(); const [open, setOpen] = useState<Line | 'new' | null>(null); const phone = useSize() === 'phone';
  const q = useQuery({ queryKey: ['program', programId, 'services'], queryFn: () => act<View>('show_program_services', { program_id: programId }) }); const d = q.data;
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (q.error || !d) return <Nothing title="Services could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  if (!d.choices.length) return <Nothing title="No services to set up">This type of program has only one service.</Nothing>;
  const add = d.can_edit && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>Add service</Button>;
  return (
    <>
      {d.services.length > 0 && add && <div className="l-flex l-end ss-gap-bottom">{add}</div>}
      <DataTable<Line> rowKey="id" dataSource={d.services} pagination={false} opens={{ run: setOpen }} cards={['payer', 'state']}
        locale={{ emptyText: <Nothing title="No services" action={add}>{d.contracted ? 'Until a contract for a service is added here, it can only be referred out.' : undefined}</Nothing> }}
        columns={[
          { title: 'Service', key: 'service', render: (_, r) => <><b>{r.label}</b>{r.mode === 'subcontract' && <small className="pr-sub">Provided by {r.subcontractor}</small>}</> },
          { title: 'Health plan', key: 'payer', render: (_, r) => <>{r.payer}<small className="pr-sub">{[r.counties?.length ? r.counties.map((c) => option('county_ca', c)?.label ?? c).join(', ') : r.mode !== 'referral_only' && 'All counties', r.site].filter(Boolean).join(', ')}</small></> },
          ...(phone ? [] : [{ title: 'Contract', key: 'contract', render: (_: unknown, r: Line) => (r.contract ? <>{r.contract}<small className="pr-sub">{[r.effective_from && `From ${formatDate(r.effective_from)}`, r.effective_to && `to ${formatDate(r.effective_to)}`].filter(Boolean).join(' ')}</small></> : <span className="l-quiet">None</span>) }]),
          { title: 'Status', key: 'state', render: (_, r) => <Status tone={STATE[r.state][0]}>{STATE[r.state][1]}</Status> },
          ...(phone ? [] : [{ title: 'On the plan’s list', key: 'offer', render: (_: unknown, r: Line) => (r.offer ? <>{option('plan_offer', r.offer)?.label}<small className="pr-sub">{[r.offer_source, r.offer_date && formatDate(r.offer_date)].filter(Boolean).join(', ')}</small></> : <span className="l-quiet">Not checked</span>) }]),
        ]} />
      {open && <ServicePanel line={open === 'new' ? null : open} choices={d.choices} canEdit={d.can_edit} onClose={() => setOpen(null)} />}
    </>
  );
}
