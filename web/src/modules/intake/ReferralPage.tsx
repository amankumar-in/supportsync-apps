// Referral entry and detail (research CM-S04; flow steps a_manual, b_ident, b_elem, b_excl, b_assign). The form
// in the research's sections, each DHCS referral element marked when missing; beside it, what the referral came
// with (the plan's file row, as sent), the member it belongs to, values that disagree side by side, and possible
// duplicates. Actions: claim, assign, ask for information, mark duplicate, decline, accept (opens the case).
import { ArrowLeftOutlined, CheckOutlined, CopyOutlined, ExclamationCircleOutlined, FileTextOutlined, HistoryOutlined, LinkOutlined, StopOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Badge, Button, Checkbox, Collapse, Descriptions, Form, Input, Modal, Skeleton, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, formatPhone, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, FieldInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { ActivityTimeline } from '../../platform/ActivityTimeline';
import { RecordHistory } from '../../platform/RecordPage';
import { FieldValue } from '../../platform/FieldValue';
import { RecordFiles } from '../documents/files/RecordFiles';
import { PlanFormsCard } from '../planforms/PlanFormsCard';
import '../../styles/intake.css';

interface Match { id: string; number: string; name: string; date_of_birth: string | null; cin: string | null; phone: string | null; city: string | null; status: string | null; score: number; reasons: string[]; strong: boolean; same: { name: boolean; dob: boolean; cin: boolean; phone: boolean } }
interface Detail {
  referral: RecordRow; missing: Array<{ key: string; label: string; section: string }>;
  duplicates: Array<{ object: 'referral' | 'member'; id: string; number: string | null; name: string; why: string }>; matches: Match[];
  member: { id: string; number: string; name: string; status: string } | null;
  source: { fileId: string; fileNumber: string; receivedAt: string; row: number; raw: Record<string, string> } | null;
  planValues: Record<string, string>; conflicts: Array<{ field: string; memberField: string; label: string; referral: unknown; member: unknown }>;
  settings: { notOpenedHours: number | null };
}

// The research's sections for the referral form (CM-S04).
const SECTIONS: Array<{ key: string; label: string; fields: string[] }> = [
  { key: 'member', label: 'Member information', fields: ['person_first_name', 'person_last_name', 'person_dob', 'person_cin', 'person_phone', 'person_address', 'person_language', 'guardian_consent'] },
  { key: 'source', label: 'Referral source', fields: ['origin', 'referral_date', 'source_organization_id', 'source_contact_id', 'referrer_name', 'referrer_phone', 'referrer_email', 'referrer_relationship', 'program_id', 'payer_id', 'urgency', 'plan_reference'] },
  { key: 'eligibility', label: 'Eligibility', fields: ['populations', 'member_aware', 'reason', 'needs'] },
  { key: 'other', label: 'Other programs', fields: ['other_programs'] },
  { key: 'comments', label: 'Comments', fields: ['notes'] },
];
const OPEN = ['new', 'in_review', 'waiting'];

export function ReferralPage() {
  const { id = '' } = useParams();
  const { message } = App.useApp();
  const { object, field, option, personName, can } = useMeta();
  const navigate = useNavigate();
  const client = useQueryClient();
  const def = object('referral');
  const q = useQuery({ queryKey: ['intake', 'referral', id], queryFn: () => api<Detail>(`/api/intake/referrals/${id}`) });
  const [form] = Form.useForm();
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<null | 'info' | 'duplicate' | 'decline' | 'member' | 'assign'>(null);
  const [text, setText] = useState('');
  const [due, setDue] = useState<string | undefined>();
  const [dupeOf, setDupeOf] = useState<string | undefined>();
  const [notSame, setNotSame] = useState(false);
  const [memberId, setMemberId] = useState<string | undefined>();
  const [owner, setOwner] = useState<string | null>(null);
  const [backup, setBackup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const r = q.data?.referral;
  useEffect(() => { if (r) { form.setFieldsValue(r); setDirty(false); } }, [r, form]);
  const editable = Boolean(r && OPEN.includes(String(r.status)) && can('referral.edit'));
  const missing = useMemo(() => new Set((q.data?.missing ?? []).map((m) => m.key)), [q.data]);
  const refresh = () => client.invalidateQueries({ queryKey: ['intake'] });

  if (q.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 12 }} /></div>;
  if (q.error || !q.data || !r || !def) return <div className="ss-page"><Alert type="error" showIcon title="This referral could not be opened." description={(q.error as Error | null)?.message} action={<Button onClick={() => navigate('/referrals')}>Back to the inbox</Button>} /></div>;
  const d = q.data;

  const act = async (label: string, fn: () => Promise<unknown>, after?: (result: unknown) => void) => {
    setBusy(true);
    try { const result = await fn(); message.success(label); setDialog(null); setText(''); await refresh(); after?.(result); }
    catch (e) { message.error((e as Error).message); } finally { setBusy(false); }
  };
  const save = async () => {
    setSaving(true);
    try {
      const values = form.getFieldsValue(true) as Record<string, unknown>;
      const patch = Object.fromEntries(SECTIONS.flatMap((s) => s.fields).filter((k) => values[k] !== r[k]).map((k) => [k, values[k] ?? null]));
      if (Object.keys(patch).length) await api(`/api/o/referral/${id}`, { method: 'PATCH', json: patch });
      message.success('Saved'); setDirty(false); await refresh();
    } catch (e) { message.error((e as Error).message); } finally { setSaving(false); }
  };
  const resolve = (c: Detail['conflicts'][number], keep: 'referral' | 'member') => act('Updated', () => (keep === 'referral'
    ? api(`/api/o/member/${d.member!.id}`, { method: 'PATCH', json: { [c.memberField]: c.referral } })
    : api(`/api/o/referral/${id}`, { method: 'PATCH', json: { [c.field]: c.member } })));
  const status = option('referral_status', r.status);
  const canAccept = editable && d.missing.length === 0 && Boolean(d.member);
  const acceptBlocked = !d.member ? 'Link or create the member first.' : d.missing.length ? `Record first: ${d.missing.map((m) => m.label.toLowerCase()).join(', ')}.` : '';

  return (
    <div className="ss-page ri-detail">
      <header className="ss-page-head">
        <div>
          <Link to="/referrals" className="ri-back"><ArrowLeftOutlined /> Referral inbox</Link>
          <Typography.Title level={3} className="ss-page-title">{[r.person_first_name, r.person_last_name].filter(Boolean).join(' ') || 'Name not given'}</Typography.Title>
          <Space wrap size={6}>
            <Tag color={status?.color ?? 'default'} variant="filled">{status?.label ?? String(r.status)}</Tag>
            {r.urgency === 'expedited' && <Tag color="red" variant="filled">Expedited</Tag>}
            <Typography.Text type="secondary">{String(r.number)} · received {formatDateTime(String(r.received_at))} ({fromNow(String(r.received_at))})</Typography.Text>
            {Boolean(r.acknowledge_by) && !r.acknowledged_at && <Tag color="gold" variant="outlined">Acknowledge by {formatDate(String(r.acknowledge_by))}</Tag>}
          </Space>
        </div>
        <Space wrap>
          {editable && !r.owner_id && <Button onClick={() => void act('Claimed', () => api(`/api/intake/referrals/${id}/claim`, { method: 'POST' }))}>Claim</Button>}
          {editable && <Button icon={<ExclamationCircleOutlined />} onClick={() => { setText(d.missing.map((m) => m.label).join(', ')); setDialog('info'); }}>Ask for information</Button>}
          {editable && <Button icon={<CopyOutlined />} onClick={() => { setDupeOf(d.duplicates.find((x) => x.object === 'referral')?.id); setDialog('duplicate'); }}>Mark duplicate</Button>}
          {editable && <Button danger icon={<StopOutlined />} onClick={() => setDialog('decline')}>Decline</Button>}
          {editable && <Tooltip title={acceptBlocked}><Button type="primary" icon={<CheckOutlined />} disabled={!canAccept} loading={busy} onClick={() => void act('Accepted. The case is open.', () => api<RecordRow>(`/api/intake/referrals/${id}/accept`, { method: 'POST' }), (res) => { const ep = (res as RecordRow).episode_id; if (ep) navigate(`/o/episode/${String(ep)}`); })}>Accept and open the case</Button></Tooltip>}
          {Boolean(r.episode_id) && <Button type="primary" onClick={() => navigate(`/o/episode/${String(r.episode_id)}`)}>Open the case</Button>}
        </Space>
      </header>

      <div className="ri-owners">
        <span><Typography.Text type="secondary">Owner</Typography.Text> {r.owner_id ? personName(String(r.owner_id)) : <Typography.Text type="warning">Nobody</Typography.Text>}</span>
        <span><Typography.Text type="secondary">Backup</Typography.Text> {r.backup_owner_id ? personName(String(r.backup_owner_id)) : <Typography.Text type="warning">Nobody</Typography.Text>}</span>
        {editable && <Button size="small" type="link" onClick={() => { setOwner((r.owner_id as string) ?? null); setBackup((r.backup_owner_id as string) ?? null); setDialog('assign'); }}>Change</Button>}
        {r.status === 'declined' && <span><Typography.Text type="secondary">Declined because</Typography.Text> {String(r.decline_reason ?? '')}</span>}
        {r.status === 'duplicate' && r.duplicate_of_id ? <span><Typography.Text type="secondary">Duplicate of</Typography.Text> <Link to={`/referrals/${String(r.duplicate_of_id)}`}>the earlier referral</Link></span> : null}
      </div>

      <div className="ri-columns">
        <div className="ri-left">
        <Form form={form} layout="vertical" className="ri-form" disabled={!editable} onValuesChange={() => setDirty(true)} requiredMark={false}>
          {d.missing.length > 0 && editable && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${d.missing.length} referral element${d.missing.length === 1 ? ' is' : 's are'} missing`} description={d.missing.map((m) => m.label).join(' · ')} />}
          {SECTIONS.map((s) => {
            const gaps = d.missing.filter((m) => m.section === s.key).length;
            return (
              <section key={s.key} className="ri-section" aria-label={s.label}>
                <Typography.Title level={5}>{s.label} {gaps > 0 && <Badge count={`${gaps} missing`} className="ri-gap" />}</Typography.Title>
                <div className="ri-grid">
                  {s.fields.map((key) => {
                    const f = field('referral', key);
                    if (!f) return null;
                    const planned = d.planValues[key];
                    return (
                      <Form.Item key={key} name={key} className={missing.has(key) ? 'ri-missing' : ''} label={<span>{f.label}{missing.has(key) && <Tag color="orange" variant="outlined" className="ri-chip">Missing</Tag>}{r.origin === 'plan_assignment_file' && Boolean(r[key]) && (planned === undefined || String(planned) === String(r[key])) && ['person_first_name', 'person_last_name', 'person_dob', 'person_cin', 'populations'].includes(key) && <Tag color="blue" variant="outlined" className="ri-chip">From the plan</Tag>}</span>}
                        extra={f.help}>
                        <FieldInput field={f} />
                      </Form.Item>
                    );
                  })}
                </div>
              </section>
            );
          })}
          {editable && (
            <div className="ri-save">
              <Button type="primary" disabled={!dirty} loading={saving} onClick={() => void save()}>Save</Button>
              {dirty && <Typography.Text type="secondary">Unsaved changes</Typography.Text>}
            </div>
          )}
        </Form>
        {can('document.view') && (
          <section className="ri-section ri-files" aria-label="Referral documents">
            <Typography.Title level={5}><FileTextOutlined /> Referral documents</Typography.Title>
            <Typography.Paragraph type="secondary">The referral as it arrived: the form, fax or letter, and anything sent with it. Each file is kept as received, with its fingerprint, and also shows on the member once the referral is linked.</Typography.Paragraph>
            <RecordFiles object="referral" id={id} label={`Referral ${String(r.number)}`} category="referral" emptyText={<><strong>No document is on this referral yet</strong><br />Drop the referral form here, or use Upload.</>} />
          </section>
        )}
        <section className="ri-section" aria-label="Activity">
          <Typography.Title level={5}><HistoryOutlined /> Activity</Typography.Title>
          <Typography.Paragraph type="secondary">Calls, emails, meetings and notes about this referral, newest first.</Typography.Paragraph>
          <ActivityTimeline object="referral" id={id} canAdd={can('referral.edit')} />
          <Collapse ghost className="ri-history" items={[{ key: 'h', label: 'Every change to this referral', children: <RecordHistory object="referral" id={id} /> }]} />
        </section>
        </div>

        <aside className="ri-side">
          <section className="ri-card" aria-label="Member">
            <Typography.Title level={5}>Member</Typography.Title>
            {d.member
              ? <Space orientation="vertical" size={4}><Link to={`/o/member/${d.member.id}`}><LinkOutlined /> {d.member.name}</Link><Typography.Text type="secondary">{d.member.number} · {option('member_status', d.member.status)?.label ?? d.member.status}</Typography.Text></Space>
              : <Space orientation="vertical" size={6}><Typography.Text type="secondary">Not linked to a member yet. Accepting needs one.</Typography.Text>{editable && <Button icon={<UserAddOutlined />} onClick={() => { setMemberId(undefined); setNotSame(false); setText(''); setDialog('member'); }}>Create or choose the member</Button>}</Space>}
            {d.conflicts.length > 0 && (
              <div className="ri-conflicts">
                <Typography.Text strong>Values that disagree</Typography.Text>
                {d.conflicts.map((c) => (
                  <div key={c.field} className="ri-conflict">
                    <div className="ri-conflict-label">{c.label}</div>
                    <div className="ri-conflict-pair">
                      <div><Typography.Text type="secondary">Referral</Typography.Text><div>{String(c.referral)}</div>{editable && <Button size="small" onClick={() => void resolve(c, 'referral')}>Use this</Button>}</div>
                      <div><Typography.Text type="secondary">Member record</Typography.Text><div>{String(c.member)}</div>{editable && <Button size="small" onClick={() => void resolve(c, 'member')}>Use this</Button>}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
          {can('plan_form.view') && Boolean(r.payer_id) && <PlanFormsCard subject={{ referralId: id }} kinds={['referral', 'screening']} />}
          {d.duplicates.length > 0 && (
            <section className="ri-card ri-card-warn" aria-label="Possible duplicates">
              <Typography.Title level={5}>Possible duplicates</Typography.Title>
              <ul className="ri-list">{d.duplicates.map((x) => <li key={x.id}><Link to={x.object === 'referral' ? `/referrals/${x.id}` : `/o/member/${x.id}`}>{x.number} {x.name}</Link> <Typography.Text type="secondary">· {x.why}</Typography.Text></li>)}</ul>
            </section>
          )}
          <section className="ri-card" aria-label="As received">
            <Typography.Title level={5}><FileTextOutlined /> As received</Typography.Title>
            {d.source ? (
              <>
                <Typography.Paragraph type="secondary">Row {d.source.row} of the plan’s file <Link to={`/exchange?tab=receive&file=${d.source.fileId}`}>{d.source.fileNumber}</Link>, received {formatDateTime(d.source.receivedAt)}. Shown exactly as sent.</Typography.Paragraph>
                <Descriptions size="small" column={1} className="ri-raw" items={Object.entries(d.source.raw).filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => ({ key: k, label: k, children: String(v) }))} />
              </>
            ) : <Typography.Paragraph type="secondary">{option('referral_origin', r.origin)?.label ? `Came from: ${option('referral_origin', r.origin)!.label}.` : ''} No file came with this referral. Add the referral form or letter under Referral documents on this page.</Typography.Paragraph>}
          </section>
          <section className="ri-card" aria-label="Deadlines">
            <Typography.Title level={5}>Deadlines</Typography.Title>
            <Descriptions size="small" column={1} items={['acknowledge_by', 'acknowledged_at', 'decision_due', 'decided_at', 'opened_at', 'escalated_at'].filter((k) => field('referral', k)).map((k) => ({ key: k, label: field('referral', k)!.label, children: r[k] ? <FieldValue field={field('referral', k)!} record={r} /> : <Typography.Text type="secondary">{k === 'acknowledge_by' ? 'No time is set on the payer' : k === 'decision_due' ? 'Not set' : 'Not yet'}</Typography.Text> }))} />
            {d.settings.notOpenedHours && <Typography.Text type="secondary" className="ri-small">If nobody opens a referral within {d.settings.notOpenedHours} hours, the backup and the supervisors are told.</Typography.Text>}
          </section>
        </aside>
      </div>

      <Modal title="Ask for information" open={dialog === 'info'} onCancel={() => setDialog(null)} okText="Ask and wait" confirmLoading={busy} onOk={() => void act('Waiting on information. A follow-up task is on your list.', () => api(`/api/intake/referrals/${id}/request-information`, { json: { what: text, dueDate: due ?? null } }))} destroyOnHidden>
        <Space orientation="vertical" className="ss-full">
          <Typography.Text>What is missing? The referral waits, and a task to follow up with {r.referrer_name ? String(r.referrer_name) : 'the referrer'} goes to the owner.</Typography.Text>
          <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 3 }} maxLength={1000} aria-label="What is missing" />
          <label className="ri-field"><span>Follow up by</span><DateInput value={due} onChange={(v) => setDue(v ?? undefined)} /></label>
        </Space>
      </Modal>
      <Modal title="Mark as a duplicate" open={dialog === 'duplicate'} onCancel={() => setDialog(null)} okText="Mark duplicate" okButtonProps={{ disabled: !dupeOf }} confirmLoading={busy} onOk={() => void act('Marked as a duplicate', () => api(`/api/intake/referrals/${id}/duplicate`, { json: { ofReferralId: dupeOf ?? null, note: text || null } }))} destroyOnHidden>
        <Space orientation="vertical" className="ss-full">
          <label className="ri-field"><span>Duplicate of</span><LookupInput object="referral" value={dupeOf} onChange={(v) => setDupeOf((v as string) ?? undefined)} placeholder="Find the earlier referral" /></label>
          <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} placeholder="Why it is the same person (kept in the history)" autoSize={{ minRows: 2 }} maxLength={1000} aria-label="Why" />
        </Space>
      </Modal>
      <Modal title="Decline the referral" open={dialog === 'decline'} onCancel={() => setDialog(null)} okText="Decline" okButtonProps={{ danger: true, disabled: !text.trim() }} confirmLoading={busy} onOk={() => void act('Declined', () => api(`/api/intake/referrals/${id}/decline`, { json: { reason: text } }))} destroyOnHidden>
        <Typography.Paragraph>The reason is kept on the referral and goes back to the referrer and the plan when the loop is closed.</Typography.Paragraph>
        <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 3 }} maxLength={1000} aria-label="Reason declined" />
      </Modal>
      <Modal title="Who is this person?" open={dialog === 'member'} onCancel={() => setDialog(null)} width={860} footer={null} destroyOnHidden>
        <div className="ri-match">
          <Descriptions size="small" column={{ xs: 1, sm: 2, md: 4 }} title="On the referral" items={[
            { key: 'name', label: 'Name', children: [r.person_first_name, r.person_last_name].filter(Boolean).join(' ') || 'Not given' },
            { key: 'dob', label: 'Date of birth', children: r.person_dob ? formatDate(String(r.person_dob)) : 'Not given' },
            { key: 'cin', label: 'Medi-Cal ID', children: r.person_cin ? String(r.person_cin) : 'Not given' },
            { key: 'phone', label: 'Phone', children: r.person_phone ? formatPhone(r.person_phone) : 'Not given' },
          ]} />
          <Typography.Title level={5}>{d.matches.length ? `People on file who may be this person (${d.matches.length})` : 'Nobody on file looks like this person'}</Typography.Title>
          {d.matches.length === 0 ? <Typography.Paragraph type="secondary">Checked every member for the same Medi-Cal ID, the same or a similar name with the same birth date, a very similar name, and the same phone number.</Typography.Paragraph> : (
            <Table<Match> size="small" rowKey="id" pagination={false} dataSource={d.matches} scroll={{ x: 720 }} columns={[
              { title: 'Member', key: 'name', render: (_, m) => <><a href={`/o/member/${m.id}`} target="_blank" rel="noreferrer">{m.name}</a><br /><Typography.Text type="secondary" className="ri-small">{m.number}{m.status ? ` · ${option('member_status', m.status)?.label ?? m.status}` : ''}{m.city ? ` · ${m.city}` : ''}</Typography.Text></> },
              { title: 'Date of birth', key: 'dob', render: (_, m) => <span className={`ri-nowrap${m.same.dob ? ' ri-same' : ''}`}>{m.date_of_birth ? formatDate(m.date_of_birth) : ''}</span> },
              { title: 'Medi-Cal ID', key: 'cin', render: (_, m) => <span className={`ri-nowrap${m.same.cin ? ' ri-same' : ''}`}>{m.cin ?? ''}</span> },
              { title: 'Phone', key: 'phone', render: (_, m) => <span className={`ri-nowrap${m.same.phone ? ' ri-same' : ''}`}>{m.phone ? formatPhone(m.phone) : ''}</span> },
              { title: 'Why', key: 'why', render: (_, m) => <Space size={4} wrap>{m.reasons.map((reason) => <Tag key={reason} color={m.strong ? 'red' : 'gold'} variant="filled">{reason}</Tag>)}</Space> },
              { title: <span className="ss-sr-only">Choose</span>, key: 'act', align: 'right', render: (_, m) => <Button size="small" type="primary" loading={busy} onClick={() => void act('Member linked', () => api(`/api/intake/referrals/${id}/member`, { json: { memberId: m.id } }))}>This is the member</Button> },
            ]} />
          )}
          {d.matches.length > 0 && <Typography.Text type="secondary" className="ri-small">Values in bold are the same as on the referral. A name opens that member in a new tab.</Typography.Text>}
          <div className="ri-match-row">
            <Typography.Text strong>Someone else on file</Typography.Text>
            <div className="ri-match-pick"><LookupInput object="member" value={memberId} onChange={(v) => setMemberId((v as string) ?? undefined)} placeholder="Search members by name, Medi-Cal ID or phone" /></div>
            <Button disabled={!memberId} loading={busy} onClick={() => void act('Member linked', () => api(`/api/intake/referrals/${id}/member`, { json: { memberId } }))}>Link this member</Button>
          </div>
          <div className="ri-match-new">
            <Typography.Text strong>A new person</Typography.Text>
            {d.matches.some((m) => m.same.cin) ? <Alert type="error" showIcon title="A member already has this Medi-Cal ID" description="Two members cannot share a Medi-Cal ID. Link the referral to that member, or correct the ID on the referral." /> : (
              <>
                {d.matches.length > 0 && <Checkbox checked={notSame} onChange={(e) => setNotSame(e.target.checked)}>I looked at {d.matches.length === 1 ? 'the person' : `all ${d.matches.length} people`} above. {d.matches.length === 1 ? 'They are' : 'None of them is'} not the person on this referral.</Checkbox>}
                {d.matches.some((m) => m.strong) && <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} maxLength={400} autoSize={{ minRows: 2 }} placeholder="How do you know this is a different person? For example: twins, confirmed with the referrer by phone." aria-label="How you know this is a different person" />}
                <Button icon={<UserAddOutlined />} loading={busy} disabled={(d.matches.length > 0 && !notSame) || (d.matches.some((m) => m.strong) && !text.trim())}
                  onClick={() => void act('Member created', () => api(`/api/intake/referrals/${id}/member`, { json: { create: true, notSamePerson: d.matches.length > 0 ? notSame : undefined, reason: text.trim() || null } }))}>Create a new member from this referral</Button>
              </>
            )}
          </div>
        </div>
      </Modal>
      <Modal title="Owner and backup" open={dialog === 'assign'} onCancel={() => setDialog(null)} okText="Save" confirmLoading={busy} onOk={() => void act('Assigned', () => api(`/api/intake/referrals/${id}/assign`, { json: { ownerId: owner, backupOwnerId: backup } }))} destroyOnHidden>
        <Space orientation="vertical" className="ss-full">
          <label className="ri-field"><span>Owner</span><UserInput value={owner ?? undefined} onChange={(v) => setOwner((v as string) ?? null)} /></label>
          <label className="ri-field"><span>Backup owner</span><UserInput value={backup ?? undefined} onChange={(v) => setBackup((v as string) ?? null)} /></label>
        </Space>
      </Modal>
    </div>
  );
}

