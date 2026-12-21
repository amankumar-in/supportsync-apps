// ECM provider summary for a period. An internal summary, clearly not an official submission format.
import { DownloadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Dropdown, Result, Select, Skeleton, Space, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDateTime, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useFilterOptions, type ReportResult } from './api';
import { SummaryTable } from './ResultView';

interface Summary { label: string; note: string; period: { from: string; to: string; text: string }; asOf: string; sections: Array<{ title: string; help: string; result: ReportResult | null; error: string | null }> }
const QUICK = [['last_month', 'Last month'], ['this_month', 'This month'], ['last_quarter', 'Last quarter'], ['this_year', 'This calendar year']] as const;

export function EcmSummaryPage() {
  const { message } = App.useApp();
  const { can } = useMeta();
  const options = useFilterOptions();
  const [range, setRange] = useState<[string, string]>(() => [agencyDay().subtract(1, 'month').startOf('month').format('YYYY-MM-DD'), agencyDay().subtract(1, 'month').endOf('month').format('YYYY-MM-DD')]);
  const [programId, setProgramId] = useState<string>();
  const [payerId, setPayerId] = useState<string>();
  const body = { from: range[0], to: range[1], programId: programId ?? null, payerId: payerId ?? null };
  const summary = useQuery({ queryKey: ['reports', 'ecm-summary', body], queryFn: () => api<Summary>('/api/reports/ecm-summary', { json: body }), retry: false });
  if (!can('reports.view')) return <div className="ss-page"><Result status="403" title="Your role does not include reports" /></div>;
  const quick = (key: string) => {
    const now = agencyDay();
    const q = Math.floor(now.month() / 3) * 3;
    const picked = key === 'last_month' ? [now.subtract(1, 'month').startOf('month'), now.subtract(1, 'month').endOf('month')] : key === 'this_month' ? [now.startOf('month'), now.endOf('month')]
      : key === 'last_quarter' ? [now.month(q).subtract(3, 'month').startOf('month'), now.month(q).subtract(1, 'month').endOf('month')] : [now.startOf('year'), now.endOf('year')];
    setRange([picked[0]!.format('YYYY-MM-DD'), picked[1]!.format('YYYY-MM-DD')]);
  };
  return (
    <div className="ss-page ss-report">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">ECM provider summary</Typography.Title>
          <Typography.Text type="secondary">Members served, outreach, enrollments, discontinuations and encounters for a period.</Typography.Text>
        </div>
        <Space wrap className="ss-no-print">
          {can('data.export') && (
            <Dropdown menu={{ items: [{ key: 'pdf', label: 'PDF' }, { key: 'xlsx', label: 'Excel' }], onClick: ({ key }) => void download('/api/reports/ecm-summary/export', { ...body, format: key }).catch((error: Error) => message.error(error.message)) }}>
              <Button type="primary" icon={<DownloadOutlined />}>Export</Button>
            </Dropdown>
          )}
          <Link to="/reports"><Button>Back to reports</Button></Link>
        </Space>
      </header>
      <Alert className="ss-gap-bottom" type="warning" showIcon title="Internal summary. This is not an official DHCS or health plan submission format." description="Use it to check your own numbers before you fill in a plan’s return file or portal. Each plan sets its own file layout and due dates; confirm them with the plan." />
      <div className="ss-dash-filters ss-gap-bottom ss-no-print">
        <DatePicker.RangePicker className="ss-dash-filter-wide" allowClear={false} format="MM/DD/YYYY" aria-label="Period" value={[dayjs(range[0]), dayjs(range[1])]} onChange={(next) => next?.[0] && next[1] && setRange([next[0].format('YYYY-MM-DD'), next[1].format('YYYY-MM-DD')])} />
        <Space.Compact>{QUICK.map(([key, label]) => <Button key={key} onClick={() => quick(key)}>{label}</Button>)}</Space.Compact>
        <Select className="ss-dash-filter" allowClear placeholder="All programs" aria-label="Program" value={programId} onChange={setProgramId} options={(options.data?.programs ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        <Select className="ss-dash-filter" allowClear placeholder="All payers" aria-label="Payer" value={payerId} onChange={setPayerId} options={(options.data?.payers ?? []).map((p) => ({ value: p.id, label: p.name }))} />
      </div>
      {summary.isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : summary.error || !summary.data ? <Alert type="error" showIcon title="The summary could not be worked out" description={(summary.error as Error)?.message} /> : (
        <>
          <Typography.Paragraph type="secondary">{summary.data.period.text} · as of {formatDateTime(summary.data.asOf)}</Typography.Paragraph>
          <div className="ss-ecm-grid">
            {summary.data.sections.map((section) => (
              <Card key={section.title} size="small" title={section.title} className="ss-ecm-card">
                <Typography.Paragraph type="secondary">{section.help}</Typography.Paragraph>
                {section.result ? <SummaryTable result={section.result} definition={{ showSubtotals: true, showTotals: true, highlights: [], chart: { type: 'table' } }} /> : <Alert type="info" showIcon title={section.error ?? 'Not available'} />}
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
