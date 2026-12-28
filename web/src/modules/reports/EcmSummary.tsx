// ECM provider summary for a period: the agency's own check before a plan's return file or portal. Precedent: the paginated reports of Salesforce Health Cloud.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { api, download } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { Head, MoreActions, Nothing, Page } from '../../ui/Page';
import { useFilterOptions, type ReportResult } from './api';
import { Sheet } from './Frame';
import { daysOf, PeriodPicker } from './PeriodPicker';
import { SummaryTable } from './ResultView';

interface Summary { label: string; note: string; period: { from: string; to: string; text: string }; asOf: string; sections: Array<{ title: string; help: string; result: ReportResult | null; error: string | null }> }
export function EcmSummaryPage() {
  const { message } = App.useApp(); const { can } = useMeta(); const phone = useSize() === 'phone'; const options = useFilterOptions();
  const [range, setRange] = useState<[string, string]>(() => daysOf('last_month')); const [programId, setProgram] = useState<string>(); const [payerId, setPayer] = useState<string>();
  const body = { from: range[0], to: range[1], programId: programId ?? null, payerId: payerId ?? null };
  const q = useQuery({ queryKey: ['reports', 'ecm-summary', body], queryFn: () => api<Summary>('/api/reports/ecm-summary', { json: body }), retry: false, placeholderData: (was) => was }); const d = q.data;
  const pick = (list: Array<{ id: string; name: string }>) => list.map((x) => ({ value: x.id, label: x.name })); const programs = pick((options.data?.programs ?? []).filter((p) => p.ecm)); const payers = pick(options.data?.payers ?? []);
  if (!can('reports.view')) return <Page open className="rp-page"><Nothing title="Your role does not allow you to open reports" /></Page>;
  const save = (format: string) => void download('/api/reports/ecm-summary/export', { ...body, format }).catch((error: Error) => message.error(error.message));
  return (
    <Page open className="ss-report rp-page">
      <Head title="ECM provider summary" tab="ECM provider summary" back={{ to: '/reports', label: 'Reports' }} about="For the agency’s own use. Not a state or health plan format."
        actions={can('data.export&episode.export') && (phone ? <MoreActions items={[{ key: 'pdf', label: 'PDF' }, { key: 'xlsx', label: 'Excel' }].map((o) => ({ key: o.key, label: `Download ${o.label}`, onClick: () => save(o.key) }))} /> : <Dropdown trigger={['click']} menu={{ items: [{ key: 'pdf', label: 'PDF' }, { key: 'xlsx', label: 'Excel' }], onClick: ({ key }) => save(key) }}><Button icon={<Icon name="download" />}>Export</Button></Dropdown>)} />
      <div className="ss-dash-filters ss-no-print" role="group" aria-label="Filters">
        <PeriodPicker value={range} usual="last_month" onChange={setRange} />
        {programs.length > 1 && <Select className="ss-dash-filter" allowClear placeholder="Program" aria-label="Program" value={programId} onChange={setProgram} options={programs} showSearch={searchBox(programs.length)} />}
        {payers.length > 0 && <Select className="ss-dash-filter" allowClear placeholder="Payer" aria-label="Payer" value={payerId} onChange={setPayer} options={payers} showSearch={searchBox(payers.length)} />}
      </div>
      {q.error ? <Nothing title="Could not load the summary" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error).message}</Nothing> : !d ? <Skeleton active paragraph={{ rows: 10 }} /> : (
        <div aria-busy={q.isPlaceholderData}>
          <p className="rp-asof"><b>{d.period.text}</b>, <span className="l-nowrap">as of {formatDateTime(d.asOf)}</span></p>
          {d.sections.map((s) => (
            <Sheet key={s.title} title={s.title}>
              {s.result ? s.result.recordCount ? <SummaryTable result={s.result} definition={{ showSubtotals: true, showTotals: true, highlights: [], chart: { type: 'table' } }} /> : <p className="rp-note">None in this period</p> : <p className="rp-note">{s.error ?? 'Not available'}</p>}
              {s.help && <p className="rp-note">{s.help}</p>}
            </Sheet>
          ))}
        </div>
      )}
    </Page>
  );
}
