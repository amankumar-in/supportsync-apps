// What rules did: each run with its record, version, outcome, times and, opened, each action. A failed run can be run again from where it failed.
import { FilterFold } from '../../../platform/Views';
import { recordPath } from '../../../platform/FieldValue';
import { App, Button, Drawer, Input, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Facts, Nothing, Notice, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { useBuilderOptions } from '../shared/options';
import type { ActionResult, RuleRun } from '../types';
import { ACTION_STATUS, RUN_START, RUN_STATUS, said, useRefreshAutomation, useRules, useRuns } from './data';

const Outcome = ({ status }: { status: string }) => <Status tone={RUN_STATUS[status]?.tone ?? 'none'}>{RUN_STATUS[status]?.label ?? 'From an older version'}</Status>;
export function ActionResults({ steps }: { steps: ActionResult[] }) {
  const types = useBuilderOptions().data?.actionTypes;
  return <ol className="au-steps">{steps.map((s, i) => <li key={i}><i aria-hidden>{s.index + 1}</i><div><b>{types?.find((t) => t.key === s.type)?.label ?? 'Step from an older version'}</b><span>{s.after && 'After the failure: '}{s.detail}</span></div><Status tone={ACTION_STATUS[s.status]?.tone ?? 'none'}>{ACTION_STATUS[s.status]?.label ?? 'Not known'}</Status></li>)}</ol>;
}

function RunPanel({ run, onClose }: { run: RuleRun; onClose: () => void }) {
  const { can, object } = useMeta(); const { message, modal } = App.useApp(); const refresh = useRefreshAutomation(); const type = object(run.object)?.label.toLowerCase() ?? 'record';
  const failed = ['failed', 'partial', 'stopped_loop', 'stopped_limit'].includes(run.status) && !run.dry_run && run.record_id && !run.ran_again;
  const again = () => modal.confirm({ title: 'Run again?', okText: 'Run again', content: run.steps.some((s) => s.status === 'done') ? 'It goes on with the action that failed. What was done is not done twice.' : 'The rule runs on this record now.', onOk: async () => { try { const r = await act<{ status: string; error: string | null }>('rerun_failed_run', { run_id: run.id }); if (['failed', 'partial'].includes(r.status)) message.warning('It failed again. The new run says why.'); else message.success('Run again'); await refresh(); onClose(); } catch (e) { message.error(said(e, 'It could not be run again.')); } } });
  return (
    <Drawer open size={640} title={run.rule_name} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Close</Button>{failed && can('automation.activate') && <Button type="primary" onClick={again}>Run again</Button>}</div>}>
      <Notice of={[run.error && { tone: 'bad', title: 'What went wrong', why: run.error }, run.status === 'waiting' && run.resume_at && { tone: 'info', title: `Goes on ${formatDateTime(run.resume_at)}` }, run.status === 'paused' && { tone: 'info', title: 'Goes on when the rule is on again' }, run.ran_again && { tone: 'info', title: 'This run was run again' }]} />
      <Facts items={[['Outcome', <Outcome key="o" status={run.status} />], run.record_id && ['Record', <Link key="r" to={recordPath(run.object, run.record_id)}>{run.record_name ?? `This ${type}`}</Link>], ['Started by', [RUN_START[run.trigger_type] ?? 'An older version', run.triggered_by_name].filter(Boolean).join(', ')], ['Version', run.rule_version], ['Started', formatDateTime(run.started_at)], run.finished_at && ['Finished', formatDateTime(run.finished_at)]]} />
      {run.steps.length > 0 && <Section title="Actions" className="au-gap"><ActionResults steps={run.steps} /></Section>}
    </Drawer>
  );
}

export function Runs({ ruleId }: { ruleId?: string }) {
  const rules = useRules().data?.rules ?? []; const [rule, setRule] = useState<string>(); const [status, setStatus] = useState<string>(); const [q, setQ] = useState(''); const [words, setWords] = useState(''); const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null); const [page, setPage] = useState(1); const [open, setOpen] = useState<RuleRun | null>(null);
  const { data, isLoading, error, refetch } = useRuns({ ruleId: ruleId ?? rule, status, q: words, from: from ?? undefined, to: to ?? undefined, page }); const first = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); }; const filtered = Boolean(rule || status || words || from || to);
  if (error) return <Nothing title="The runs could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>}>{said(error, '')}</Nothing>;
  return (
    <>
      <section className="pg-sheet"><div className="ss-list-toolbar">
        <Input.Search className="ss-list-search" allowClear placeholder="Search records" aria-label="Search records" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) first(setWords)(''); }} onSearch={first(setWords)} />
        <FilterFold active={[rule, status, from, to].filter(Boolean).length}>
        {!ruleId && <Select className="au-filter" allowClear placeholder="Rule" aria-label="Rule" value={rule} options={rules.map((r) => ({ value: r.id, label: r.name }))} showSearch={searchBox(rules.length)} popupMatchSelectWidth={false} onChange={first(setRule)} />}
        <Select className="au-filter" allowClear placeholder="Outcome" aria-label="Outcome" value={status} showSearch={false} popupMatchSelectWidth={false} options={['success', 'partial', 'failed', 'no_action', 'waiting', 'paused', 'stopped_limit', 'stopped_loop', 'cancelled'].map((s) => ({ value: s, label: RUN_STATUS[s]!.label }))} onChange={first(setStatus)} />
        <DateInput className="au-filter" aria-label="From" placeholder="From" value={from ?? undefined} onChange={(v) => first(setFrom)(v ?? null)} /><DateInput className="au-filter" aria-label="To" placeholder="To" value={to ?? undefined} onChange={(v) => first(setTo)(v ?? null)} />
        </FilterFold>
      </div>
      <DataTable<RuleRun> className="pg-rows" opens={{ run: setOpen }} rowKey="id" loading={isLoading} dataSource={data?.runs} cards={['Record']} locale={{ emptyText: <Nothing title={filtered ? 'No runs found' : 'No runs'} /> }} pagination={{ current: page, pageSize: 25, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true }} columns={[
        { title: 'Rule', key: 'rule', width: '26%', render: (_, r) => <b>{r.rule_name}</b> },
        { title: 'Record', key: 'record', render: (_, r) => r.record_name ?? (r.record_id ? 'Restricted' : '') },
        { title: 'Started by', key: 'by', render: (_, r) => RUN_START[r.trigger_type] ?? 'An older version' },
        { title: 'Outcome', key: 'outcome', render: (_, r) => <Outcome status={r.status} /> },
        { title: 'Version', key: 'version', align: 'right', render: (_, r) => r.rule_version },
        { title: 'Started', key: 'at', render: (_, r) => formatDateTime(r.started_at) },
      ]} /></section>
      {open && <RunPanel run={open} onClose={() => setOpen(null)} />}
    </>
  );
}
export const Search = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <Input allowClear prefix={<Icon name="search" />} className="ss-list-search" placeholder="Search rules" aria-label="Search rules" value={value} onChange={(e) => onChange(e.target.value)} />;
