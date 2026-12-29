// Staff › Credentials. Follows the Medallion provider dashboard and CAQH ProView: every license, certification and
// check with its expiration and verification state, a worklist of what needs action, exclusion checks against the
// federal and state lists, and each provider's enrollment with each payer.
import { PartsFrame } from '../../../platform/PartsFrame';
import { FilterFold } from '../../../platform/Views';
import { App, Button, Form, Input, Modal, Select, Skeleton, Typography, Upload } from 'antd';
import { DatePicker } from '../../../platform/pickers';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';
import { useSize } from '../../../ui/size';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { formatDate, formatMoney } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { RecordForm } from '../../../platform/RecordForm';
import { LogContact, Rosters } from './Enrollment';
import { usePick } from './helpers';
import { ExclusionChecks } from './ExclusionChecks';
import { LookupsTab } from './Lookups';
import { count, CREDENTIAL_STATE, CredentialTag, useWorkforce, useWorkforceRefresh } from './shared';
import { DateInput, PicklistInput } from '../../../platform/FieldInput';
import { DataTable } from '../../../platform/DataTable';
import { DATE_FORMATS } from '../../../lib/dates-input';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Nothing, Notice, Status } from '../../../ui/Page';
import { toneOf } from '../../../ui/tone';

interface Credential { id: string; number: string | null; subject: string; user_id: string | null; person: string | null; type: string | null; name: string; identifier: string | null; issuing_body: string | null; state_code: string | null; expiry_date: string | null; essential: boolean; license_type: string | null; license_standing: string | null; verification_status: string | null; verified_on: string | null; lookup_url: string | null; state: string; days_left: number | null; rule: string; owner_id: string | null; owner: string | null }
interface Verify { source: string; expiry_date?: string; license_type?: string; license_standing?: string }
/** What keeps a license from counting although it is on file. */
const INCOMPLETE = ['missing_expiry', 'not_verified', 'missing_type', 'missing_standing'];
interface Dashboard { today: string; hidden: number; leadDays: number[]; counts: { total: number; expired: number; due_30: number; due_60: number; due_90: number; missing_evidence: number; incomplete: number; pending_verification: number; current: number }; attention: Credential[]; all: Credential[]; types: string[]; rules: Record<string, string>; caqh: Array<{ user_id: string; name: string; last_attested: string | null; due: string | null; label: string; status: string }>; recredential: Array<{ user_id: string; name: string; due: string | null; label: string; status: string }> }
interface Screening {
  lists: string[]; everyDays: number; today: string; dueCount: number;
  people: Array<{ user_id: string; name: string; title: string | null; npi: string | null; due: boolean; lists: Record<string, { last_checked: string | null; result: string | null; due: boolean; age: number | null }> }>;
  openMatches: Array<{ id: string; number: string | null; user_id: string; person: string; list: string; checked_on: string | null; match_detail: string | null }>;
}
interface Enrollments {
  today: string; counts: { pending: number; active: number; follow_up_overdue: number; renewals_due: number }; medianTurnaroundDays: number | null; byPayer: Array<{ payer: string; pending: number; approved: number }>;
  list: Array<{ id: string; number: string | null; kind: string; user_id: string | null; person: string | null; payer: string | null; status: string; submitted_date: string | null; effective_date: string | null; end_date: string | null; follow_up_date: string | null; provider_number: string | null; active_today: boolean; days_pending: number | null; follow_up_overdue: boolean; renewal: { label: string; status: string }; waiting: Waiting | null }>;
  /** Charges that wait for an enrollment nobody has entered yet. */ missing: Waiting[];
}
/** What waits for an enrollment (api modules/billing/blockers.ts). */
interface Waiting { user_id: string | null; person: string | null; payer_id: string | null; payer: string | null; owner: string | null; charges: number; amount: number | null; oldest: string }

const fail = (message: { error: (text: string) => unknown }, e: unknown) => void message.error(e instanceof ApiError ? e.message : 'Something went wrong.');

export function CredentialsPage() {
  const [params] = useSearchParams();
  const { can } = useMeta();
  // The guided lookups and the checks with saved proof stand in the place of the two lists before them, once the agency has them.
  const guided = can('release.hiring_checks'); const asked = params.get('tab') ?? 'credentials'; const tab = asked === 'lookups' ? 'credentials' : asked;
  const manage = can('credentialing.manage');
  const [adding, setAdding] = useState(false);
  const views = [
    { key: 'credentials', label: 'Credentials' }, { key: 'screening', label: 'Exclusion checks' }, { key: 'enrollment', label: 'Payer enrollment' },
    ...(manage || can('workforce.manage') ? [{ key: 'rosters', label: 'Provider rosters' }] : []),
  ];
  const shown = views.some((v) => v.key === tab) ? tab : 'credentials';
  return (
    <PartsFrame className="wf-page" title="Credentials" by="tab" views={views} bare={guided && shown === 'screening'} actions={shown === 'credentials' && (manage || !guided) && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add credential</Button>}>
      {shown === 'credentials' ? (guided ? <LookupsTab adding={adding} setAdding={setAdding} /> : <CredentialList manage={manage} adding={adding} setAdding={setAdding} />)
        : shown === 'screening' ? (guided ? <ExclusionChecks /> : <ScreeningTab manage={manage} />)
          : shown === 'enrollment' ? <EnrollmentTab manage={manage} /> : <Rosters />}
    </PartsFrame>
  );
}

function CredentialList({ manage, adding, setAdding }: { manage: boolean; adding: boolean; setAdding: (on: boolean) => void }) {
  const pick = usePick();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams();
  const refresh = useWorkforceRefresh();
  const board = useWorkforce<Dashboard>('credentials');
  const [verifying, setVerifying] = useState<Credential | null>(null);
  const [q, setQ] = useState('');
  const [type, setType] = useState<string>();
  const [form] = Form.useForm<Verify>(); const phone = useSize() === 'phone'; const navigate = useNavigate();
  const state = params.get('state') ?? 'attention';
  if (board.error) return <Notice of={[{ tone: 'bad', title: 'Could not load credentials', why: (board.error as Error).message }]} />;
  if (!board.data) return <Skeleton active paragraph={{ rows: 8 }} />;
  const d = board.data;
  const within = (c: Credential) => (state === 'all' ? true : state === 'attention' ? c.state !== 'current' && c.state !== 'no_expiry' : state === 'due_90' ? ['due_90', 'due_60', 'due_30'].includes(c.state) : state === 'incomplete' ? INCOMPLETE.includes(c.state) : state === 'current' ? ['current', 'no_expiry'].includes(c.state) : c.state === state);
  const text = q.trim().toLowerCase();
  const rows = d.all.filter((c) => within(c) && (!type || (c.type ?? 'other') === type) && (!text || [c.name, c.person, c.identifier, c.issuing_body].some((v) => String(v ?? '').toLowerCase().includes(text))));
  const verify = async (verified: boolean, c: Credential, given?: Verify) => {
    try { await api(`/api/workforce/credentials/${c.id}/verify`, { json: { verified, ...given } }); void message.success(verified ? 'Credential verified' : 'Verification removed'); setVerifying(null); form.resetFields(); refresh(); } catch (e) { fail(message, e); }
  };
  const columns: ColumnsType<Credential> = [
    { title: 'Credential', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, c) => <><Link to={`/o/staff_credential/${c.id}`} className="ss-row-link">{c.name}</Link>{c.identifier && <span className="wf-sub l-quiet l-block l-small">{[c.identifier, c.state_code].filter(Boolean).join(' · ')}</span>}</> },
    { title: 'Staff member', key: 'who', sorter: (a, b) => String(a.person ?? '').localeCompare(String(b.person ?? '')), render: (_, c) => <>{c.user_id ? <Link to={`/workforce/staff/${c.user_id}?tab=credentials`}>{c.person}</Link> : pick('wf_credential_subject', c.subject)}{phone && c.expiry_date ? ` · expires ${formatDate(c.expiry_date)}` : ''}</> },
    { title: 'Expiration date', key: 'exp', defaultSortOrder: 'ascend', sorter: (a, b) => String(a.expiry_date ?? '9999').localeCompare(String(b.expiry_date ?? '9999')), render: (_, c) => (c.expiry_date ? <>{formatDate(c.expiry_date)}{c.days_left != null && c.days_left <= 90 ? <Typography.Text type="secondary"> · {c.days_left < 0 ? `${count(-c.days_left, 'day')} ago` : count(c.days_left, 'day')}</Typography.Text> : null}</> : <Typography.Text type="secondary">No date</Typography.Text>) },
    { title: 'Status', key: 'state', render: (_, c) => <CredentialTag state={c.state} /> },
    ...(manage ? [{ title: 'Actions', key: 'act', align: 'right' as const, render: (_: unknown, c: Credential) => {
      const verified = c.verification_status === 'verified';
      // The one step the row asks for: a new date for what runs out, proof for what has none, else the check of it.
      const next = ['expired', 'due_30', 'due_60', 'due_90'].includes(c.state) ? 'Renew' : c.state === 'missing_evidence' ? 'Add proof' : null;
      const other = verified ? { key: 'u', label: 'Remove verification', onClick: () => void verify(false, c) } : next ? { key: 'v', label: 'Verify', onClick: () => setVerifying(c) } : null;
      // A phone row has no room for words beside the name: everything it can do is behind “…”.
      if (phone) { const all = [...(next ? [{ key: 'n', label: next, onClick: () => void navigate(`/o/staff_credential/${c.id}`) }] : !verified ? [{ key: 'v', label: 'Verify', onClick: () => setVerifying(c) }] : []), ...(other ? [other] : [])]; return <MoreActions label={`More for ${c.name}`} items={all} />; }
      return <span className="wf-acts">{next ? <Link to={`/o/staff_credential/${c.id}`}>{next}</Link> : !verified && <Button size="small" onClick={() => setVerifying(c)}>Verify</Button>}{other && <MoreActions label={`More for ${c.name}`} items={[other]} />}</span>;
    } }] : []),
  ];
  return (
    <div className="wf-stack l-flex l-col l-g16">
      <div className="wf-filters">
        <Input.Search allowClear className="wf-search" placeholder="Search credentials" aria-label="Search credentials" onChange={(e) => setQ(e.target.value)} />
        <Select aria-label="Status" value={state} onChange={(v) => setParams(v === 'attention' ? {} : { state: v }, { replace: true })} options={[
          { value: 'attention', label: `Needs action (${d.attention.length})` }, { value: 'expired', label: `Expired (${d.counts.expired})` }, { value: 'due_30', label: `Expires within 30 days (${d.counts.due_30})` },
          { value: 'due_90', label: `Expires within 90 days (${d.counts.due_30 + d.counts.due_60 + d.counts.due_90})` }, { value: 'pending_verification', label: `Pending verification (${d.counts.pending_verification})` },
          { value: 'incomplete', label: `Incomplete licenses (${d.counts.incomplete})` }, { value: 'missing_evidence', label: `Missing proof (${d.counts.missing_evidence})` }, { value: 'current', label: `Current (${d.counts.current})` }, { value: 'all', label: `All (${d.counts.total})` },
        ]} />
        <FilterFold active={type ? 1 : 0}><Select allowClear placeholder="Type" aria-label="Type" value={type} onChange={setType} options={d.types.map((t) => ({ value: t, label: pick('wf_credential_type', t) }))} /></FilterFold>
        {phone && <span className="ls-sort-slot" />}
      </div>
      <DataTable<Credential> opens={{ to: (c) => `/o/staff_credential/${c.id}` }} rowKey="id" size="middle" columns={columns} dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: state === 'attention' ? 'No credentials need action' : 'No credentials' }} cards={[]} scroll={{ x: 'max-content' }} />
      {d.hidden > 0 && <Typography.Text type="secondary">{d.hidden === 1 ? '1 health item is not shown. HR keeps it.' : `${d.hidden} health items are not shown. HR keeps them.`}</Typography.Text>}
      {(d.caqh.length > 0 || d.recredential.length > 0) && (
        <section aria-label="CAQH attestation and recredentialing">
          <Typography.Title level={5}>CAQH attestation and recredentialing</Typography.Title>
          <DataTable opens={{ to: (r) => `/workforce/staff/${r.user_id}` }} size="small" rowKey={(r) => `${r.kind}${r.user_id}`} pagination={false} cards={[]} scroll={{ x: 'max-content' }}
            dataSource={[...d.caqh.map((c) => ({ ...c, kind: 'CAQH attestation' })), ...d.recredential.map((c) => ({ ...c, kind: 'Recredentialing' }))]}
            columns={[
              { title: 'Staff member', key: 'n', render: (_, r) => <Link to={`/workforce/staff/${r.user_id}`} className="ss-row-link">{r.name}</Link> },
              { title: 'Item', dataIndex: 'kind' },
              { title: 'Due date', key: 'd', render: (_, r) => formatDate(r.due) },
              { title: 'Status', key: 's', render: (_, r) => <Status tone={toneOf(CREDENTIAL_STATE[r.status]?.color)}>{r.label}</Status> },
            ]} />
        </section>
      )}
      <RecordForm object="staff_credential" open={adding} onClose={() => setAdding(false)} defaults={{ subject: 'staff' }} onSaved={() => { setAdding(false); refresh(); }} title="Add credential" />
      <Modal open={Boolean(verifying)} title="Verify credential" okText="Verify" onCancel={() => { setVerifying(null); form.resetFields(); }} onOk={() => void form.validateFields().then((v) => verify(true, verifying!, v)).catch(() => null)} destroyOnHidden>
        {verifying && (
          <Form form={form} layout="vertical">
            <Typography.Paragraph>{verifying.name}{verifying.person ? ` · ${verifying.person}` : ''}{verifying.identifier ? ` · ${verifying.identifier}` : ''}</Typography.Paragraph>
            {verifying.lookup_url && <Typography.Paragraph><a href={verifying.lookup_url} target="_blank" rel="noreferrer">Open primary source lookup</a></Typography.Paragraph>}
            {verifying.type === 'professional_license' && !verifying.license_type && <Form.Item name="license_type" label="License type" rules={[{ required: true, message: 'License type is required.' }]}><PicklistInput picklist="wf_override_license" /></Form.Item>}
            {verifying.type === 'professional_license' && !verifying.license_standing && <Form.Item name="license_standing" label="Standing" rules={[{ required: true, message: 'Standing is required.' }]}><PicklistInput picklist="wf_license_standing" /></Form.Item>}
            {verifying.type === 'professional_license' && !verifying.expiry_date && <Form.Item name="expiry_date" label="Expiration date" rules={[{ required: true, message: 'Expiration date is required.' }]}><DateInput /></Form.Item>}
            <Form.Item name="source" label="Verification source" rules={[{ required: true, whitespace: true, message: 'Verification source is required.' }]}><Input maxLength={300} /></Form.Item>
          </Form>
        )}
      </Modal>
    </div>
  );
}

function ScreeningTab({ manage }: { manage: boolean }) {
  const phone = useSize() === 'phone';
  const pick = usePick();
  const { message } = App.useApp();
  const refresh = useWorkforceRefresh();
  const data = useWorkforce<Screening>('screening');
  const [picked, setPicked] = useState<string[]>([]); const chooser = useRef<HTMLInputElement>(null);
  const [round, setRound] = useState(false);
  const [review, setReview] = useState<Screening['openMatches'][number] | null>(null);
  const [upload, setUpload] = useState<{ csv: string; fileName: string; preview: { rows: number; staffChecked: number; matches: Array<{ user_id: string; name: string; basis: string; detail: string }> } } | null>(null);
  const [busy, setBusy] = useState(false);
  const [roundForm] = Form.useForm<{ list: string; checkedOn: dayjs.Dayjs; evidence: string }>();
  // Asked for from one person's clearance list (?person=…&list=…): that person is ticked and the check opens with its list, once.
  const [asked, setAsked] = useSearchParams(); const person = asked.get('person'); const list = asked.get('list'); const loaded = data.data;
  useEffect(() => {
    if (!person || !loaded || !manage) return; setAsked((now) => { const next = new URLSearchParams(now); next.delete('person'); next.delete('list'); return next; }, { replace: true });
    if (!loaded.people.some((p) => p.user_id === person)) return;
    setPicked([person]); roundForm.setFieldsValue({ list: list && loaded.lists.includes(list) ? list : loaded.lists[0], checkedOn: dayjs(loaded.today) }); setRound(true);
  }, [person, list, loaded, manage, roundForm, setAsked]);
  const [reviewForm] = Form.useForm<{ result: 'not_a_match' | 'confirmed_match'; note: string }>();
  if (data.error) return <Notice of={[{ tone: 'bad', title: 'Could not load exclusion checks', why: (data.error as Error).message }]} />;
  if (!data.data) return <Skeleton active paragraph={{ rows: 8 }} />;
  const d = data.data;
  const run = async (work: () => Promise<unknown>, done: string) => { setBusy(true); try { await work(); void message.success(done); refresh(); return true; } catch (e) { fail(message, e); return false; } finally { setBusy(false); } };
  const readFile = async (file: File) => {
    const csv = await file.text();
    setBusy(true);
    try { const preview = await api<NonNullable<typeof upload>['preview']>('/api/workforce/screening/import', { json: { csv, fileName: file.name, record: false } }); setUpload({ csv, fileName: file.name, preview }); } catch (e) { fail(message, e); } finally { setBusy(false); }
  };
  const cell = (c: { last_checked: string | null; result: string | null; due: boolean } | undefined) => (!c?.last_checked ? <Typography.Text type="secondary">Never</Typography.Text> : <>{c.result === 'possible_match' ? <Status tone="bad">Possible match</Status> : c.result === 'confirmed_match' ? <Status tone="bad">Confirmed match</Status> : c.due ? <Status tone="warn">Due</Status> : <Status tone="good">No match</Status>} {formatDate(c.last_checked)}</>);
  const overall = (r: Screening['people'][number]) => { const found = d.lists.map((l) => r.lists[l]?.result); return found.includes('confirmed_match') ? <Status tone="bad">Confirmed match</Status> : found.includes('possible_match') ? <Status tone="bad">Possible match</Status> : r.due ? <Status tone="warn">Check due</Status> : <Status tone="good">No match</Status>; };
  return (
    <div className="wf-stack l-flex l-col l-g16">
      {d.openMatches.length > 0 && (
        <section aria-label="Possible matches">
          <Typography.Title level={5}>Possible matches to review</Typography.Title>
          <DataTable opens={{ run: (r) => setReview(r), when: () => manage }} size="small" rowKey="id" pagination={false} dataSource={d.openMatches} cards={[]} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Staff member', key: 'p', render: (_, r) => <Link to={`/workforce/staff/${r.user_id}`}>{r.person}</Link> },
              { title: 'List', key: 'l', render: (_, r) => pick('wf_screening_list', r.list) },
              { title: 'Date checked', key: 'c', render: (_, r) => formatDate(r.checked_on) },
              { title: 'Match details', dataIndex: 'match_detail' },
              ...(manage ? [{ title: 'Actions', key: 'a', render: (_: unknown, r: Screening['openMatches'][number]) => <Button size="small" onClick={() => setReview(r)}>Review</Button> }] : []),
            ]} />
        </section>
      )}
      <div className="wf-filters">
        <Typography.Text>{d.dueCount} of {d.people.length} staff due · every {count(d.everyDays, 'day')}</Typography.Text>
        {phone && <span className="ls-sort-slot" />}
        {manage && (!phone || picked.length > 0) && <Button data-saves disabled={!picked.length} onClick={() => { roundForm.setFieldsValue({ list: d.lists[0], checkedOn: dayjs(d.today) }); setRound(true); }}>Record manual check{picked.length ? ` (${picked.length})` : ''}</Button>}
        {manage && (phone
          ? <><input ref={chooser} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void readFile(file); }} /><MoreActions items={[{ key: 'i', label: 'Import OIG LEIE file', onClick: () => chooser.current?.click() }]} /></>
          : <Upload accept=".csv,text/csv" showUploadList={false} beforeUpload={(file) => { void readFile(file); return false; }}><Button icon={<Icon name="upload" />} loading={busy && !round}>Import OIG LEIE file</Button></Upload>)}
      </div>
      <DataTable opens={{ to: (r) => `/workforce/staff/${r.user_id}?tab=credentials` }} size="middle" rowKey="user_id" dataSource={d.people} pagination={d.people.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} cards={[]} scroll={{ x: 'max-content' }}
        rowSelection={manage ? { selectedRowKeys: picked, onChange: (keys) => setPicked(keys as string[]) } : undefined}
        columns={[
          { title: 'Staff member', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, r) => <Link to={`/workforce/staff/${r.user_id}?tab=credentials`} className="ss-row-link">{r.name}</Link> },
          { title: 'NPI', dataIndex: 'npi', responsive: ['lg'] },
          // A phone row has room for one answer: how this person stands over all the lists.
          ...(phone ? [{ title: 'Status', key: 'status', render: (_: unknown, r: Screening['people'][number]) => overall(r) }] : []),
          ...d.lists.map((list) => ({ title: pick('wf_screening_list', list), key: list, render: (_: unknown, r: Screening['people'][number]) => cell(r.lists[list]) })),
        ]} />
      <Modal open={round} title="Record manual check" okText="Save" confirmLoading={busy} onCancel={() => setRound(false)} destroyOnHidden
        onOk={() => void roundForm.validateFields().then(async (v) => { if (await run(() => api('/api/workforce/screening/round', { json: { userIds: picked, list: v.list, checkedOn: v.checkedOn.format('YYYY-MM-DD'), evidence: v.evidence } }), 'Exclusion check recorded')) { setRound(false); setPicked([]); roundForm.resetFields(); } }).catch(() => null)}>
        <Form form={roundForm} layout="vertical">
          <Typography.Paragraph>{picked.length} staff · Result: No match</Typography.Paragraph>
          <Form.Item name="list" label="List" rules={[{ required: true }]}><Select options={d.lists.map((l) => ({ value: l, label: pick('wf_screening_list', l) }))} /></Form.Item>
          <Form.Item name="checkedOn" label="Date checked" rules={[{ required: true, message: 'Date checked is required.' }]}><DatePicker format={DATE_FORMATS} /></Form.Item>
          <Form.Item name="evidence" label="Evidence" rules={[{ required: true, whitespace: true, message: 'Evidence is required.' }]}><Input.TextArea rows={2} maxLength={600} /></Form.Item>
        </Form>
      </Modal>
      <Modal open={Boolean(upload)} title="Import OIG LEIE file" okText={`Record results for ${upload?.preview.staffChecked ?? 0} staff`} confirmLoading={busy} onCancel={() => setUpload(null)} destroyOnHidden
        onOk={() => void run(() => api('/api/workforce/screening/import', { json: { csv: upload!.csv, fileName: upload!.fileName, record: true } }), 'Exclusion checks recorded').then((ok) => { if (ok) setUpload(null); })}>
        {upload && (
          <div className="wf-stack l-flex l-col l-g16">
            <Typography.Text>{upload.fileName} · {count(upload.preview.rows, 'row')} · {upload.preview.staffChecked} staff compared by name and NPI</Typography.Text>
            {upload.preview.matches.length === 0 ? <Notice of={[{ tone: 'info', title: 'No matches' }]} /> : (
              <Notice of={[{ tone: 'warn', title: `${upload.preview.matches.length} possible ${upload.preview.matches.length === 1 ? 'match' : 'matches'}`, why: <ul className="wf-org">{upload.preview.matches.map((m) => <li key={`${m.user_id}${m.detail}`}><strong>{m.name}</strong>: {m.detail}</li>)}</ul> }]} />
            )}
            <Typography.Text type="secondary">A possible match is not an exclusion. Another staff member reviews it.</Typography.Text>
          </div>
        )}
      </Modal>
      <Modal open={Boolean(review)} title="Review possible match" okText="Save" confirmLoading={busy} onCancel={() => setReview(null)} destroyOnHidden
        onOk={() => void reviewForm.validateFields().then(async (v) => { if (await run(() => api(`/api/workforce/screening/${review!.id}/review`, { json: v }), 'Review saved')) { setReview(null); reviewForm.resetFields(); } }).catch(() => null)}>
        {review && (
          <Form form={reviewForm} layout="vertical">
            <Typography.Paragraph><strong>{review.person}</strong> · {pick('wf_screening_list', review.list)}<br />{review.match_detail}</Typography.Paragraph>
            <Form.Item name="result" label="Result" rules={[{ required: true, message: 'Result is required.' }]}><Select options={[{ value: 'not_a_match', label: 'Not a match' }, { value: 'confirmed_match', label: 'Confirmed match' }]} /></Form.Item>
            <Form.Item name="note" label="Basis for decision" rules={[{ required: true, whitespace: true, message: 'Basis for decision is required.' }]}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
          </Form>
        )}
      </Modal>
    </div>
  );
}

function EnrollmentTab({ manage }: { manage: boolean }) {
  const pick = usePick();
  const refresh = useWorkforceRefresh();
  const data = useWorkforce<Enrollments>('enrollments');
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState<string>('open');
  if (data.error) return <Notice of={[{ tone: 'bad', title: 'Could not load payer enrollment', why: (data.error as Error).message }]} />;
  if (!data.data) return <Skeleton active paragraph={{ rows: 8 }} />;
  const d = data.data;
  const SHOWS: Array<[string, string, (e: Enrollments['list'][number]) => boolean]> = [
    ['open', 'Pending', (e) => ['not_started', 'submitted', 'in_process', 'waitlisted'].includes(e.status)], ['waiting', 'Charges on hold', (e) => Boolean(e.waiting)], ['late', 'Follow-up overdue', (e) => e.follow_up_overdue], ['active', 'Active', (e) => e.active_today],
    ['renew', 'Renewals due', (e) => !['current', 'no_expiry'].includes(e.renewal.status)], ['suspended', 'Suspended', (e) => e.status === 'suspended'], ['denied', 'Denied', (e) => e.status === 'denied'], ['ended', 'Ended', (e) => e.status === 'ended'], ['all', 'All', () => true],
  ];
  const rows: Enrollments['list'] = d.list.filter(SHOWS.find(([key]) => key === status)![2]); const asked = (e: { id: string; user_id: string | null }) => (e.id.startsWith('none:') ? `/workforce/staff/${e.user_id}?tab=credentials` : `/o/payer_enrollment/${e.id}`);
  // Charges wait for an enrollment that is not on file: it stands with the pending ones.
  if (['open', 'all', 'waiting'].includes(status)) rows.unshift(...d.missing.map((w) => ({ id: `none:${w.user_id}:${w.payer_id}`, number: null, kind: 'individual', user_id: w.user_id, person: w.person, payer: w.payer, status: 'not_started', submitted_date: null, effective_date: null, end_date: null, follow_up_date: null, provider_number: null, active_today: false, days_pending: null, follow_up_overdue: false, renewal: { label: '', status: 'no_expiry' }, waiting: w })));
  const add = manage && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add enrollment</Button>;
  const form = <RecordForm object="payer_enrollment" open={adding} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} title="Add enrollment" />;
  if (!d.list.length && !d.missing.length) return <><Nothing sign="file" title="No payer enrollments" action={add}>An enrollment is a provider's application to one payer: when it was sent, how it stands and when to follow up.</Nothing>{form}</>;
  const STATUS_COLOR: Record<string, string | undefined> = { approved: 'green', denied: 'red', suspended: 'red', submitted: 'blue', in_process: 'gold', waitlisted: 'gold' };
  return (
    <div className="wf-stack l-flex l-col l-g16">
      <div className="wf-filters">
        <Select aria-label="Status" value={status} onChange={setStatus} options={SHOWS.map(([value, label, has]) => ({ value, label: `${label} (${d.list.filter(has).length + (['open', 'all', 'waiting'].includes(value) ? d.missing.length : 0)})` }))} popupMatchSelectWidth={false} />
        {d.medianTurnaroundDays != null && <span>Median {count(d.medianTurnaroundDays, 'day')} to a decision</span>}
        {add}
      </div>
      <DataTable opens={{ to: asked }} size="middle" rowKey="id" dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} locale={{ emptyText: `No enrollments under ${SHOWS.find(([key]) => key === status)![1].toLowerCase()}` }} cards={[]} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Enrollment', key: 'n', render: (_, e) => <Link to={asked(e)} className="ss-row-link">{e.number ?? 'Not entered'}</Link> },
          { title: 'Provider', key: 'p', sorter: (a, b) => String(a.person ?? '').localeCompare(String(b.person ?? '')), render: (_, e) => (e.user_id ? <Link to={`/workforce/staff/${e.user_id}?tab=credentials`}>{e.person}</Link> : 'Agency') },
          { title: 'Payer', dataIndex: 'payer', sorter: (a, b) => String(a.payer ?? '').localeCompare(String(b.payer ?? '')) },
          { title: 'Status', key: 's', render: (_, e) => <Status tone={toneOf(STATUS_COLOR[e.status])}>{pick('wf_enrollment_status', e.status)}</Status> },
          { title: 'Charges on hold', key: 'w', sorter: (a, b) => (a.waiting?.charges ?? 0) - (b.waiting?.charges ?? 0), render: (_, e) => (e.waiting ? <>{count(e.waiting.charges, 'charge')}{e.waiting.amount !== null && <>, {formatMoney(e.waiting.amount)}</>}</> : '') },
          { title: 'Date submitted', key: 'sub', responsive: ['md'], render: (_, e) => (e.submitted_date ? <>{formatDate(e.submitted_date)}{e.days_pending != null ? <Typography.Text type="secondary"> · {count(e.days_pending, 'day')}</Typography.Text> : null}</> : '') },
          { title: 'Follow-up date', key: 'f', render: (_, e) => (e.follow_up_date ? <>{formatDate(e.follow_up_date)}{e.follow_up_overdue && <> <Status tone="bad">Overdue</Status></>}</> : '') },
          { title: 'Effective date', key: 'e', responsive: ['lg'], render: (_, e) => formatDate(e.effective_date) },
          { title: 'Provider number', dataIndex: 'provider_number', responsive: ['xl'] },
          { title: 'Renewal', key: 'r', responsive: ['lg'], render: (_, e) => (e.renewal.status === 'no_expiry' ? '' : e.renewal.label) },
          ...(manage ? [{ title: '', key: 'a', align: 'right' as const, render: (_: unknown, e: Enrollments['list'][number]) => (e.id.startsWith('none:') ? null : <LogContact enrollment={e} small />) }] : []),
        ]} />
      {d.byPayer.length > 0 && (
        <section aria-label="By payer">
          <Typography.Title level={5}>By payer</Typography.Title>
          <DataTable opens={null} size="small" rowKey="payer" pagination={false} dataSource={d.byPayer} columns={[{ title: 'Payer', dataIndex: 'payer' }, { title: 'Pending', dataIndex: 'pending', align: 'right' }, { title: 'Active', dataIndex: 'approved', align: 'right' }]} />
        </section>
      )}
      {form}
    </div>
  );
}
