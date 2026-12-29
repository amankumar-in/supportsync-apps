// Staff time for a week: a row per activity and funding source, a column per day. Follows Harvest's weekly timesheet, with one day at
// a time on a phone. The clocked hours of each day stand under the totals, so a difference is seen before the week is saved.
import { CostCodeField, usualCode } from './CostCode';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Grid, Input, Modal, Segmented, Select, Typography } from 'antd';
import dayjs from 'dayjs';
import { useCallback, useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { PicklistInput } from '../../platform/FieldInput';
import { errorText, Loading, useActions, usePick } from '../workforce/people/helpers';
import { addDay, hm, parseHours, type GridRow, type WeekView } from './types';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice } from '../../ui/Page';

const keyOf = (r: GridRow) => [r.activity, r.funding_source_id, r.program_id ?? '', r.cost_code ?? ''].join('|');
const total = (rows: GridRow[], day?: string) => rows.reduce((n, r) => n + (day ? r.minutes[day] ?? 0 : Object.values(r.minutes).reduce((a, b) => a + b, 0)), 0);

export function StaffTime({ week, onWeek }: { week: string | null; onWeek: (day: string) => void }) {
  const q = useQuery({ queryKey: ['time', 'week', week], queryFn: () => api<WeekView>(`/api/time/staff-time${week ? `?week=${week}` : ''}`) });
  return <Loading query={q}>{(v) => <Week key={`${v.days[0]}:${q.dataUpdatedAt}`} view={v} onWeek={onWeek} />}</Loading>;
}

function Week({ view, onWeek }: { view: WeekView; onWeek: (day: string) => void }) {
  const { modal } = App.useApp(); const act = useActions(); const pick = usePick(); const narrow = !Grid.useBreakpoint().md;
  const [rows, setRows] = useState<GridRow[]>(view.rows); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [edit, setEdit] = useState<number | 'new' | null>(null); const [day, setDay] = useState(view.days.includes(view.today) ? view.today : view.days[0]!);
  const put = (next: GridRow[]) => { setRows(next); setDirty(true); };
  // What was typed in a box and is no time: it stays there, and nothing is saved while it does.
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const note = useCallback((key: string, text: string | null) => setWrong((w) => { if (text === null ? !(key in w) : w[key] === text) return w; const next = { ...w }; if (text === null) delete next[key]; else next[key] = text; return next; }), []);
  const move = (to: string) => { if (dirty || Object.keys(wrong).length) modal.confirm({ title: 'Discard your changes?', content: 'The hours you typed this week are not saved.', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: () => onWeek(to) }); else onWeek(to); };
  const merge = (more: GridRow[], what: string) => { const have = new Set(rows.map(keyOf)); const add = more.filter((r) => !have.has(keyOf(r))); if (!add.length) { void act.message.info(what); return; } put([...rows, ...add]); };
  const save = async () => {
    const bad = rows.flatMap((r) => view.days.filter((d) => `${keyOf(r)}|${d}` in wrong).map((d) => `${dayjs(d).format('dddd')}: ${wrong[`${keyOf(r)}|${d}`]} is not a time of one day.`));
    if (bad.length) { setProblem(`${bad.join(' ')} Type it like 1.5 or 1:30. Nothing was saved.`); return; }
    setBusy(true); setProblem(null); try { await api('/api/time/staff-time', { method: 'PUT', json: { week: view.days[0], rows: rows.filter((r) => total([r]) > 0) } }); setDirty(false); void act.message.success('Staff time saved'); } catch (e) { setProblem(errorText(e)); setBusy(false); } };
  const shown = narrow ? [day] : view.days; const source = (id: string) => view.sources.find((s) => s.id === id)?.name ?? 'Funding source'; const program = (id: string | null) => view.programs.find((p) => p.id === id)?.name;
  const label = (r: GridRow, i: number) => (
    <button type="button" className="tm-row-name" onClick={() => setEdit(i)}><strong>{pick('staff_activity', r.activity)}</strong><span>{[source(r.funding_source_id), program(r.program_id), pick('wf_cost_code', r.cost_code)].filter(Boolean).join(' · ')}</span>{r.note && <span>{r.note}</span>}</button>
  );
  const empty = rows.length === 0 && !dirty;
  const fill = <Dropdown trigger={['click']} menu={{ items: [{ key: 'week', icon: <Icon name="copy" />, label: 'Copy rows from last week', onClick: () => merge(view.last_week, 'No other rows last week') }, { key: 'notes', icon: <Icon name="note" />, label: 'Add hours from my notes', onClick: () => merge(view.from_notes, 'No other hours in your notes this week') }] }}><Button>Last week or notes<Icon name="down" /></Button></Dropdown>;
  return (
    <div className="tm-stack l-flex l-col l-g16 l-min0">
      <div className="cp-bar">
        <div className="tm-period">
          <Button shape="circle" icon={<Icon name="left" />} aria-label="Previous week" onClick={() => move(addDay(view.days[0]!, -7))} /><strong>{formatDate(view.days[0])} to {formatDate(view.days[6])}</strong><Button shape="circle" icon={<Icon name="right" />} aria-label="Next week" disabled={view.days[6]! >= view.today} onClick={() => move(addDay(view.days[0]!, 7))} />
          {!view.days.includes(view.today) && <Button type="link" size="small" onClick={() => move(view.today)}>This week</Button>}
        </div>
        {!empty && <div className="tm-actions">{fill}<Button icon={<Icon name="plus" />} onClick={() => setEdit('new')}>Add row</Button><Button type="primary" disabled={!dirty && !Object.keys(wrong).length} loading={busy} onClick={() => void save()}>Save</Button></div>}
      </div>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      {view.locked.length > 0 && <Notice of={[{ tone: 'info', title: 'Your time card is approved for part of this week. An approver must reopen it before staff time can change.' }]} />}
      {narrow && !empty && <Segmented block value={day} onChange={(v) => setDay(String(v))} options={view.days.map((d) => ({ value: d, label: <span className="tm-day-tab">{dayjs(d).format('dd')}<b>{dayjs(d).format('D')}</b></span> }))} />}
      {empty ? <Nothing sign="clock" title="No staff time this week" action={<div className="tm-actions"><Button type="primary" icon={<Icon name="plus" />} onClick={() => setEdit('new')}>Add row</Button>{fill}</div>}>A row is one activity and its funding source, with the hours of each day.</Nothing> : rows.length === 0 ? null : (
        <div className="tm-grid-wrap">
          <table className="tm-grid">
            <thead><tr><th scope="col">Activity</th>{shown.map((d) => <th key={d} scope="col" className={d === view.today ? 'tm-now' : undefined}>{dayjs(d).format('ddd')}<span>{dayjs(d).format('MMM D')}</span></th>)}{!narrow && <th scope="col">Total</th>}<th aria-label="Actions" /></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={keyOf(r)}>
                <th scope="row">{label(r, i)}</th>
                {shown.map((d) => <td key={d}><HoursCell label={`${pick('staff_activity', r.activity)}, ${formatDate(d)}`} value={r.minutes[d] ?? 0} typed={wrong[`${keyOf(r)}|${d}`]} onWrong={(t) => note(`${keyOf(r)}|${d}`, t)} disabled={d > view.today || view.locked.includes(d)} onChange={(m) => put(rows.map((x, j) => (j === i ? { ...x, minutes: { ...x.minutes, [d]: m } } : x)))} /></td>)}
                {!narrow && <td className="tm-sum">{hm(total([r]))}</td>}
                <td><Button type="text" size="small" icon={<Icon name="trash" />} aria-label="Remove row" disabled={view.locked.some((d) => r.minutes[d])} onClick={() => put(rows.filter((_, j) => j !== i))} /></td>
              </tr>
            ))}</tbody>
            <tfoot>
              <tr><th scope="row">Total</th>{shown.map((d) => <td key={d} className="tm-sum">{hm(total(rows, d))}</td>)}{!narrow && <td className="tm-sum">{hm(total(rows))}</td>}<td /></tr>
              {view.clock && <tr className="tm-clocked"><th scope="row">Clocked</th>{shown.map((d) => <td key={d} className={Math.abs((view.clocked[d] ?? 0) - total(rows, d)) >= 1 && d < view.today ? 'tm-off' : undefined}>{hm(view.clocked[d] ?? 0)}</td>)}{!narrow && <td>{hm(view.days.reduce((n, d) => n + (view.clocked[d] ?? 0), 0))}</td>}<td /></tr>}
            </tfoot>
          </table>
        </div>
      )}
      {edit !== null && <RowDialog view={view} row={edit === 'new' ? null : rows[edit]!} taken={rows.filter((_, i) => i !== edit).map(keyOf)} onClose={() => setEdit(null)} onSave={(r) => { put(edit === 'new' ? [...rows, r] : rows.map((x, i) => (i === edit ? r : x))); setEdit(null); }} />}
    </div>
  );
}

function HoursCell({ value, label, disabled, onChange, onWrong, typed }: { typed?: string; value: number; label: string; disabled: boolean; onChange: (minutes: number) => void; onWrong: (text: string | null) => void }) {
  const [text, setText] = useState<string | null>(typed ?? null); const parsed = text === null ? value : parseHours(text); const wrong = parsed === null || parsed > 1440;
  const leave = () => { if (text === null) return; onWrong(wrong ? text.trim() : null); if (!wrong) { if (parsed !== value) onChange(parsed!); setText(null); } };
  return <Input className="tm-hours" inputMode="decimal" aria-label={label} status={wrong ? 'error' : undefined} title={wrong ? 'Enter hours, such as 1.5 or 1:30.' : undefined} disabled={disabled} placeholder="0" value={text ?? (value ? hm(value) : '')} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={leave} onPressEnter={leave} />;
}

function RowDialog({ view, row, taken, onClose, onSave }: { view: WeekView; row: GridRow | null; taken: string[]; onClose: () => void; onSave: (r: GridRow) => void }) {
  const [form] = Form.useForm(); const [problem, setProblem] = useState<string | null>(null); const last = view.rows[0] ?? view.last_week[0]; const sources = view.sources.filter((s) => s.active || s.id === row?.funding_source_id);
  const start = row ?? { activity: undefined, funding_source_id: last?.funding_source_id ?? (sources.length === 1 ? sources[0]!.id : undefined), program_id: last?.program_id ?? (view.programs.length === 1 ? view.programs[0]!.id : undefined), cost_code: last?.cost_code, note: undefined };
  const done = (v: { activity: string; funding_source_id: string; program_id?: string; cost_code?: string; note?: string }) => { const next: GridRow = { activity: v.activity, funding_source_id: v.funding_source_id, program_id: v.program_id ?? null, cost_code: v.cost_code?.trim() || null, note: v.note?.trim() || null, minutes: row?.minutes ?? {} }; if (taken.includes(keyOf(next))) setProblem('This row is already in the week.'); else onSave(next); };
  return (
    <Modal open title={row ? 'Edit row' : 'Add row'} okText={row ? 'Done' : 'Add'} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ ...start, program_id: start.program_id ?? undefined }} onFinish={(v) => done(v as never)} onValuesChange={(c: { funding_source_id?: string; program_id?: string }) => { if ('funding_source_id' in c || 'program_id' in c) form.setFieldValue('cost_code', usualCode(view.cost_defaults, sources.find((s) => s.id === form.getFieldValue('funding_source_id')), form.getFieldValue('program_id') as string | undefined)); }}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form.Item name="activity" label="Activity" rules={[{ required: true, message: 'Activity is required.' }]}><PicklistInput picklist="staff_activity" /></Form.Item>
        <Form.Item name="funding_source_id" label="Funding source" rules={[{ required: true, message: 'Funding source is required.' }]}><Select showSearch optionFilterProp="label" options={sources.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>
        <div className="cp-two"><Form.Item name="program_id" label="Program"><Select allowClear showSearch optionFilterProp="label" options={view.programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item><CostCodeField codes={view.cost_codes} current={row?.cost_code} /></div>
        <Form.Item name="note" label="Note" extra="Leave out member names."><Input maxLength={300} /></Form.Item>
      </Form>
      {row && <Typography.Text type="secondary">{hm(total([row]))} this week</Typography.Text>}
    </Modal>
  );
}
