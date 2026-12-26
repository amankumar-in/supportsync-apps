// The numbers and choices of a program that differ by health plan: the value in effect, where it comes from and whether the plan confirmed it. A row opens the value with its source and its past.
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Nothing, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { LocationNotice } from './LocationNotice';
import { Ask } from './Ask';
import { need } from './FormPanel';
import { RulePanel } from './RulePanel';

export interface Rule {
  key: string; label: string; value: string | null; text: string; confirmed: boolean; from: 'plan' | 'program' | 'start'; sourceLabel: 'LAW' | 'PLAN' | 'SS' | 'TV' | 'AGENCY'; source: string | null; id: string | null; effective_from: string | null; effective_to: string | null; confirmed_on: string | null;
  group: string; type: 'number' | 'yes_no' | 'choice' | 'text'; unit: string | null; choices: Array<{ value: string; label: string }> | null; min: number | null; max: number | null; next: { id: string; value: string; from: string } | null;
}
interface View { program: { id: string; name: string }; plans: Array<{ id: string; name: string; cases: number; own: number }>; today: string; can_edit: boolean; rules: Rule[]; open: number }

export const standing = (r: Pick<Rule, 'confirmed' | 'from' | 'sourceLabel' | 'value'>) => (r.confirmed ? <Status tone="good">Confirmed</Status> : r.from === 'start' && r.sourceLabel === 'SS' ? <Status tone="none">Agency reminder</Status> : <Status tone="warn">Not confirmed</Status>);

export function Rules({ programId }: { programId: string }) {
  const [params, setParams] = useSearchParams(); const [open, setOpen] = useState<Rule | null>(null); const [copying, setCopying] = useState(false); const plan = params.get('plan'); const only = params.get('show') === 'open'; const phone = useSize() === 'phone';
  const put = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const q = useQuery({ queryKey: ['program', programId, 'rules', plan], queryFn: () => act<View>('show_program_rules', { program_id: programId, payer_id: plan }), placeholderData: (p) => p }); const d = q.data;
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (q.error || !d) return <Nothing title="Rules could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  if (!d.rules.length) return <Nothing title="No rules for this type of program" />;
  const planName = d.plans.find((p) => p.id === plan)?.name ?? null; const rows = only ? d.rules.filter((r) => !r.confirmed) : d.rules;
  const others = d.plans.filter((p) => p.id !== plan && p.own > 0);
  return (
    <>
      <div className="pr-filters l-flex l-wrap l-g8 ss-gap-bottom">
        <Select aria-label="Health plan" value={plan ?? ''} onChange={(v) => put('plan', v || null)} showSearch={searchBox(d.plans.length + 1)} options={[{ value: '', label: 'All health plans' }, ...d.plans.map((p) => ({ value: p.id, label: p.own ? `${p.name} (${p.own} of its own)` : p.name }))]} />
        <Choose view label="Rules to show" value={only ? 'open' : 'all'} onChange={(v) => put('show', v === 'open' ? 'open' : null)} options={[{ value: 'all', label: `All (${d.rules.length})` }, { value: 'open', label: `Not confirmed (${d.open})` }]} />
        {plan && d.can_edit && others.length > 0 && <Button onClick={() => setCopying(true)}>Copy rule list</Button>}
      </div>
      <DataTable<Rule> rowKey="key" dataSource={rows} pagination={false} opens={{ run: setOpen }} cards={['value', 'status']} locale={{ emptyText: <Nothing title="Every rule is confirmed" /> }} columns={[
        { title: 'Rule', key: 'rule', render: (_, r) => <><b>{r.label}</b><small className="pr-sub">{r.group}</small></> },
        { title: 'Value', key: 'value', render: (_, r) => <>{r.value === null ? <span className="l-quiet">{r.id ? 'Not yet researched' : 'Not known'}</span> : r.text}{r.next && <small className="pr-sub">{r.next.value} from {formatDate(r.next.from)}</small>}</> },
        ...(phone ? [] : [{ title: 'Source', key: 'source', render: (_: unknown, r: Rule) => <>{r.value === null ? null : <>{r.source ?? <span className="l-quiet">None</span>}<small className="pr-sub">{r.from === 'plan' ? `For ${planName ?? 'this plan'}` : r.from === 'program' ? 'For all health plans' : 'Default'}</small></>}</> }]),
        { title: 'Status', key: 'status', render: (_, r) => (r.value !== null ? standing(r) : d.can_edit ? <Button type="link" size="small" className="pr-add" onClick={() => setOpen(r)}>Add value</Button> : null) },
      ]} />
      {d.rules.some((r) => r.key === 'visit_location' && r.value === 'yes') && <LocationNotice />}
      {copying && plan && (
        <Ask title="Copy rule list" ok="Copy rule list" done="Rules added" onClose={() => setCopying(false)} run={(v) => act('copy_rule_list', { program_id: programId, from_payer_id: v.from, to_payer_id: plan })}>
          <p className="pr-lead">The rules are added for {planName} without their values.</p>
          <Form.Item name="from" label="Copy from" rules={need('Copy from')}><Select showSearch={searchBox(others.length)} options={others.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        </Ask>
      )}
      {open && <RulePanel rule={open} programId={programId} plan={plan ? { id: plan, name: planName ?? 'this plan' } : null} today={d.today} canEdit={d.can_edit} onClose={() => setOpen(null)} />}
    </>
  );
}
