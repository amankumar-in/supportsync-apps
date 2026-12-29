// Completed forms. Without a form chosen: every response across members. With one: its own table with chosen questions as columns, a summary of
// each question, and export. Precedents: Jotform Tables and REDCap's reports.
import { useEnteredInError } from '../../../platform/EnteredInError';
import { count } from '../../../lib/format';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Popover, Select, Space } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, download } from '../../../lib/api';
import { formatDate, formatNumber } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import type { Filter } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { States } from '../../../platform/Views';
import { searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Chart } from '../../../ui/Chart';
import { Head, MoreActions, Nothing, Page, Section, Status, type Tone } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { errorText, useClinical, type FormRow, type ResponseRow } from '../api';
import { Loadable, MemberLink, SeverityTag, worstFirst, scoreWords } from '../shared';
import '../../../styles/clinical.css';

const STATUS: Record<string, [Tone, string]> = { draft: ['warn', 'In progress'], completed: ['info', 'Completed'], signed: ['good', 'Signed'], amended: ['good', 'Amended'] };
/** More than three filters stand behind one button, which says how many are on. */
function Filters({ on, children }: { on: number; children: React.ReactNode }) {
  return <Popover trigger="click" placement="bottomLeft" content={<div className="cl-filters-pop">{children}</div>}><Button type="text" icon={<Icon name="filter" />}>Filter{on ? ` (${on})` : ''}</Button></Popover>;
}
const statusOptions = Object.entries(STATUS).map(([value, [, label]]) => ({ value, label }));

/** One form's responses are a page of their own under the list (`/forms?tab=responses&form=<id>`). */
export function OneFormPage({ formId }: { formId: string }) {
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'library'], '/forms');
  return <OneForm key={formId} formId={formId} name={forms.data?.forms.find((f) => f.id === formId)?.name} />;
}

/** Every response, a view of Assessments (`/forms?tab=responses`; a page of its own until 2026-12-26). */
export function Responses() {
  const [params, setParams] = useSearchParams();
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'library'], '/forms');
  const options = (forms.data?.forms ?? []).filter((f) => f.published_version && f.category !== 'note_template').map((f) => ({ value: f.id, label: f.name }));
  const choose = <Select popupMatchSelectWidth={false} classNames={{ popup: { root: 'cl-wrap-popup' } }} allowClear aria-label="Form" placeholder="All forms" className="cl-form-pick" value={undefined} showSearch={searchBox(options.length)} options={options} onChange={(v?: string) => { const next = new URLSearchParams(params); if (v) next.set('form', v); else next.delete('form'); setParams(next, { replace: true }); }} />;
  return <AllResponses choose={choose} />;
}

function AllResponses({ choose }: { choose: React.ReactNode }) {
  const { picklist } = useMeta();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>();
  const [category, setCategory] = useState<string>();
  const [alerts, setAlerts] = useState<string>();
  const [page, setPage] = useState(1); const inError = useEnteredInError('form_response'); const phone = useSize() === 'phone';
  const filters = [...(status ? [{ field: 'status', op: 'eq', value: status }] : []), ...(category ? [{ field: 'category', op: 'eq', value: category }] : []), ...(alerts ? [{ field: 'alerts', op: 'contains', value: 'severity' }] : [])] as Filter[];
  const query = useQuery({ queryKey: ['records', 'form_response', 'page', q, filters, page], queryFn: () => listRecords('form_response', { q: q || undefined, filters, sort: [{ field: 'created_at', dir: 'desc' }], page, pageSize: 50 }) });
  return (
    <>
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" prefix={<Icon name="search" />} allowClear placeholder="Search" aria-label="Search responses" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <Filters on={[status, category, alerts].filter(Boolean).length}>
        {choose}
        <Select popupMatchSelectWidth={false} allowClear placeholder="Alerts" aria-label="Alerts" value={alerts} onChange={(v) => { setAlerts(v); setPage(1); }} options={[{ value: 'flagged', label: 'With alerts' }]} />
        <Select popupMatchSelectWidth={false} allowClear placeholder="Status" aria-label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={statusOptions} />
        <Select virtual={false} popupMatchSelectWidth={false} allowClear placeholder="Category" aria-label="Category" value={category} onChange={(v) => { setCategory(v); setPage(1); }} options={(picklist('form_category')?.options ?? []).filter((o) => o.value !== 'note_template').map((o) => ({ value: o.value, label: o.label }))} />
        </Filters>
        <span className="ss-toolbar-spacer" />
        <MoreActions items={inError.items} />
        {inError.modal}
      </div>
      <Loadable query={query}>
        {(data) => { const rows = data.records as unknown as ResponseRow[]; return (
          <DataTable<ResponseRow> className="pg-rows is-named" opens={{ to: (r) => `/forms/responses/${r.id}` }} rowKey="id" dataSource={rows} cards={['Member', 'Status']}
            pagination={{ current: page, pageSize: 50, total: data.total ?? 0, onChange: setPage, hideOnSinglePage: true }} locale={{ emptyText: 'No form responses' }}
            columns={[
              { title: 'Form', key: 'f', render: (_, r) => <><b>{r.form_name}</b>{r.alerts?.length ? <span className="l-block"><Space size={4} wrap>{worstFirst(r.alerts).slice(0, 2).map((a) => <SeverityTag key={a.key} severity={a.severity} />)}{r.alerts.length > 2 && <span>+{r.alerts.length - 2}</span>}</Space></span> : null}{!phone && <div className="l-faint">{r.number}</div>}</> },
              { title: 'Member', key: 'm', render: (_, r) => <MemberLink id={r.member_id} name={(r._labels as Record<string, string> | undefined)?.member_id} /> },
              { title: 'Administered', key: 'd', render: (_, r) => formatDate(r.administered_on) },
              ...(rows.some((r) => scoreWords(r.total_score, r.score_band, String(r.outcome ?? ''))) ? [{ title: 'Result', key: 's', render: (_: unknown, r: ResponseRow) => scoreWords(r.total_score, r.score_band, String(r.outcome ?? '')) }] : []),
              { title: 'Status', key: 'st', render: (_, r) => <>{r.put_away_at ? <Status tone="none">Put away</Status> : <Status tone={STATUS[r.status]?.[0] ?? 'none'}>{STATUS[r.status]?.[1] ?? r.status}</Status>}{r.fill_source === 'member' && !r.verified && r.status !== 'draft' && <Status tone="warn">Member-reported</Status>}</> },
            ]} />
        ); }}
      </Loadable>
    </>
  );
}

interface Result { id: string; number: string; member_id: string; member: string; status: string; put_away?: boolean; administered_on: string | null; total_score: number | null; score_band: string | null; comments: number; values: Record<string, string> }
interface Results { total: number; columns: Array<{ key: string; label: string; type: string }>; rows: Result[] }
interface Summary { total: number; questions: Array<{ key: string; label: string; answered: number; kind: 'counts' | 'number' | 'text'; counts?: Array<{ label: string; n: number }>; average?: number; min?: number; max?: number }> }

/** One form's responses: its name is the page's title, and the way back leads to the list and its chooser. */
function OneForm({ formId, name }: { formId: string; name?: string }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const [tab, setTab] = useState('table'); const phone = useSize() === 'phone';
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [status, setStatus] = useState<string>();
  const [programId, setProgram] = useState<string>();
  const [picked, setPicked] = useState<string[] | null>(() => { try { return JSON.parse(localStorage.getItem(`ss-columns:form:${formId}`) ?? 'null') as string[] | null; } catch { return null; } });
  const [q, setQ] = useState('');
  const programs = useQuery({ queryKey: ['records', 'program', 'all'], queryFn: () => listRecords('program', { pageSize: 100 }), enabled: can('program.view') });
  const query = new URLSearchParams(Object.entries({ from, to, status, programId }).filter(([, v]) => v) as Array<[string, string]>).toString();
  const table = useQuery({ queryKey: ['clinical', 'results', formId, query], queryFn: () => api<Results>(`/api/forms/${formId}/responses?${query}`) });
  const summary = useQuery({ queryKey: ['clinical', 'summary', formId, query], queryFn: () => api<Summary>(`/api/forms/${formId}/summary?${query}`), enabled: tab === 'summary' });
  const columns = table.data?.columns ?? [];
  // A question that only repeats whose response it is, or its day, is no column until somebody chooses it.
  const says = columns.filter((c) => !(table.data?.rows ?? []).every((r) => !r.values[c.key] || r.values[c.key] === r.member || r.values[c.key] === formatDate(r.administered_on)));
  const shown = picked ? columns.filter((c) => picked.includes(c.key)) : says.slice(0, 3);
  const rows = (table.data?.rows ?? []).filter((r) => !q || `${r.number} ${r.member} ${Object.values(r.values).join(' ')}`.toLowerCase().includes(q.toLowerCase()));
  const pick = (next: string[]) => { setPicked(next); localStorage.setItem(`ss-columns:form:${formId}`, JSON.stringify(next)); };
  const get = (format: string, values: string) => void download(`/api/forms/${formId}/export?${query}&format=${format}&values=${values}`).catch((e: unknown) => void message.error(errorText(e)));
  const filters = (
    <Filters on={[from, to, status, programId].filter(Boolean).length}>
        <DateInput aria-label="From" placeholder="From" value={from ?? undefined} onChange={setFrom} />
        <DateInput aria-label="To" placeholder="To" value={to ?? undefined} onChange={setTo} />
        <Select popupMatchSelectWidth={false} allowClear placeholder="Status" aria-label="Status" value={status} onChange={setStatus} options={statusOptions} />
        {(programs.data?.records.length ?? 0) > 0 && <Select popupMatchSelectWidth={false} allowClear placeholder="Program" aria-label="Program" value={programId} onChange={setProgram} options={(programs.data?.records ?? []).map((p) => ({ value: p.id, label: String(p.name) }))} />}
        </Filters>
  );
  return (
    <Page cards parts>
      <Head title={name ?? 'Form responses'} tab="Form responses" back={{ to: '/forms?tab=responses', label: 'Form responses' }} actions={<>
        {can('data.export&form_response.export') && <MoreActions label="Export" items={[
          { key: 'csv', label: 'CSV with labels', onClick: () => get('csv', 'labels') }, { key: 'csvc', label: 'CSV with codes', onClick: () => get('csv', 'codes') },
          { key: 'xlsx', label: 'Excel with labels', onClick: () => get('xlsx', 'labels') }, { key: 'xlsxc', label: 'Excel with codes', onClick: () => get('xlsx', 'codes') },
          { key: 'pdf', label: 'PDF', onClick: () => get('pdf', 'labels') },
        ]} />}
        {tab === 'summary' && can('feature.print') && <Button onClick={() => window.print()}>Print summary</Button>}
      </>} />
      <div className="cl-no-print"><States options={[{ value: 'table', label: 'Responses', count: table.data?.total }, { value: 'summary', label: 'Summary' }]} value={tab} go={setTab} keeps /></div>
      {tab === 'table' ? <section className="pg-sheet pg-rows">
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" prefix={<Icon name="search" />} allowClear placeholder="Search answers" aria-label="Search answers" value={q} onChange={(e) => setQ(e.target.value)} />
        {filters}
        <span className="ss-toolbar-spacer" />
        {phone ? <span className="ls-sort-slot" /> : <Select popupMatchSelectWidth={false} mode="multiple" aria-label="Columns" placeholder="Columns" className="cl-columns" maxTagCount={0} maxTagPlaceholder={(x) => `${count(x.length, 'column')}`} value={shown.map((c) => c.key)} onChange={pick} options={columns.map((c) => ({ value: c.key, label: c.label }))} showSearch={{ optionFilterProp: 'label' }} />}
      </div>
        <Loadable query={table}>
          {() => (
            <DataTable<Result> opens={{ to: (r) => `/forms/responses/${r.id}` }} rowKey="id" dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No responses' }} cards={['Administered', 'Status']}
              expandable={phone ? undefined : { expandedRowRender: (r) => <dl className="cl-inline">{columns.filter((c) => r.values[c.key]).map((c) => <div key={c.key}><dt>{c.label}</dt><dd>{r.values[c.key]}</dd></div>)}</dl> }}
              columns={[
                { title: 'Member', key: 'm', render: (_, r) => <><b>{r.member}</b>{!phone && <div className="l-faint">{r.number}</div>}</>, sorter: (a, b) => a.member.localeCompare(b.member) },
                { title: 'Administered', key: 'd', render: (_, r) => formatDate(r.administered_on), sorter: (a, b) => (a.administered_on ?? '').localeCompare(b.administered_on ?? '') },
                ...shown.map((c) => ({ title: c.label, key: c.key, ellipsis: true, render: (_: unknown, r: Result) => r.values[c.key], sorter: (a: Result, b: Result) => (a.values[c.key] ?? '').localeCompare(b.values[c.key] ?? '', undefined, { numeric: true }) })),
                ...(rows.some((r) => r.total_score != null) ? [{ title: 'Score', key: 'score', render: (_: unknown, r: Result) => r.total_score, sorter: (a: Result, b: Result) => (a.total_score ?? 0) - (b.total_score ?? 0) }] : []),
                ...(rows.some((r) => r.comments) ? [{ title: 'Comments', key: 'c', render: (_: unknown, r: Result) => r.comments || '' }] : []),
                { title: 'Status', key: 'st', render: (_, r) => (r.put_away ? <Status tone="none">Put away</Status> : <Status tone={STATUS[r.status]?.[0] ?? 'none'}>{STATUS[r.status]?.[1] ?? r.status}</Status>) },
              ]} />
          )}
        </Loadable>
      </section> : <>
        <div className="pg-line-do cl-no-print l-flex ss-gap-bottom">{filters}</div>
        <Loadable query={summary}>
          {(d) => (d.total === 0 ? <Nothing title="No completed responses" /> : <>{d.questions.filter((x) => x.kind !== 'text').map((x) => (
            <Section key={x.key} title={x.label}>
              {x.kind === 'number' ? <p>{x.average === undefined ? 'Not answered' : `Average ${formatNumber(x.average)} · lowest ${formatNumber(x.min)} · highest ${formatNumber(x.max)}`} · {x.answered} answered</p>
                : <><Chart kind="bar" whole height={Math.max(120, (x.counts?.length ?? 1) * 36)} words={(n) => `${n} ${n === 1 ? 'response' : 'responses'}`} short={(n) => String(n)} points={(x.counts ?? []).map((c) => ({ x: c.label, y: c.n, series: 'Responses' }))} /><p>{x.answered} answered</p></>}
            </Section>
          ))}</>)}
        </Loadable>
      </>}
    </Page>
  );
}
