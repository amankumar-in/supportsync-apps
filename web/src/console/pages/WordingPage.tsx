// The Spanish of the member website beside its English, and who read it. At a real agency a part is shown in Spanish only after a named person read exactly these words. Precedent: reviewer sign-off in translation management.
import { Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { fingerprint, rightsPairs, type Pair } from '../../portal/rights-words';
import { Page, Section, Status } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { DayInput } from '../DayInput';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';

interface Review { part: string; fingerprint: string; reviewer: string; qualification: string; reviewed_on: string; recorded_by_name: string }
export function WordingPage() {
  const query = useConsole<{ reviews: Review[] }>(['wording'], '/api/console/wording'); const may = useOperator().data?.keys.includes('operations.manage') ?? false; const [open, setOpen] = useState(false); const pairs = rightsPairs(); const print = fingerprint(pairs);
  return (
    <Page>
      <PageHead title="Spanish wording" actions={may ? <Button type="primary" onClick={() => setOpen(true)}>Record review</Button> : undefined} />
      <QueryState query={query}>{(d) => { const r = d.reviews.find((x) => x.part === 'rights'); const current = r?.fingerprint === print; return (
        <Section title="Records requests and grievances">
          <p>{current ? <Status tone="good">Reviewed</Status> : <Status tone="warn">{r ? 'Changed since the review' : 'Not reviewed'}</Status>} {r && `${r.reviewer}, ${r.qualification}, ${formatDate(r.reviewed_on)}`}{!current && ' Members of real agencies see this part in English.'}</p>
          <DataTable<Pair> rowKey="key" opens={null} dataSource={pairs} pagination={false} cards={['Spanish']} columns={[{ title: 'English', dataIndex: 'en', key: 'en', width: '50%' }, { title: 'Spanish', dataIndex: 'es', key: 'es', render: (v: string) => <span lang="es">{v}</span> }]} />
        </Section>
      ); }}</QueryState>
      {open && <ReviewDialog pairs={pairs} print={print} onClose={() => setOpen(false)} />}
    </Page>
  );
}
function ReviewDialog({ pairs, print, onClose }: { pairs: Pair[]; print: string; onClose: () => void }) {
  const [form] = Form.useForm(); const { save, busy, problem } = useSave();
  const go = async () => { const v = await form.validateFields().catch(() => null) as Record<string, unknown> | null; if (v && await save('/api/console/wording', 'POST', { ...v, part: 'rights', fingerprint: print, words: pairs }, 'Review recorded')) onClose(); };
  return <Modal open title="Record review of Spanish wording" okText="Record review" confirmLoading={busy} onOk={() => void go()} onCancel={onClose} destroyOnHidden>
    <Form form={form} layout="vertical">
      <Form.Item name="reviewer" label="Reviewer" rules={[{ required: true, whitespace: true, message: 'Reviewer is required.' }]}><Input maxLength={160} /></Form.Item>
      <Form.Item name="qualification" label="Qualification" rules={[{ required: true, whitespace: true, message: 'Qualification is required.' }]}><Input maxLength={300} placeholder="Certified translator, English to Spanish" /></Form.Item>
      <Form.Item name="reviewed_on" label="Date reviewed" rules={[{ required: true, message: 'Date reviewed is required.' }]}><DayInput /></Form.Item>
    </Form>
    <Problem error={problem} />
  </Modal>;
}
