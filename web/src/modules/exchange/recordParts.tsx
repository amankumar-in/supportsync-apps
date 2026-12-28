// What plan files add to other records: the state's population flags on a case, and on a member which values a plan's file gave.
import { ApiError } from '../../lib/api';
import { LoadError } from '../clinical/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { Choose } from '../../ui/Choose';
import { Facts, Panel, Side } from '../../ui/Page';
import { FormDialog } from '../billing/shared';
import { act } from '../cards/data';
import { paths } from './shared';

interface Flags { applies: boolean; group: string; flags: Array<{ key: string; label: string; answer: string | null; confirmed: boolean }> }
const WORD: Record<string, string> = { yes: 'Yes', no: 'No', unknown: 'Not recorded' };
/** The populations a return file reports for a case. A person records them; a file never guesses. */
export function CasePopulations({ episode }: { episode: RecordRow }) {
  const { can } = useMeta(); const client = useQueryClient(); const [open, setOpen] = useState(false); const key = ['exchange', 'populations', episode.id, episode.updated_at]; const query = useQuery({ queryKey: key, queryFn: () => act<Flags>('show_population_flags', { episode_id: episode.id }) }); const d = query.data;
  if (query.error && !(query.error instanceof ApiError && query.error.status === 403)) return <Side title="Populations in plan files"><LoadError error={query.error} onRetry={() => void query.refetch()} /></Side>;
  if (!d?.applies) return null;
  const missing = d.flags.filter((f) => !f.answer).length; const yes = d.flags.filter((f) => f.answer === 'yes').map((f) => f.label);
  return (
    <Side title="Populations in plan files" extra={can('episode.edit') && !episode.closed_on && <Button size="small" onClick={() => setOpen(true)}>Edit</Button>}>
      <Facts items={[/* "None" only once every one was answered: before that it read as a contradiction of the population on the case. */ ['Yes', yes.length ? yes.join('; ') : missing ? null : 'None'], ['Not recorded', missing ? `${missing} of ${d.flags.length}` : null]]} />
      {open && <FormDialog<{ flags: Record<string, 'yes' | 'no' | 'unknown'>; evidence?: string }> title="Populations in plan files" ok="Save" wide initial={{ flags: Object.fromEntries(d.flags.map((f) => [f.key, (f.answer ?? 'unknown') as 'yes'])), evidence: String(episode.populations_evidence ?? '') || undefined }} onClose={() => setOpen(false)}
        onSave={async (v) => { const changed = Object.fromEntries(Object.entries(v.flags).filter(([k, x]) => x !== (d.flags.find((f) => f.key === k)?.answer ?? 'unknown'))); await act('set_population_flags', { episode_id: episode.id, flags: changed, evidence: v.evidence || null }); void client.invalidateQueries(); }}>
        {(form) => <>{d.flags.map((f) => <Form.Item key={f.key} name={['flags', f.key]} label={f.label}><Choose options={(['yes', 'no', 'unknown'] as const).map((value) => ({ value, label: WORD[value]! }))} /></Form.Item>)}
          <Form.Item noStyle shouldUpdate>{() => <Form.Item name="evidence" label="Evidence" rules={[{ required: Object.values((form.getFieldValue('flags') ?? {}) as Record<string, string>).includes('yes'), message: 'Evidence is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} /></Form.Item>}</Form.Item></>}
      </FormDialog>}
    </Side>
  );
}

interface Source { field: string; value: string; plan: string | null; file_id: string; file: string; on: string; row: number | null }
export function PlanValues({ memberId }: { memberId: string }) {
  const { field, option } = useMeta(); const query = useQuery({ queryKey: ['exchange', 'sources', memberId], queryFn: () => act<{ values: Source[]; may_open: boolean }>('show_plan_file_sources', { member_id: memberId }) }); const d = query.data;
  if (query.error && !(query.error instanceof ApiError && query.error.status === 403)) return <Panel title="From plan files"><LoadError error={query.error} onRetry={() => void query.refetch()} /></Panel>;
  if (!d?.values.length) return null;
  const files = [...new Map(d.values.map((v) => [v.file_id, v])).values()];
  return <Panel title="From plan files"><Facts items={files.map((f) => [<span key={f.file_id}>{f.plan ?? 'Health plan'}, {formatDate(f.on)}</span>, <span key="v">{d.values.filter((v) => v.file_id === f.file_id).map((v) => { const f2 = field('member', v.field); const name = f2?.label ?? 'Last primary care visit'; const said = !v.value ? '' : /^\d{4}-\d{2}-\d{2}/.test(v.value) ? formatDate(v.value) : option(f2?.picklist, v.value)?.label ?? v.value; return said ? `${name}: ${said}` : name; }).join('; ')}{d.may_open && <span className="bl-under"><Link to={paths.file(f.file_id)}>{f.file}</Link>{f.row ? `, row ${f.row}` : ''}</span>}</span>] as [React.ReactNode, React.ReactNode])} /></Panel>;
}
