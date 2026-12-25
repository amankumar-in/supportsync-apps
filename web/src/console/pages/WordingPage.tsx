// The Spanish of the product beside its English: which parts a named person read, what was corrected, and what is approved. At a real agency members read a part in Spanish only while it is approved.
// Precedent: the job list and the review step of translation management (Phrase, Crowdin): text beside text, changed ones first, a file for the translator.
import { Button, Dropdown, Form, Input, Modal, Popconfirm, Radio, Space, Tabs, Typography, Upload } from 'antd';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { parseCsv } from '../../lib/csv';
import { formatDate, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Page, Section, Status } from '../../ui/Page';
import { cdownload, useConsole, useOperator } from '../api';
import { DayInput } from '../DayInput';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';

type State = 'not_reviewed' | 'changed' | 'reviewed' | 'approved';
interface Part { key: string; name: string; about: string; critical: boolean; texts: number; critical_texts: number; corrections: number; state: State; review: { fingerprint: string; reviewer: string; qualification: string; reviewed_on: string; approved_by_name: string | null; approved_at: string | null } | null }
interface Row { key: string; en: string; es: string; critical: boolean; changed: boolean; glossary: string[]; correction: { id: string; es: string; note: string | null; translator: string } | null }
const STATES: Record<State, ['good' | 'warn' | 'info' | 'none', string]> = { approved: ['good', 'Approved'], reviewed: ['info', 'Reviewed'], changed: ['warn', 'Changed since the review'], not_reviewed: ['none', 'Not reviewed'] };
const must = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];

export function WordingPage() {
  const query = useConsole<{ parts: Part[]; glossary: Array<{ en: string; es: string; why: string }> }>(['wording'], '/api/console/wording');
  return (
    <Page>
      <PageHead title="Spanish wording" />
      <QueryState query={query}>{(d) => <>
        <DataTable<Part> rowKey="key" pagination={false} opens={{ to: (p) => `/console/wording/${p.key}` }} dataSource={d.parts} cards={['State', 'Texts', 'Reviewed by']} columns={[
          { title: 'Part', key: 'name', render: (_, p) => <><strong>{p.name}</strong><div><Typography.Text type="secondary">{p.about}</Typography.Text></div></> },
          { title: 'State', key: 'state', render: (_, p) => <Status tone={STATES[p.state][0]}>{STATES[p.state][1]}</Status> },
          { title: 'Texts', key: 'texts', align: 'right', render: (_, p) => formatNumber(p.texts) }, { title: 'Critical', key: 'critical', align: 'right', render: (_, p) => (p.critical_texts ? formatNumber(p.critical_texts) : null) },
          { title: 'Corrections waiting', key: 'corrections', align: 'right', render: (_, p) => (p.corrections ? formatNumber(p.corrections) : null) },
          { title: 'Reviewed by', key: 'review', render: (_, p) => p.review && <>{p.review.reviewer}<div><Typography.Text type="secondary">{formatDate(p.review.reviewed_on)}</Typography.Text></div></> },
        ]} />
        <Section title="Glossary"><DataTable rowKey="en" opens={null} pagination={false} dataSource={d.glossary} cards={['Spanish', 'Note']} columns={[{ title: 'English', key: 'en', render: (_, g) => <strong>{g.en}</strong> }, { title: 'Spanish', dataIndex: 'es', key: 'es', render: (v: string) => <span lang="es">{v}</span> }, { title: 'Note', dataIndex: 'why', key: 'why' }]} /></Section>
      </>}</QueryState>
    </Page>
  );
}

type Ask = { kind: 'review' } | { kind: 'correct'; row: Row } | { kind: 'file'; name: string; rows: Array<{ key: string; es: string; note: string | null }> };
export function WordingPartPage() {
  const part = useParams().part!; const base = `/api/console/wording/${part}`; const query = useConsole<Part & { rows: Row[]; fingerprint?: string }>(['wording', part], base); const may = useOperator().data?.keys.includes('operations.manage') ?? false;
  const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'all'; const [find, setFind] = useState(''); const [ask, setAsk] = useState<Ask | null>(null); const [wrong, setWrong] = useState<string | null>(null); const { save, busy, problem, clear } = useSave();
  const open = (a: Ask) => { clear(); setAsk(a); };
  const read = async (file: File) => {
    const [head = [], ...lines] = parseCsv((await file.text()).replace(/^\ufeff/, '')); const at = (name: string) => head.findIndex((h) => h.trim() === name); const [key, es, note] = [at('Key'), at('Corrected Spanish'), at('Comment')];
    if (key < 0 || es < 0) return setWrong('This is not the translator file. Download it here, fill in “Corrected Spanish” and upload it again.');
    const rows = lines.filter((l) => l[key] && l[es]?.trim()).map((l) => ({ key: l[key]!, es: l[es]!, note: note < 0 ? null : l[note]?.trim() || null })); if (!rows.length) return setWrong('The file has no corrections. Write them in the column “Corrected Spanish”.');
    setWrong(null); open({ kind: 'file', name: file.name, rows });
  };
  return (
    <Page>
      <QueryState query={query}>{(d) => {
        const lists: Record<string, Row[]> = { all: d.rows, changed: d.rows.filter((r) => r.changed), critical: d.rows.filter((r) => r.critical), corrections: d.rows.filter((r) => r.correction) }; const words = find.trim().toLowerCase();
        const rows = (lists[tab] ?? d.rows).filter((r) => !words || `${r.en} ${r.es} ${r.key}`.toLowerCase().includes(words)); const r = d.review;
        return <>
          <PageHead back={{ to: '/console/wording', label: 'Spanish wording' }} title={d.name} status={<Status tone={STATES[d.state][0]}>{STATES[d.state][1]}</Status>}
            subtitle={r ? `Reviewed by ${r.reviewer}, ${r.qualification}, ${formatDate(r.reviewed_on)}${r.approved_by_name ? `. Approved by ${r.approved_by_name}, ${formatDate(r.approved_at)}` : ''}` : 'Members of real agencies see this part in English'}
            actions={<Space wrap>
              <Button icon={<Icon name="download" />} onClick={() => void cdownload(`${base}/file`)}>Translator file</Button>
              {may && <Upload showUploadList={false} accept=".csv" beforeUpload={(f) => { void read(f); return false; }}><Button icon={<Icon name="upload" />}>Upload corrections</Button></Upload>}
              {may && d.state !== 'approved' && <Button data-saves type={d.state === 'reviewed' ? 'default' : 'primary'} onClick={() => open({ kind: 'review' })}>Record review</Button>}
              {may && d.state === 'reviewed' && <Button type="primary" loading={busy} onClick={() => void save(`${base}/approval`, 'POST', { approved: true }, 'Spanish approved')}>Approve</Button>}
              {may && d.state === 'approved' && <Popconfirm title="Withdraw the approval?" description="Members of real agencies then see this part in English." okText="Withdraw" onConfirm={() => save(`${base}/approval`, 'POST', { approved: false }, 'Approval withdrawn')}><Button>Withdraw approval</Button></Popconfirm>}
            </Space>} />
          {!ask && <Problem error={wrong ?? problem} />}
          <Tabs activeKey={lists[tab] ? tab : 'all'} onChange={(key) => setParams(key === 'all' ? {} : { tab: key }, { replace: true })} items={([['all', 'All'], ['changed', 'Changed'], ['critical', 'Critical'], ['corrections', 'Corrections waiting']] as const).map(([key, label]) => ({ key, label: `${label} (${formatNumber(lists[key]!.length)})` }))} />
          <Input.Search allowClear aria-label="Search texts" placeholder="Search English or Spanish" className="ss-gap-bottom" onChange={(e) => setFind(e.target.value)} />
          <DataTable<Row> rowKey="key" dataSource={rows} opens={may ? { run: (x) => open({ kind: 'correct', row: x }) } : null} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={['Spanish']} locale={{ emptyText: 'No texts' }} columns={[
            { title: 'English', key: 'en', width: '45%', render: (_, x) => <span className="ss-prewrap">{x.en}</span> },
            { title: 'Spanish', key: 'es', width: '45%', render: (_, x) => (x.correction ? <><del lang="es" className="ss-prewrap">{x.es}</del><div lang="es" className="ss-prewrap"><strong>{x.correction.es}</strong></div><Typography.Text type="secondary">{[x.correction.translator, x.correction.note].filter(Boolean).join('. ')}</Typography.Text></> : <span lang="es" className="ss-prewrap">{x.es}</span>) },
            { title: '', key: 'marks', render: (_, x) => <Space size={4} wrap>{x.critical && !d.critical && <Status tone="warn">Critical</Status>}{x.changed && <Status tone="info">Changed</Status>}{x.glossary.length > 0 && <Status tone="bad">Glossary</Status>}</Space> },
            ...(may ? [{ title: '', key: 'more', align: 'right' as const, render: (_: unknown, x: Row) => x.correction && <Dropdown trigger={['click']} menu={{ items: [{ key: 'w', label: 'Withdraw correction', onClick: () => void save(`/api/console/wording/corrections/${x.correction!.id}`, 'DELETE', undefined, 'Correction withdrawn') }] }}><Button type="text" icon={<Icon name="more" />} aria-label="More" /></Dropdown> }] : []),
          ]} />
          {ask?.kind === 'review' && <ReviewDialog d={d} busy={busy} problem={problem} onClose={() => setAsk(null)} onSend={(v) => void save(`${base}/review`, 'POST', { ...v, fingerprint: d.fingerprint }, 'Review recorded').then((ok) => { if (ok) setAsk(null); })} />}
          {ask && ask.kind !== 'review' && <CorrectDialog ask={ask} busy={busy} problem={problem} onClose={() => setAsk(null)} onSend={(v) => void save('/api/console/wording/corrections', 'POST', v, 'Corrections saved').then((ok) => { if (ok) setAsk(null); })} />}
        </>;
      }}</QueryState>
    </Page>
  );
}

function ReviewDialog({ d, busy, problem, onSend, onClose }: { d: Part; busy: boolean; problem: string | null; onSend: (v: Record<string, unknown>) => void; onClose: () => void }) {
  const [form] = Form.useForm();
  return <Modal open title={`Record review of “${d.name}”`} okText="Record review" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
    <p>The reviewer read all {formatNumber(d.texts)} texts as they stand now.</p>
    <Form form={form} layout="vertical" onFinish={onSend}>
      <Form.Item name="reviewer" label="Reviewer" rules={must('Reviewer')}><Input maxLength={160} /></Form.Item>
      <Form.Item name="qualification" label="Qualification" rules={must('Qualification')}><Input maxLength={300} placeholder="Certified translator, English to Spanish" /></Form.Item>
      <Form.Item name="reviewed_on" label="Date reviewed" rules={[{ required: true, message: 'Date reviewed is required.' }]}><DayInput /></Form.Item>
    </Form>
    <Problem error={problem} />
  </Modal>;
}
function CorrectDialog({ ask, busy, problem, onSend, onClose }: { ask: Exclude<Ask, { kind: 'review' }>; busy: boolean; problem: string | null; onSend: (v: Record<string, unknown>) => void; onClose: () => void }) {
  const [form] = Form.useForm<{ es?: string; note?: string; translator: string; how: string }>(); const one = ask.kind === 'correct' ? ask.row : null;
  return <Modal open width={640} title={one ? 'Correct the Spanish' : `Corrections from ${(ask as { name: string }).name}`} okText={one ? 'Save correction' : `Save ${(ask as { rows: unknown[] }).rows.length} corrections`} confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
    {one && <blockquote className="ss-prewrap">{one.en}</blockquote>}
    <Form form={form} layout="vertical" initialValues={{ es: one?.correction?.es ?? one?.es, note: one?.correction?.note, how: 'person' }} onFinish={(v) => onSend({ translator: v.translator, how: v.how, rows: one ? [{ key: one.key, es: v.es!, note: v.note ?? null }] : (ask as { rows: unknown }).rows })}>
      {one && <Form.Item name="es" label="Spanish" rules={must('Spanish')}><Input.TextArea lang="es" autoSize={{ minRows: 3, maxRows: 12 }} maxLength={4000} /></Form.Item>}
      {one && <Form.Item name="note" label="Comment"><Input maxLength={1000} /></Form.Item>}
      <Form.Item name="translator" label="Translator" rules={must('Translator')}><Input maxLength={160} /></Form.Item>
      <Form.Item name="how" label="Translated by"><Radio.Group options={[{ value: 'person', label: 'A person' }, { value: 'machine', label: 'A machine, not yet reviewed' }]} /></Form.Item>
    </Form>
    <Typography.Text type="secondary">Corrections reach members with the next version, after the review and approval.</Typography.Text>
    <Problem error={problem} />
  </Modal>;
}
