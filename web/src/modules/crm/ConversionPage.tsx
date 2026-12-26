// Admin › CRM settings › Lead conversion: which lead fields go along to the records a conversion makes (precedent: Salesforce lead field mapping).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { States, useUnsavedView } from '../../platform/Views';
import { CrmFrame } from './Frame';
import { App, Button, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice, Page, Section } from '../../ui/Page';
import { AskAdmin } from '../../platform/denied';
import '../../styles/crm.css';

interface Pair { from?: string; to?: string }
interface Target { key: string; label: string; own: Pair[]; fixed: Array<{ from: string; to: string }>; from: Array<{ key: string; label: string; custom: boolean; fits: string[] }>; to: Array<{ key: string; label: string; custom: boolean }> }

export function ConversionPage() {
  const { can } = useMeta(); const q = useQuery({ queryKey: ['lead-field-map'], queryFn: () => act<{ targets: Target[] }>('get_lead_field_map'), enabled: can('setup.customize') });
  if (!can('setup.customize')) return <Page><Nothing title="You cannot open lead conversion"><AskAdmin /></Nothing></Page>;
  if (q.isLoading) return <Page><Skeleton active /></Page>;
  if (!q.data) return <Page><Nothing title="Lead conversion could not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Page>;
  return <Editor targets={q.data.targets} />;
}

function Editor({ targets }: { targets: Target[] }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [key, setKey] = useState(targets[0]!.key); const [all, setAll] = useState<Record<string, Pair[]>>(() => Object.fromEntries(targets.map((t) => [t.key, t.own])));
  const [changed, setChanged] = useState(false); useUnsavedView(changed); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const target = targets.find((t) => t.key === key)!; const rows = all[key]!; const set = (next: Pair[]) => { setAll({ ...all, [key]: next }); setChanged(true); };
  const save = async () => {
    setBusy(true); setProblem(null);
    try { await act('save_lead_field_map', all); setChanged(false); await client.invalidateQueries({ queryKey: ['lead-field-map'] }); message.success('Field mapping saved'); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save the field mapping.'); } finally { setBusy(false); }
  };
  return (
    <CrmFrame actions={changed && <Button type="primary" loading={busy} disabled={Object.values(all).some((list) => list.some((p) => !p.from || !p.to))} onClick={() => void save()}>Save mapping</Button>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <div className="ss-list-toolbar"><States value={key} go={setKey} keeps options={targets.map((t) => ({ value: t.key, label: t.label }))} /></div>
      <Section title="Your fields" count={rows.length} extra={<Button onClick={() => set([...rows, {}])}>Add field</Button>}>
        {rows.length === 0 ? <Nothing title="No fields added" /> : (
          <div className="l-grid l-g8">
            {rows.map((p, i) => {
              const from = target.from.find((f) => f.key === p.from); const taken = rows.filter((_, j) => j !== i).map((x) => x.to); const to = target.to.filter((f) => from?.fits.includes(f.key) && !taken.includes(f.key)); const put = (next: Pair) => set(rows.map((x, j) => (j === i ? next : x)));
              return (
                <div key={i} className="crm-pair">
                  <Select aria-label="Lead field" placeholder="Lead field" value={p.from} options={target.from.map((f) => ({ value: f.key, label: f.label }))} showSearch={searchBox(target.from.length)} onChange={(v: string) => { const fits = target.from.find((f) => f.key === v)?.fits ?? []; put({ from: v, to: p.to && fits.includes(p.to) ? p.to : fits.includes(v) && !taken.includes(v) ? v : undefined }); }} />
                  <Icon name="right" size={12} />
                  <Select aria-label={`${target.label} field`} placeholder={`${target.label} field`} disabled={!from} value={p.to} options={to.map((f) => ({ value: f.key, label: f.label }))} showSearch={searchBox(to.length)} notFoundContent="No field of the same type" onChange={(v: string) => put({ ...p, to: v })} />
                  <Button type="text" icon={<Icon name="close" />} aria-label="Remove field" onClick={() => set(rows.filter((_, j) => j !== i))} />
                </div>
              );
            })}
          </div>
        )}
      </Section>
      <Section title="Standard fields" count={target.fixed.length}>
        <DataTable rowKey="to" size="small" pagination={false} opens={null} dataSource={target.fixed} columns={[{ title: 'Lead', dataIndex: 'from', render: (v: string) => <b>{v}</b> }, { title: target.label, dataIndex: 'to' }]} />
      </Section>
    </CrmFrame>
  );
}
