// What the pages of a legal hold and of a retention line show besides their fields: the records a hold covers, by type, and the terms of
// contracts and health plans that can make a period longer. Precedent: the hold and retention policy pages of Box Governance.
import { Link } from 'react-router';
import { DataTable } from '../../platform/DataTable';
import { recordPath } from '../../platform/FieldValue';
import { Section, Status } from '../../ui/Page';
import type { CaseDetail, Term } from './types';

const UNIT: Record<string, string> = { years: 'year', months: 'month', days: 'day' };
const periodOf = (t: Term) => (t.keep_unit === 'permanent' ? 'Permanently' : `${t.keep_for} ${UNIT[t.keep_unit]}${t.keep_for === 1 ? '' : 's'}`);
export function ProgramParts({ object, detail }: { object: string; detail: CaseDetail }) {
  if (object === 'legal_hold') {
    const rows = detail.counts ?? []; if (detail.record.released_on) return null;
    return <Section title="Records held" count={rows.reduce((n, x) => n + x.records, 0)}><DataTable rowKey="object" pagination={{ pageSize: 15, hideOnSinglePage: true }} dataSource={rows} opens={null} locale={{ emptyText: 'No records yet' }} columns={[{ title: 'Record type', dataIndex: 'label', render: (v: string) => <strong>{v}</strong> }, { title: 'Records', dataIndex: 'records', align: 'right' }]} /></Section>;
  }
  if (!['member_service', 'billing'].includes(String(detail.record.record_class)) && !(detail.record.terms as Term[] | null)?.length) return null;
  const rows = [
    ...(detail.retention_plans ?? []).map((p) => ({ id: p.id, name: p.name, period: p.period, source: p.source, plan: true, confirmed: p.confirmed, file: null as string | null })),
    ...((detail.record.terms as Term[] | null) ?? []).map((t) => ({ id: t.id, name: t.name, period: periodOf(t), source: t.source, plan: false, confirmed: true, file: t.document_id })),
  ];
  return (
    <Section title="Contract terms" count={rows.length}>
      <DataTable rowKey="id" pagination={false} dataSource={rows} opens={{ to: (x) => (x.plan ? recordPath('plan_requirement', x.id) : x.file ? recordPath('document', x.file) : null) }} cards={['Keep for', 'Source']} locale={{ emptyText: 'No contract terms' }} columns={[
        { title: 'Contract', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'Keep for', dataIndex: 'period' },
        { title: 'Source', dataIndex: 'source', render: (v: string | null, x) => <>{v}{!x.confirmed && <> <Status tone="warn">Not confirmed</Status></>}{x.file && <> <Link to={recordPath('document', x.file)}>Contract page</Link></>}</> },
      ]} />
      <p className="cp-quiet">The longest period applies.</p>
    </Section>
  );
}
