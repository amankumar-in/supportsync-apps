// One deletion, from the request to the signed certificate. Precedent: a certificate of destruction by Iron Mountain (what, when, whose copies, who signed).
import { Alert, Button, Form, Input, InputNumber, Modal, Radio, Space, Typography } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Facts, Page, Section, Status } from '../../ui/Page';
import { useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import { STATE, type Deletion } from './DeletionsPage';

interface Answer { deletion: Deletion; mine: boolean; me: string; blocks: string[]; backup_times: { days: number; months: number } | null; draft: string | null }
type Provider = Deletion['providers'][number]; type Hold = Deletion['kept'][number];
type Ask = { kind: 'approve' | 'decline' | 'backups' | 'sign' | 'sent' } | { kind: 'provider'; at: Provider } | { kind: 'hold'; at: Hold };
const must = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }]; const pick = (label: string) => [{ required: true, message: `${label} is required.` }];

export function DeletionPage() {
  const id = useParams().id!; const base = `/api/console/deletions/${id}`; const query = useConsole<Answer>(['deletions', id], base, { refetchInterval: (q: { state: { data?: Answer } }) => (q.state.data?.deletion.state === 'approved' ? 3000 : false) });
  const { save, busy, problem, clear } = useSave(); const [ask, setAsk] = useState<Ask | null>(null); const [form] = Form.useForm(); const open = (x: Ask, values: object = {}) => { clear(); form.resetFields(); form.setFieldsValue(values); setAsk(x); };
  const send = async (v: Record<string, unknown>) => {
    const a = ask!; const [path, body, done] = a.kind === 'approve' ? ['/decide', { approve: true, ...v }, 'Deletion approved'] as const : a.kind === 'decline' ? ['/decide', { approve: false, ...v }, 'Deletion declined'] as const : a.kind === 'hold' ? [`/holds/${a.at.hold_id}/end`, v, 'End of the hold recorded'] as const
      : a.kind === 'provider' ? [`/services/${a.at.id}`, v, 'Confirmation recorded'] as const : a.kind === 'backups' ? ['/backups', v, 'Backup period recorded'] as const : a.kind === 'sign' ? ['/sign', v, 'Certificate signed'] as const : ['/sent', v, 'Sending recorded'] as const;
    if (await save(base + path, 'POST', body, done)) setAsk(null);
  };
  return (
    <Page>
      <QueryState query={query}>{(x) => { const d = x.deletion; const i = d.instruction; const counted = Object.entries(d.counts); return <>
        <PageHead back={{ to: '/console/deletions', label: 'Deleted agencies' }} title={d.agency_name} status={<Status tone={STATE[d.state][1]}>{STATE[d.state][0]}</Status>} actions={<Space wrap>
          {d.state === 'asked' && <><Button onClick={() => open({ kind: 'decline' })}>Decline</Button>{!x.mine && <Button type="primary" danger onClick={() => open({ kind: 'approve' })}>Approve deletion</Button>}</>}
          {(d.state === 'stopped' || (d.state === 'held' && !d.kept.length)) && <Button type="primary" danger loading={busy} onClick={() => void save(`${base}/resume`, 'POST', {}, 'Deletion continues')}>Continue deletion</Button>}
          {d.state === 'deleted' && <Button type="primary" disabled={x.blocks.length > 0} onClick={() => open({ kind: 'sign' })}>Sign certificate</Button>}
          {d.state === 'signed' && <><Button onClick={() => open({ kind: 'sent' })}>{d.sent_on ? 'Change sending' : 'Record sending'}</Button><Button type="primary" href={`${base}/certificate`}>Download certificate</Button></>}
        </Space>} />
        {!ask && <Problem error={problem} />}
        {d.state === 'asked' && x.mine && <Alert className="ss-gap-bottom" type="info" showIcon title="Another Operator must approve the deletion you requested" />}
        {d.problem && <Alert className="ss-gap-bottom" type="error" showIcon title="The deletion stopped and nothing of the last run was kept" description={d.problem} />}
        <Section title="Request"><Facts items={[
          ['Instruction', <>{i.choice === 'return' ? 'Return all records, then delete SupportSync’s copy' : 'Delete all records'}{i.text && <><br />{i.text}</>}</>], ['Given by', [i.by, i.title, i.at && formatDateTime(i.at), i.reference].filter(Boolean).join(', ')], ['Final export checked', `${i.export_to}, ${formatDateTime(i.export_at!)}`], ['Last working day', formatDate(i.last_day)],
          ['Requested', `${d.asked_by_name}, ${formatDateTime(d.asked_at)}`], ['Reason', d.reason], d.approved_at && [d.state === 'declined' ? 'Declined' : 'Approved', `${d.approved_by_name}, ${formatDateTime(d.approved_at)}${d.declined_reason ? `. ${d.declined_reason}` : ''}`],
        ]} /></Section>
        {(d.kept.length > 0 || d.state === 'held') && <Section title="Kept by legal holds"><DataTable<Hold> rowKey="hold_id" size="small" pagination={false} opens={null} dataSource={d.kept} locale={{ emptyText: 'No legal holds' }} columns={[
          { title: 'Hold', render: (_, k) => <><strong>{k.number}</strong><br /><Typography.Text type="secondary">{k.matter}</Typography.Text></> }, { title: 'Records', align: 'right', render: (_, k) => formatNumber(k.records) }, { title: '', key: 'do', align: 'right', render: (_, k) => <Button data-saves size="small" onClick={() => open({ kind: 'hold', at: k })}>Record end</Button> },
        ]} /><Typography.Paragraph type="secondary" className="ss-gap-top">The agency’s setup, plan files, reports and audit trail stay with these records until the last hold ends.</Typography.Paragraph></Section>}
        {counted.length > 0 && <Section title="Deleted"><Facts items={[...counted.map(([k, n]) => [k, formatNumber(n)] as [string, string]), ['Files', formatNumber(d.files)], d.deleted_at && ['Finished', formatDateTime(d.deleted_at)]]} /></Section>}
        {d.deleted_at && <Section title="Copies at outside services"><DataTable<Provider> rowKey="id" size="small" pagination={false} opens={null} dataSource={d.providers} locale={{ emptyText: 'No outside services' }} columns={[
          { title: 'Service', render: (_, p) => <><strong>{p.name}</strong><br /><Typography.Text type="secondary">{p.service}</Typography.Text></> },
          { title: 'Result', render: (_, p) => (p.outcome ? <>{p.outcome === 'none' ? 'Held no copy' : 'Copy deleted'}, confirmed {formatDate(p.on!)}<br /><Typography.Text type="secondary">{[p.by_name, p.reference].filter(Boolean).join(', ')}</Typography.Text></> : <Status tone="warn">Not confirmed</Status>) },
          { title: '', key: 'do', align: 'right', render: (_, p) => d.state === 'deleted' && <Button size="small" onClick={() => open({ kind: 'provider', at: p }, { outcome: p.outcome ?? undefined, on: p.on ?? undefined, reference: p.reference ?? undefined })}>{p.outcome ? 'Change' : 'Record confirmation'}</Button> },
        ]} /></Section>}
        {d.deleted_at && <Section title="Backups" extra={d.state === 'deleted' && <Button size="small" onClick={() => open({ kind: 'backups' }, d.backup_days === null ? x.backup_times ?? {} : { days: d.backup_days, months: d.backup_months })}>{d.backups_until ? 'Change' : 'Record period'}</Button>}>
          {d.backups_until ? <Facts items={[['Last backup expires', formatDate(d.backups_until)], ['Daily backups kept', `${d.backup_days} days`], ['Monthly backups kept', d.backup_months ? `${d.backup_months} months` : 'None']]} /> : 'Not recorded'}
        </Section>}
        {d.deleted_at && <Section title="Certificate">{d.signed_at ? <Facts items={[['Signed', `${d.signed_by_name}, ${d.signed_title}, ${formatDateTime(d.signed_at)}`], ['Sent', d.sent_on ? `${d.sent_to}, ${formatDate(d.sent_on)}, recorded by ${d.sent_by_name}` : 'Not recorded']]} /> : x.blocks.length ? x.blocks.map((b) => <div key={b}>{b}</div>) : 'Ready to sign'}</Section>}
        {ask && <Dialog ask={ask} x={x} busy={busy} problem={problem} form={form} onSend={send} onClose={() => setAsk(null)} />}
      </>; }}</QueryState>
    </Page>
  );
}

const TITLE: Record<Ask['kind'], [string, string]> = { approve: ['Delete all data?', 'Delete data'], decline: ['Decline deletion', 'Decline'], backups: ['Backup period', 'Save'], sign: ['Sign certificate', 'Sign'], sent: ['Certificate sent', 'Save'], provider: ['Record confirmation', 'Save'], hold: ['Record the end of a hold', 'Save'] };
function Dialog({ ask, x, busy, problem, form, onSend, onClose }: { ask: Ask; x: Answer; busy: boolean; problem: string | null; form: ReturnType<typeof Form.useForm>[0]; onSend: (v: Record<string, unknown>) => Promise<void>; onClose: () => void }) {
  const d = x.deletion; const [title, ok] = TITLE[ask.kind];
  return (
    <Modal open title={ask.kind === 'provider' ? `${title}: ${ask.at.name}` : ask.kind === 'hold' ? `${title}: ${ask.at.number}` : title} width={ask.kind === 'sign' ? 720 : 480} okText={ok} okButtonProps={{ danger: ask.kind === 'approve', loading: busy }} onOk={() => form.submit()} onCancel={onClose}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" onFinish={(v) => void onSend(v as Record<string, unknown>)}>
        {ask.kind === 'approve' && <><Typography.Paragraph>All records, files and accounts of {d.agency_name} are deleted. This cannot be undone. Records under a legal hold stay.</Typography.Paragraph><Form.Item name="name" label={`Type ${d.agency_name}`} rules={must('Name')}><Input autoComplete="off" /></Form.Item></>}
        {ask.kind === 'decline' && <Form.Item name="reason" label="Reason" rules={must('Reason')}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>}
        {ask.kind === 'hold' && <><Form.Item name="reference" label="Reference of the agency’s letter" rules={must('Reference')}><Input maxLength={200} /></Form.Item><Form.Item name="reason" label="Reason the hold ended" rules={must('Reason')}><Input.TextArea rows={2} maxLength={1000} /></Form.Item></>}
        {ask.kind === 'provider' && <><Form.Item name="outcome" label="Result" rules={pick('Result')}><Radio.Group options={[{ value: 'deleted', label: 'Copy deleted' }, { value: 'none', label: 'Held no copy' }]} /></Form.Item><Form.Item name="on" label="Date confirmed" rules={pick('Date confirmed')}><DayInput /></Form.Item><Form.Item name="reference" label="Reference"><Input maxLength={200} placeholder="Ticket or letter" /></Form.Item></>}
        {ask.kind === 'backups' && <><Form.Item name="days" label="Daily backups are kept for (days)" rules={pick('Days')}><InputNumber min={0} max={3650} precision={0} /></Form.Item><Form.Item name="months" label="Monthly backups are kept for (months)" extra="Enter 0 when there are none." rules={pick('Months')}><InputNumber min={0} max={120} precision={0} /></Form.Item></>}
        {ask.kind === 'sign' && <><div className="pc-certificate">{(x.draft ?? '').split('\n').filter((l) => l && !/^(## Signed for|Signed electronically|\*\*)/.test(l) && l !== x.me).map((l, n) => (l.startsWith('# ') ? null : l.startsWith('## ') ? <h4 key={n}>{l.slice(3)}</h4> : <p key={n}>{l.replace(/^- /, '')}</p>))}</div><Form.Item name="name" label={`Your name, as on your account: ${x.me}`} rules={must('Name')}><Input autoComplete="off" maxLength={200} /></Form.Item><Form.Item name="title" label="Title" rules={must('Title')}><Input maxLength={120} /></Form.Item></>}
        {ask.kind === 'sent' && <><Form.Item name="to" label="Recipient" rules={must('Recipient')} initialValue={d.sent_to ?? d.instruction.by ?? undefined}><Input maxLength={200} /></Form.Item><Form.Item name="on" label="Date sent" rules={pick('Date sent')}><DayInput /></Form.Item></>}
      </Form>
    </Modal>
  );
}
