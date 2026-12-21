// A return file compared with billing for the same period: contacts the file reports and services billed should
// tell the same story. The differences are listed by member, each with a link to the record where it is fixed.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Collapse, Skeleton, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { errorText } from './shared';

interface Difference { code: string; date: string; what: string; message: string; link: { path: string; label: string } }
interface MemberCompare { memberId: string; member: string; inFile: boolean; reported: number; billedAndSent: number; notBillable: number; differences: Difference[] }
interface Reconciliation {
  canCompare: boolean; why: string | null; periodStart: string; periodEnd: string;
  totals: { reported: number; billedAndSent: number; notBillable: number; differences: number; membersWithDifferences: number; members: number };
  byCode: Array<{ code: string; label: string; count: number }>; members: MemberCompare[];
}

export function BillingCompare({ fileId }: { fileId: string }) {
  const { can } = useMeta();
  const allowed = can('service_line.view') || can('claim.view');
  const [asked, setAsked] = useState(false);
  const query = useQuery({ queryKey: ['exchange', 'billing-compare', fileId], queryFn: () => api<Reconciliation>(`/api/exchange/files/${fileId}/billing-compare`), enabled: asked && allowed });
  const r = query.data;
  return (
    <div className="exch-panel">
      <div className="exch-card-head">
        <Typography.Title level={5} className="exch-panel-title">Compare with billing</Typography.Title>
        {allowed && <Button loading={query.isFetching} onClick={() => (asked ? void query.refetch() : setAsked(true))}>{asked ? 'Compare again' : 'Compare'}</Button>}
      </div>
      <Typography.Paragraph type="secondary">The contacts this file reports and the services billed for the same period come from one service record, so they should match. This lists where they do not. It changes nothing in the file or in billing.</Typography.Paragraph>
      {!allowed && <Alert type="info" showIcon title="Your role cannot see charges or claims" description="Ask a billing specialist to run this comparison." />}
      {query.isLoading && asked && <Skeleton active paragraph={{ rows: 3 }} title={false} />}
      {query.error ? <Alert type="error" showIcon title="Could not compare" description={errorText(query.error)} /> : null}
      {r && !r.canCompare && <Alert type="info" showIcon title={r.why ?? 'Nothing to compare'} />}
      {r?.canCompare && (
        <>
          <dl className="exch-compare-facts">
            <div><dt>Contacts reported</dt><dd>{r.totals.reported}</dd></div>
            <div><dt>Billed and sent</dt><dd>{r.totals.billedAndSent}</dd></div>
            <div><dt>Reported, not billable</dt><dd>{r.totals.notBillable}</dd></div>
            <div><dt>Differences</dt><dd>{r.totals.differences}</dd></div>
          </dl>
          {r.totals.differences === 0
            ? <Alert type="success" showIcon title="The file and billing tell the same story" description={`Every contact reported for ${formatDate(r.periodStart)} to ${formatDate(r.periodEnd)} is billed and sent, or is marked not billable.`} />
            : (
              <>
                <div className="exch-compare-codes">{r.byCode.map((c) => <Tag key={c.code} variant="filled" color={c.code.startsWith('billed') ? 'purple' : 'gold'}>{c.label}: {c.count}</Tag>)}</div>
                <Collapse
                  size="small" defaultActiveKey={r.members.slice(0, 1).map((m) => m.memberId)}
                  items={r.members.map((m) => ({
                    key: m.memberId,
                    label: <span>{m.member} {!m.inFile && <Tag variant="filled">Not in this file</Tag>}<Typography.Text type="secondary"> · {m.differences.length} {m.differences.length === 1 ? 'difference' : 'differences'}{m.inFile ? ` · ${m.reported} reported, ${m.billedAndSent} billed and sent` : ''}</Typography.Text></span>,
                    children: (
                      <ul className="exch-compare-list">
                        {m.differences.map((d, i) => (
                          <li key={`${d.code}-${i}`}>
                            <span className="exch-compare-date">{formatDate(d.date)}</span>
                            <span><strong>{d.what}</strong><br /><Typography.Text type="secondary">{d.message}</Typography.Text></span>
                            <Link to={d.link.path}>{d.link.label}</Link>
                          </li>
                        ))}
                      </ul>
                    ),
                  }))}
                />
              </>
            )}
        </>
      )}
    </div>
  );
}
