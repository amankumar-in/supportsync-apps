// Health plans and programs added beside those the product ships with. They appear in readiness, plan forms and every agency's lists at once, with nothing researched yet.
import { Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { DataTable } from '../../platform/DataTable';
import { Nothing, Section } from '../../ui/Page';
import { useConsole } from '../api';
import { Problem, QueryState } from '../bits';
import { useSave } from '../useSave';

interface Entry { key: string; name: string; shortName?: string; agencies: number }
interface Data { plans: Array<{ id: string; name: string; shortName: string; agencies: number }>; programs: Array<{ key: string; name: string; agencies: number }> }
type Open = { kind: 'plans' | 'programs'; row: Entry | null };
const WORD = { plans: 'health plan', programs: 'program' } as const;

export function Added() {
  const query = useConsole<Data>(['readiness-setup', 'added'], '/api/console/readiness/added'); const [open, setOpen] = useState<Open | null>(null);
  const table = (kind: Open['kind'], rows: Entry[]) => {
    const add = <Button size="small" onClick={() => setOpen({ kind, row: null })}>{`Add ${WORD[kind]}`}</Button>;
    return (
      <Section title={kind === 'plans' ? 'Health plans' : 'Programs'} count={rows.length} extra={rows.length > 0 && add}>
        <DataTable<Entry> rowKey="key" pagination={false} dataSource={rows} opens={{ run: (row) => setOpen({ kind, row }) }} cards={['agencies']} locale={{ emptyText: <Nothing title={kind === 'plans' ? 'No added health plans' : 'No added programs'} action={add} /> }} columns={[
          { title: 'Name', key: 'name', render: (_, r) => <b>{r.name}</b> }, ...(kind === 'plans' ? [{ title: 'Short name', key: 'short', render: (_: unknown, r: Entry) => r.shortName }] : []), { title: 'Agencies', key: 'agencies', render: (_, r) => r.agencies },
        ]} />
      </Section>
    );
  };
  return (
    <QueryState query={query}>
      {(d) => <>{table('plans', d.plans.map((p) => ({ ...p, key: p.id })))}{table('programs', d.programs)}{open && <Edit open={open} onClose={() => setOpen(null)} />}</>}
    </QueryState>
  );
}

function Edit({ open: { kind, row }, onClose }: { open: Open; onClose: () => void }) {
  const [form] = Form.useForm(); const { save, busy, problem } = useSave(); const title = row ? `Rename ${WORD[kind]}` : `Add ${WORD[kind]}`; const url = `/api/console/readiness/${kind}`; const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
  const submit = async (v: Record<string, unknown>) => { if (await save(row ? `${url}/${row.key}` : url, row ? 'PUT' : 'POST', v, row ? 'Name saved' : kind === 'plans' ? 'Health plan added' : 'Program added')) onClose(); };
  return (
    <Modal open width={480} title={title} okText={title} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={row ?? {}} onFinish={(v) => void submit(v)}>
        <Form.Item name="name" label="Name" rules={need('Name')}><Input maxLength={kind === 'plans' ? 160 : 120} /></Form.Item>
        {kind === 'plans' && <Form.Item name="shortName" label="Short name" rules={need('Short name')}><Input maxLength={40} /></Form.Item>}
      </Form>
    </Modal>
  );
}
