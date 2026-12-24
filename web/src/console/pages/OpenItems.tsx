import { Form, Modal, Select, Tag } from 'antd';
import { useState } from 'react';
import { count, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole, useOperator } from '../api';
import { Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

interface Item { key: string; cellId: string; itemId: string; item: string; owner: 'agency' | 'supportsync' | 'both'; agencyId: string; agencyName: string; planName: string; programName: string; ownerId: string | null; ownerName: string | null; dueOn: string | null; overdue: boolean; ageDays: number }
type Person = { user_id: string; name: string };
interface Data { items: Item[]; operators: Person[]; administrators: Record<string, Person[]> }

const SIDE = (i: Item) => (i.owner === 'agency' ? i.agencyName : i.owner === 'supportsync' ? 'SupportSync' : 'Either side');

/** Every checklist item still open, whose it is and how long the health plan has been waiting (CONS-116). */
export function OpenItems() {
  const query = useConsole<Data>(['readiness', 'open-items'], '/api/console/readiness/open-items');
  const may = useOperator().data?.keys.includes('readiness.manage') ?? false;
  const [giving, setGiving] = useState<Item | null>(null);
  const { save, busy, problem, clear } = useSave();
  const [form] = Form.useForm();
  return (
    <QueryState query={query}>
      {(d) => (
        <>
          <DataTable<Item> cards={['Agency', 'Owner', 'Due']} rowKey="key" pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} dataSource={d.items}
            opens={may ? { run: (i) => { clear(); setGiving(i); } } : null} locale={{ emptyText: 'No open items' }}
            columns={[
              { title: 'Item', dataIndex: 'item', render: (v: string) => <strong>{v}</strong> },
              { title: 'Agency', dataIndex: 'agencyName', sorter: (a, b) => a.agencyName.localeCompare(b.agencyName) },
              { title: 'Health plan', render: (_, i) => `${i.planName} · ${i.programName}` },
              { title: 'Owner', sorter: (a, b) => (a.ownerName ?? '').localeCompare(b.ownerName ?? ''), render: (_, i) => i.ownerName ?? SIDE(i) },
              { title: 'Due', sorter: (a, b) => (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999'), render: (_, i) => (i.dueOn ? <>{formatDate(i.dueOn)} {i.overdue && <Tag color="red">Overdue</Tag>}</> : '') },
              { title: 'Age', defaultSortOrder: 'descend', sorter: (a, b) => a.ageDays - b.ageDays, render: (_, i) => count(i.ageDays, 'day') },
            ]} />
          <Modal open={Boolean(giving)} title="Assign item" okText="Assign" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setGiving(null)} destroyOnHidden>
            <Problem error={problem} />
            {giving && (
              <>
                <p>{giving.item}</p>
                <Form form={form} layout="vertical" preserve={false} initialValues={{ userId: giving.ownerId ?? undefined, dueOn: giving.dueOn }}
                  onFinish={async (v) => { if (await save(`/api/console/cells/${giving.cellId}/checks/${giving.itemId}/owner`, 'PUT', v, 'Item assigned')) setGiving(null); }}>
                  <Form.Item name="userId" label="Owner" rules={[{ required: true, message: 'Owner is required.' }]}>
                    <Select showSearch optionFilterProp="label" options={[
                      ...(giving.owner === 'agency' ? [] : [{ label: 'SupportSync', options: d.operators.map((p) => ({ value: p.user_id, label: p.name })) }]),
                      ...(giving.owner === 'supportsync' ? [] : [{ label: giving.agencyName, options: (d.administrators[giving.agencyId] ?? []).map((p) => ({ value: p.user_id, label: p.name })) }]),
                    ]} />
                  </Form.Item>
                  <Form.Item name="dueOn" label="Due date" rules={[{ required: true, message: 'Due date is required.' }]}><DayInput /></Form.Item>
                </Form>
              </>
            )}
          </Modal>
        </>
      )}
    </QueryState>
  );
}
