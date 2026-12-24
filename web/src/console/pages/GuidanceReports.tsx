import { Form, Input, Modal, Tag } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole, useOperator } from '../api';
import { Problem, QueryState } from '../bits';
import { useSave } from '../useSave';

interface Row { id: string; kind: 'wrong' | 'gap'; note: string; status: 'open' | 'answered'; reply: string | null; created_at: string; agency: string; documents: string[] }

/** What agencies reported about answers from the library. */
export function GuidanceReports() {
  const query = useConsole<{ reports: Row[] }>(['guidance', 'reports'], '/api/console/guidance/reports'); const may = useOperator().data?.keys.includes('readiness.manage') ?? false;
  const [open, setOpen] = useState<Row | null>(null); const { save, busy, problem, clear } = useSave(); const [form] = Form.useForm();
  return (
    <QueryState query={query}>{({ reports }) => (
      <>
        <DataTable<Row> cards={['Agency', 'Status']} rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} dataSource={reports} locale={{ emptyText: 'No reports' }}
          opens={may ? { run: (r) => { clear(); setOpen(r); } } : null}
          columns={[
            { title: 'Note', dataIndex: 'note', render: (v: string) => <strong>{v}</strong> },
            { title: 'Type', render: (_, r) => (r.kind === 'wrong' ? 'Wrong answer' : 'Gap') },
            { title: 'Agency', dataIndex: 'agency' },
            { title: 'Cited', render: (_, r) => r.documents.map((d) => <div key={d}>{d}</div>) },
            { title: 'Reported', render: (_, r) => formatDate(r.created_at) },
            { title: 'Status', render: (_, r) => (r.status === 'open' ? <Tag color="gold">Open</Tag> : <Tag>Answered</Tag>) },
          ]} />
        <Modal open={Boolean(open)} title="Answer report" okText="Send answer" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setOpen(null)} destroyOnHidden>
          <Problem error={problem} />
          {open && (
            <>
              <p>{open.note}</p>
              <Form form={form} layout="vertical" preserve={false} initialValues={{ reply: open.reply ?? '' }} onFinish={async (v) => { if (await save(`/api/console/guidance/reports/${open.id}`, 'POST', v, 'Answer sent')) setOpen(null); }}>
                <Form.Item name="reply" label="Answer" rules={[{ required: true, whitespace: true, message: 'Answer is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 3 }} /></Form.Item>
              </Form>
            </>
          )}
        </Modal>
      </>
    )}</QueryState>
  );
}
