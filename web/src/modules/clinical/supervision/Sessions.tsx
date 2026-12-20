// Supervision session notes: write, sign (supervisor), acknowledge (staff member), and each person's log with hours counted.
import { CheckOutlined, DeleteOutlined, EditOutlined, PlusOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, DatePicker, Drawer, Form, Input, InputNumber, Select, Switch, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime, formatTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DateInput, LookupInput, PicklistInput, TimeInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useClinical, useRefreshClinical } from '../api';
import { Blank, Facts, Loadable, LoadError, MemberLink, PickTag, StatTile } from '../shared';

interface CaseDiscussed { member_id?: string | null; member_name?: string | null; discussed?: string; decided?: string }
interface ActionItem { what?: string; who?: string | null; due?: string | null; done?: boolean }
interface LogView { superviseeId: string; sessions: Array<{ id: string; number: string; session_date: string; duration_minutes: number | null; format: string | null; topics: string[] | null; supervisor_name: string | null; signed_at: string | null; acknowledged_at: string | null; counts_toward_hours: boolean | null }>; signedSessions: number; hoursCounted: number }

const NOT_A_BOARD_FORM = 'These notes are your agency’s own record of supervision. They are not a licensing board form and do not replace one.';

function SessionDrawer({ session, creating, onClose }: { session: RecordRow | null; creating: boolean; onClose: () => void }) {
  const { meta, can, personName } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useRefreshClinical();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(creating);
  const open = creating || Boolean(session);
  const signed = Boolean(session?.signed_at);
  const mine = !session || session.supervisor_id === meta.user.id || session.created_by === meta.user.id;
  const canEdit = !signed && mine && can(session ? 'supervision_session.edit' : 'supervision_session.create');
  const memberLabels: Record<string, string> = Object.fromEntries(((session?.cases_discussed ?? []) as CaseDiscussed[]).filter((c) => c.member_id).map((c) => [c.member_id!, c.member_name ?? 'Member']));

  useEffect(() => {
    if (!open) return;
    setEditing(creating);
  }, [open, creating, session?.id]);
  useEffect(() => {
    if (!open || !editing) return;
    form.resetFields();
    form.setFieldsValue(session
      ? { ...session, start_time: session.start_time ? String(session.start_time).slice(0, 5) : undefined, topics: session.topics ?? [], cases_discussed: session.cases_discussed ?? [], action_items: session.action_items ?? [] }
      : { supervisor_id: meta.user.id, session_date: dayjs().format('YYYY-MM-DD'), format: 'individual', duration_minutes: 60, counts_toward_hours: false, topics: [], cases_discussed: [], action_items: [] });
  }, [open, editing, session, form, meta.user.id]);

  const save = async (): Promise<RecordRow | null> => {
    let values: Record<string, unknown>;
    try { values = await form.validateFields(); } catch { return null; }
    const body = {
      ...values,
      cases_discussed: ((values.cases_discussed ?? []) as CaseDiscussed[]).filter((c) => c && (c.member_id || c.discussed || c.decided)),
      action_items: ((values.action_items ?? []) as ActionItem[]).filter((a) => a && a.what),
    };
    setSaving(true);
    try {
      const saved = session
        ? await api<RecordRow>(`/api/o/supervision_session/${session.id}`, { method: 'PATCH', json: body })
        : await api<RecordRow>('/api/o/supervision_session', { json: body });
      message.success('Supervision note saved');
      refresh();
      return saved;
    } catch (e) { message.error(errorText(e, 'The note could not be saved.')); return null; }
    finally { setSaving(false); }
  };
  const sign = (id: string) => modal.confirm({
    title: 'Sign this supervision note?', okText: 'Sign', content: `It will be signed as ${meta.user.name}${meta.membership.credentials ? `, ${meta.membership.credentials}` : ''} and locked. The staff member is asked to read and acknowledge it.`,
    onOk: async () => {
      try { await cPost(`/supervision-sessions/${id}/sign`); message.success('Signed and locked'); refresh(); onClose(); }
      catch (e) { message.error(errorText(e)); }
    },
  });
  const acknowledge = async (id: string) => {
    try { await cPost(`/supervision-sessions/${id}/acknowledge`); message.success('Acknowledged'); refresh(); onClose(); }
    catch (e) { message.error(errorText(e)); }
  };

  const cases = (session?.cases_discussed ?? []) as CaseDiscussed[];
  const actions = (session?.action_items ?? []) as ActionItem[];
  return (
    <Drawer
      open={open} onClose={onClose} size="large" destroyOnHidden
      title={session ? `Supervision session ${String(session.number ?? '')}` : 'New supervision session'}
      extra={session && !editing && canEdit ? <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>Edit</Button> : undefined}
      footer={
        <div className="cls-drawer-foot">
          {editing ? (
            <>
              <Button onClick={() => (session ? setEditing(false) : onClose())}>Cancel</Button>
              <Button type="primary" loading={saving} onClick={() => void save().then((saved) => { if (saved) { if (session) setEditing(false); onClose(); } })}>Save</Button>
            </>
          ) : session ? (
            <>
              {!signed && session.supervisor_id === meta.user.id && <Button type="primary" icon={<SafetyCertificateOutlined />} onClick={() => sign(session.id)}>Sign and lock</Button>}
              {signed && !session.acknowledged_at && session.supervisee_id === meta.user.id && <Button type="primary" icon={<CheckOutlined />} onClick={() => void acknowledge(session.id)}>I have read this</Button>}
              <Button onClick={onClose}>Close</Button>
            </>
          ) : null}
        </div>
      }
    >
      <Alert type="info" showIcon className="ss-gap-bottom" title={NOT_A_BOARD_FORM} />
      {session && !editing ? (
        <div className="cl-stack">
          <Facts columns={3} items={[
            { label: 'Supervisor', value: personName(session.supervisor_id) },
            { label: 'Staff member', value: personName(session.supervisee_id) },
            { label: 'Others present', value: session.other_attendees as string },
            { label: 'Date', value: formatDate(session.session_date) },
            { label: 'Start', value: session.start_time ? formatTime(String(session.start_time).slice(0, 5)) : null },
            { label: 'Minutes', value: session.duration_minutes as number },
            { label: 'Format', value: <PickTag list="supervision_format" value={session.format} /> },
            { label: 'Counts toward required hours', value: session.counts_toward_hours ? 'Yes' : 'No' },
            { label: 'Next session', value: formatDate(session.next_session_on) },
          ]} />
          {Array.isArray(session.topics) && session.topics.length > 0 && <div className="cls-chips">{(session.topics as string[]).map((t) => <Tag key={t} variant="outlined">{t}</Tag>)}</div>}
          <section><Typography.Title level={5} className="cls-sub">Notes</Typography.Title><p className="cl-pre">{String(session.notes ?? '') || <span className="ss-empty">Nothing written yet.</span>}</p></section>
          {cases.length > 0 && (
            <section>
              <Typography.Title level={5} className="cls-sub">Cases discussed</Typography.Title>
              <ul className="cls-cases">{cases.map((c, i) => <li key={i}><div>{c.member_id ? <MemberLink id={c.member_id} name={c.member_name} /> : <span className="cl-muted">No member named</span>}</div>{c.discussed && <div><Typography.Text type="secondary">Discussed: </Typography.Text>{c.discussed}</div>}{c.decided && <div><Typography.Text type="secondary">Decided: </Typography.Text>{c.decided}</div>}</li>)}</ul>
            </section>
          )}
          {session.feedback ? <section><Typography.Title level={5} className="cls-sub">Feedback given</Typography.Title><p className="cl-pre">{String(session.feedback)}</p></section> : null}
          {actions.length > 0 && (
            <section>
              <Typography.Title level={5} className="cls-sub">Action items</Typography.Title>
              <ul className="cls-cases">{actions.map((a, i) => <li key={i}><Checkbox checked={Boolean(a.done)} disabled aria-label={a.done ? 'Done' : 'Not done'} /> {a.what}{a.who ? `, ${personName(a.who)}` : ''}{a.due ? `, due ${formatDate(a.due)}` : ''}</li>)}</ul>
            </section>
          )}
          {session.training_needs ? <section><Typography.Title level={5} className="cls-sub">Training needs</Typography.Title><p className="cl-pre">{String(session.training_needs)}</p></section> : null}
          <Facts columns={2} items={[
            { label: 'Supervisor’s signature', value: signed ? `${String(session.signer_name ?? '')}, ${formatDateTime(session.signed_at)}` : <Tag color="gold" variant="outlined">Not signed yet</Tag> },
            { label: 'Staff member’s acknowledgment', value: session.acknowledged_at ? `${String(session.acknowledged_name ?? '')}, ${formatDateTime(session.acknowledged_at)}` : <Tag variant="outlined">{signed ? 'Waiting' : 'After the supervisor signs'}</Tag> },
          ]} />
        </div>
      ) : (
        <Form form={form} layout="vertical" requiredMark="optional" disabled={saving}>
          <div className="cls-form-grid">
            <Form.Item name="supervisor_id" label="Supervisor" rules={[{ required: true, message: 'Choose the supervisor.' }]}><UserInput /></Form.Item>
            <Form.Item name="supervisee_id" label="Staff member" rules={[{ required: true, message: 'Choose the staff member.' }]}><UserInput /></Form.Item>
            <Form.Item name="session_date" label="Date" rules={[{ required: true, message: 'Enter the date.' }]}><DateInput /></Form.Item>
            <Form.Item name="start_time" label="Start"><TimeInput /></Form.Item>
            <Form.Item name="duration_minutes" label="Minutes"><InputNumber min={0} max={600} className="ss-full" inputMode="numeric" /></Form.Item>
            <Form.Item name="format" label="Format"><PicklistInput picklist="supervision_format" /></Form.Item>
            <Form.Item name="other_attendees" label="Others present" className="cls-form-wide"><Input maxLength={300} /></Form.Item>
            <Form.Item name="topics" label="Topics" className="cls-form-wide" extra="Type a topic and press Enter."><Select mode="tags" open={false} suffix={null} tokenSeparators={[',']} /></Form.Item>
          </div>
          <Form.Item name="notes" label="Notes" extra="Needed before the note can be signed."><Input.TextArea autoSize={{ minRows: 4, maxRows: 14 }} /></Form.Item>
          <Typography.Title level={5} className="cls-sub">Cases discussed</Typography.Title>
          <Form.List name="cases_discussed">
            {(fields, { add, remove }) => (
              <div className="cls-list">
                {fields.map((field) => (
                  <div key={field.key} className="cls-list-card">
                    <Form.Item name={[field.name, 'member_id']} label="Member"><LookupInput object="member" initialLabel={memberLabels[form.getFieldValue(['cases_discussed', field.name, 'member_id']) as string]} /></Form.Item>
                    <Form.Item name={[field.name, 'discussed']} label="What was discussed"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
                    <Form.Item name={[field.name, 'decided']} label="What was decided"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                    <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(field.name)}>Remove this case</Button>
                  </div>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({})}>Add a case</Button>
              </div>
            )}
          </Form.List>
          <Form.Item name="feedback" label="Feedback given" className="ss-gap-top"><Input.TextArea autoSize={{ minRows: 2, maxRows: 10 }} /></Form.Item>
          <Typography.Title level={5} className="cls-sub">Action items</Typography.Title>
          <Form.List name="action_items">
            {(fields, { add, remove }) => (
              <div className="cls-list">
                {fields.map((field) => (
                  <div key={field.key} className="cls-list-card cls-action-card">
                    <Form.Item name={[field.name, 'what']} label="What" className="cls-form-wide" rules={[{ required: true, message: 'Say what will be done, or remove this line.' }]}><Input /></Form.Item>
                    <Form.Item name={[field.name, 'who']} label="Who"><UserInput /></Form.Item>
                    <Form.Item name={[field.name, 'due']} label="Due" getValueProps={(v: string | null) => ({ value: v ? dayjs(v) : null })} normalize={(v: dayjs.Dayjs | null) => (v ? v.format('YYYY-MM-DD') : null)}><DatePicker className="ss-full" format="MM/DD/YYYY" /></Form.Item>
                    <Form.Item name={[field.name, 'done']} valuePropName="checked" label="Done"><Checkbox aria-label="Done" /></Form.Item>
                    <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove this action item" onClick={() => remove(field.name)} />
                  </div>
                ))}
                <Button icon={<PlusOutlined />} onClick={() => add({ done: false })}>Add an action item</Button>
              </div>
            )}
          </Form.List>
          <Form.Item name="training_needs" label="Training needs" className="ss-gap-top"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
          <div className="cls-form-grid">
            <Form.Item name="next_session_on" label="Next session"><DateInput /></Form.Item>
            <Form.Item name="counts_toward_hours" label="Counts toward required supervision hours" valuePropName="checked"><Switch /></Form.Item>
          </div>
        </Form>
      )}
    </Drawer>
  );
}

function PersonLog({ userId, onOpen }: { userId: string; onOpen?: (id: string) => void }) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const [range, setRange] = useState<[string, string] | null>(null);
  const query = useClinical<LogView>(['supervision-log', userId, range], `/supervision-log/${userId}${range ? `?from=${range[0]}&to=${range[1]}` : ''}`, { keep: true });
  const acknowledge = async (id: string) => {
    try { await cPost(`/supervision-sessions/${id}/acknowledge`); message.success('Acknowledged'); refresh(); }
    catch (e) { message.error(errorText(e)); }
  };
  const columns: ColumnsType<LogView['sessions'][number]> = [
    { title: 'Session', dataIndex: 'number', render: (v: string, s) => (onOpen ? <Button type="link" className="cls-name" onClick={() => onOpen(s.id)}>{v}</Button> : v) },
    { title: 'Date', dataIndex: 'session_date', render: (v: string) => formatDate(v) },
    { title: 'Supervisor', dataIndex: 'supervisor_name' },
    { title: 'Format', dataIndex: 'format', render: (v: string | null) => <PickTag list="supervision_format" value={v} /> },
    { title: 'Minutes', dataIndex: 'duration_minutes', align: 'right' },
    { title: 'Counts toward hours', dataIndex: 'counts_toward_hours', render: (v: boolean | null) => (v ? 'Yes' : 'No') },
    { title: 'Signed', dataIndex: 'signed_at', render: (v: string | null) => (v ? formatDate(v) : <Tag color="gold" variant="outlined">Not signed</Tag>) },
    { title: 'Acknowledged', dataIndex: 'acknowledged_at', render: (v: string | null, s) => (v ? formatDate(v) : s.signed_at && userId === meta.user.id ? <Button size="small" type="primary" onClick={() => void acknowledge(s.id)}>I have read this</Button> : <span className="ss-empty">—</span>) },
  ];
  return (
    <div className="cl-stack">
      <div className="cl-toolbar">
        <DatePicker.RangePicker aria-label="Dates" format="MM/DD/YYYY" allowClear value={range ? [dayjs(range[0]), dayjs(range[1])] : null} onChange={(v) => setRange(v?.[0] && v[1] ? [v[0].format('YYYY-MM-DD'), v[1].format('YYYY-MM-DD')] : null)} />
      </div>
      <Loadable query={query} rows={3}>
        {(data) => (
          <>
            <div className="cl-tiles">
              <StatTile label="Sessions" value={data.sessions.length} />
              <StatTile label="Signed sessions" value={data.signedSessions} />
              <StatTile label="Hours counted" value={data.hoursCounted} hint="Signed sessions marked as counting toward required hours" />
            </div>
            <div className="cl-table"><Table rowKey="id" size="small" columns={columns} dataSource={data.sessions} pagination={data.sessions.length > 25 ? { pageSize: 25 } : false} scroll={{ x: 'max-content' }} locale={{ emptyText: <Blank>No supervision sessions in this period.</Blank> }} /></div>
          </>
        )}
      </Loadable>
    </div>
  );
}

export function Sessions() {
  const { can, meta, personName } = useMeta();
  const canList = can('supervision_session.view');
  const supervisor = can('notes.cosign');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const list = useRecords('supervision_session', { sort: [{ field: 'session_date', dir: 'desc' }], page, pageSize: 25, ...(person ? { filters: [{ field: 'supervisee_id', op: 'eq', value: person }] } : {}) }, canList && supervisor);
  const open = list.data?.records.find((r) => r.id === openId) ?? null;

  if (!canList || !supervisor) {
    // Staff see the supervision they received. The list of everyone's sessions is for supervisors.
    return (
      <div className="cl-stack">
        <Alert type="info" showIcon title={NOT_A_BOARD_FORM} />
        <Card size="small" title="Supervision I received" className="cl-card"><PersonLog userId={meta.user.id} /></Card>
      </div>
    );
  }
  const columns: ColumnsType<RecordRow> = [
    { title: 'Session', dataIndex: 'number', render: (v: string, r) => <Button type="link" className="cls-name" onClick={() => setOpenId(r.id)}>{v}</Button> },
    { title: 'Date', dataIndex: 'session_date', render: (v: string) => formatDate(v) },
    { title: 'Supervisor', dataIndex: 'supervisor_id', render: (v: string) => personName(v) },
    { title: 'Staff member', dataIndex: 'supervisee_id', render: (v: string) => personName(v) },
    { title: 'Format', dataIndex: 'format', render: (v: string) => <PickTag list="supervision_format" value={v} /> },
    { title: 'Minutes', dataIndex: 'duration_minutes', align: 'right' },
    { title: 'Status', key: 'status', render: (_, r) => (r.acknowledged_at ? <Tag color="green" variant="outlined">Signed and acknowledged</Tag> : r.signed_at ? <Tag color="blue" variant="outlined">Signed, waiting for acknowledgment</Tag> : <Tag color="gold" variant="outlined">Draft, not signed</Tag>) },
  ];
  return (
    <div className="cl-stack">
      <Alert type="info" showIcon title={NOT_A_BOARD_FORM} />
      <div className="cl-toolbar">
        <div className="cls-person"><UserInput value={person ?? undefined} onChange={(v) => { setPerson((v as string) ?? null); setPage(1); }} /></div>
        <Typography.Text type="secondary" className="cl-small">Choose a staff member to see their supervision log and hours.</Typography.Text>
        <span className="ss-toolbar-spacer" />
        {can('supervision_session.create') && supervisor && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New session</Button>}
      </div>
      {person && (supervisor || person === meta.user.id) && <Card size="small" title={`Supervision log: ${personName(person)}`} className="cl-card"><PersonLog userId={person} onOpen={setOpenId} /></Card>}
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} /> : (
        <div className="cl-table">
          <Table<RecordRow>
            rowKey="id" size="middle" loading={list.isLoading} columns={columns} dataSource={list.data?.records ?? []} scroll={{ x: 'max-content' }}
            pagination={(list.data?.total ?? 0) > 25 ? { current: page, pageSize: 25, total: list.data?.total, onChange: setPage, showSizeChanger: false } : false}
            locale={{ emptyText: <Blank>No supervision sessions yet.</Blank> }}
          />
        </div>
      )}
      <SessionDrawer session={open} creating={creating} onClose={() => { setOpenId(null); setCreating(false); }} />
    </div>
  );
}
