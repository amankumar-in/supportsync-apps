// ECM provider summary for a period: the agency's own check before a plan's return file or portal. Precedent: the paginated reports of Salesforce Health Cloud.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Select, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { api, download } from '../../lib/api';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Head, Nothing, Page, Section } from '../../ui/Page';
import { useFilterOptions, type ReportResult } from './api';
import { SummaryTable } from './ResultView';

interface Summary { label: string; note: string; period: { from: string; to: string; text: string }; asOf: string; sections: Array<{ title: string; help: string; result: ReportResult | null; error: string | null }> }
const PERIODS = [{ value: 'last_month', label: 'Last month' }, { value: 'this_month', label: 'This month' }, { value: 'last_quarter', label: 'Last quarter' }, { value: 'this_quarter', label: 'This quarter' }, { value: 'this_year', label: 'This year' }, { value: 'custom', label: 'Choose dates' }];
/** First and last day of a period, counted from the agency's today. */
function daysOf(period: string): [string, string] {
  const now = agencyDay(); const quarter = now.month(Math.floor(now.month() / 3) * 3).startOf('month');
  const [a, b] = period === 'this_month' ? [now.startOf('month'), now.endOf('month')] : period === 'last_quarter' ? [quarter.subtract(3, 'month'), quarter.subtract(1, 'month').endOf('month')] : period === 'this_quarter' ? [quarter, quarter.add(2, 'month').endOf('month')] : period === 'this_year' ? [now.startOf('year'), now.endOf('year')] : [now.subtract(1, 'month').startOf('month'), now.subtract(1, 'month').endOf('month')];
  return [a.format('YYYY-MM-DD'), b.format('YYYY-MM-DD')];
}

export function EcmSummaryPage() {
  const { message } = App.useApp(); const { can } = useMeta(); const options = useFilterOptions();
  const [period, setPeriod] = useState('last_month'); const [range, setRange] = useState<[string, string]>(() => daysOf('last_month')); const [programId, setProgram] = useState<string>(); const [payerId, setPayer] = useState<string>();
  const body = { from: range[0], to: range[1], programId: programId ?? null, payerId: payerId ?? null };
  const q = useQuery({ queryKey: ['reports', 'ecm-summary', body], queryFn: () => api<Summary>('/api/reports/ecm-summary', { json: body }), retry: false, placeholderData: (was) => was }); const d = q.data;
  const pick = (list: Array<{ id: string; name: string }>) => list.map((x) => ({ value: x.id, label: x.name })); const programs = pick((options.data?.programs ?? []).filter((p) => p.ecm)); const payers = pick(options.data?.payers ?? []);
  if (!can('reports.view')) return <Page><Nothing title="Your role does not allow you to open reports" /></Page>;
  const save = (format: string) => void download('/api/reports/ecm-summary/export', { ...body, format }).catch((error: Error) => message.error(error.message));
  return (
    <Page className="ss-report">
      <Head title="ECM provider summary" tab="ECM provider summary" back={{ to: '/reports', label: 'Reports' }} about="For the agency’s own use. Not a state or health plan format."
        actions={can('data.export&episode.export') && <Dropdown trigger={['click']} menu={{ items: [{ key: 'pdf', label: 'PDF' }, { key: 'xlsx', label: 'Excel' }], onClick: ({ key }) => save(key) }}><Button type="primary" icon={<Icon name="download" />}>Export</Button></Dropdown>} />
      <div className="ss-dash-filters ss-no-print" role="group" aria-label="Filters">
        <Select className="ss-dash-filter" aria-label="Period" value={period} onChange={(v) => { setPeriod(v); if (v !== 'custom') setRange(daysOf(v)); }} options={PERIODS} showSearch={false} />
        {period === 'custom' && <DatePicker.RangePicker className="ss-dash-filter-wide" allowClear={false} format={DATE_FORMATS} aria-label="Dates" value={[dayjs(range[0]), dayjs(range[1])]} onChange={(next) => next?.[0] && next[1] && setRange([next[0].format('YYYY-MM-DD'), next[1].format('YYYY-MM-DD')])} />}
        {programs.length > 1 && <Select className="ss-dash-filter" allowClear placeholder="Program" aria-label="Program" value={programId} onChange={setProgram} options={programs} showSearch={searchBox(programs.length)} />}
        {payers.length > 0 && <Select className="ss-dash-filter" allowClear placeholder="Payer" aria-label="Payer" value={payerId} onChange={setPayer} options={payers} showSearch={searchBox(payers.length)} />}
      </div>
      {q.error ? <Nothing title="Could not load the summary" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error).message}</Nothing> : !d ? <Skeleton active paragraph={{ rows: 10 }} /> : (
        <div aria-busy={q.isPlaceholderData}>
          <p className="rp-asof"><b>{d.period.text}</b> · as of {formatDateTime(d.asOf)}</p>
          {d.sections.map((s) => (
            <Section key={s.title} title={s.title}>
              {s.result ? s.result.recordCount ? <SummaryTable result={s.result} definition={{ showSubtotals: true, showTotals: true, highlights: [], chart: { type: 'table' } }} /> : <p className="rp-note">None in this period</p> : <p className="rp-note">{s.error ?? 'Not available'}</p>}
              {s.help && <p className="rp-note">{s.help}</p>}
            </Section>
          ))}
        </div>
      )}
    </Page>
  );
}
