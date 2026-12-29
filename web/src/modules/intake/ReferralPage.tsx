// Referral entry and detail (research CM-S04; flow steps a_manual, b_ident, b_elem, b_excl, b_assign). The form
// in the research's sections, each DHCS referral element marked when missing; beside it, what the referral came
// with (the plan's file row, as sent), the member it belongs to, values that disagree side by side, and possible
// duplicates. Actions: claim, assign, ask for information, mark duplicate, decline, accept (opens the case).
import type { ReactNode } from 'react';
import { awayItem, useAiAway } from '../ai/AiButton';
import { useAiButtons, WriteWithAi } from '../ai/WriteWithAi';
import { ReadText } from './ReadText';
import { RecordBack } from '../../platform/RecordBack';
import { useSize } from '../../ui/size';
import { Columns, Facts, Fold, Head, MoreActions, Notice, Page, Panel } from '../../ui/Page';
import { RecordsCard } from '../billing/RecordsCard';
import { LinkOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Collapse, Descriptions, Form, Input, InputNumber, Modal, Segmented, Skeleton, Space, Tag, Tooltip, Typography, type MenuProps } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { act as actions } from '../../lib/act';
import { api } from '../../lib/api';
import { fillAround, savedNow, typedIn } from '../../lib/fill-around';
import { formatDate, formatDateTime, formatPhone, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { CreateDocument } from '../documents/files/CreateDocument';
import type { RecordRow } from '../../lib/types';
import { DateInput, FieldInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { AddInPlace } from '../../platform/RecordForm';
import { ActivityTimeline } from '../../platform/ActivityTimeline';
import { RecordHistory } from '../../platform/RecordPage';
import { FieldValue } from '../../platform/FieldValue';
import { RecordFiles } from '../documents/files/RecordFiles';
import { PlanFormsCard } from '../planforms/PlanFormsCard';
import { ServiceGuide } from '../planforms/ServiceGuide';
import { DataTable } from '../../platform/DataTable';
import { useSensitiveTags } from '../../platform/SensitiveTags';
import { RestrictedRecord } from '../security/RestrictedRecords';
import { NewReferralDrawer } from '../clinical/referrals/NewReferral';
import { SendReferrerStatus } from './ReferrerStatus';
import { AcceptReferral } from './AcceptReferral';
import { StatusHistory } from './StatusHistory';
import { Criteria } from './Criteria';
import { ProgramCriteria } from './ProgramCriteria';
import { AddServices, RequestServices, useProgramNames } from './RequestServices';
import { Original } from './Original';
import '../../styles/intake.css';

interface Match { id: string; number: string; name: string; date_of_birth: string | null; cin: string | null; phone: string | null; city: string | null; status: string | null; score: number; reasons: string[]; strong: boolean; mayLink?: boolean; same: { name: boolean; dob: boolean; cin: boolean; phone: boolean } }
/** Questions of ECM only: a referral for another program shows one only when it was answered. */
const ECM_ONLY = ['populations', 'preferred_provider', 'referrer_recommends_self'];
interface Detail {
  /** No for a program other than ECM: its referral is not asked the ECM questions. */ ecm?: boolean;
  matchAsked: { name: string | null } | null; mayDecideMatch: boolean; ackSource: string | null;
  planVerified: boolean | null;
  referral: RecordRow; missing: Array<{ key: string; label: string; section: string }>;
  duplicates: Array<{ object: 'referral' | 'member'; id: string; number: string | null; name: string; why: string }>; matches: Match[];
  member: { id: string; number: string; name: string; status: string } | null;
  source: { fileId: string; fileNumber: string; receivedAt: string; row: number; raw: Record<string, string> } | null;
  planValues: Record<string, string>; conflicts: Array<{ field: string; memberField: string; label: string; referral: unknown; member: unknown }>;
  settings: { notOpenedHours: number | null; notEligibleReport: string | null };
  eligibility: { id: string; active: boolean | null; checked_on: string; payer: string | null } | null; minor: boolean; dual?: string | null;
  careTeam: { care_manager_id: string | null; backup_care_manager_id: string | null } | null;
}

// The research's sections for the referral form (CM-S04).
const SECTIONS: Array<{ key: string; label: string; fields: string[] }> = [
  { key: 'member', label: 'Member information', fields: ['person_first_name', 'person_last_name', 'person_dob', 'person_cin', 'person_phone', 'person_phone_unknown', 'person_address', 'person_county', 'person_language', 'guardian_consent'] },
  { key: 'source', label: 'Referral source', fields: ['origin', 'arrived_by', 'referral_date', 'source_organization_id', 'source_contact_id', 'referrer_name', 'referrer_title', 'referrer_npi', 'referrer_phone', 'referrer_email', 'referrer_relationship', 'program_id', 'service_key', 'payer_id', 'urgency', 'referral_type', 'referrer_kind', 'referrer_contracted', 'needs_authorization', 'plan_reference'] },
  { key: 'eligibility', label: 'Eligibility', fields: ['populations', 'member_aware', 'member_agrees', 'member_agreed_on', 'preferred_provider', 'referrer_recommends_self', 'reason', 'needs'] },
  { key: 'other', label: 'Other programs', fields: ['other_programs'] },
  { key: 'comments', label: 'Comments', fields: ['notes'] },
];
// The guided intake walks the same sections one at a time (research CM-S04, MEMB-081); each step saves, and it resumes at the first item still missing.
const STEPS: Array<{ title: string; sections: string[] }> = [
  { title: 'Member', sections: ['member'] }, { title: 'Source', sections: ['source'] }, { title: 'Eligibility', sections: ['eligibility'] }, { title: 'Notes', sections: ['other', 'comments'] },
];
const CLOSED = ['converted', 'declined', 'duplicate'];
// Who referred the member can still be completed after acceptance: the plan's referral form prints it.
const AFTER = ['source_organization_id', 'source_contact_id', 'referrer_name', 'referrer_title', 'referrer_npi', 'referrer_phone', 'referrer_email', 'referrer_relationship', 'referral_type', 'referrer_kind', 'referrer_contracted', 'needs_authorization', 'plan_reference'];

export function ReferralPage() {
  const { id = '' } = useParams();
  const { message } = App.useApp();
  const { object, field, option, personName, can, picklist, meta } = useMeta();
  const navigate = useNavigate();
  const client = useQueryClient();
  const def = object('referral');
  const q = useQuery({ queryKey: ['intake', 'referral', id], queryFn: () => api<Detail>(`/api/intake/referrals/${id}`) });
  const [form] = Form.useForm(); const programs = useProgramNames(); const chosen = Form.useWatch('program_id', form) as string | undefined; const services = programs.data?.programs.find((p) => p.id === (chosen ?? q.data?.referral.program_id))?.services ?? [];
  const [dirty, setDirty] = useState(false); const aiOn = useAiButtons(); const aiAway = useAiAway(); const [reading, setReading] = useState(false);
  const phone = useSize() === 'phone';
  const [params, setParams] = useSearchParams();
  const step = params.has('step') ? Math.min(STEPS.length - 1, Math.max(0, Number(params.get('step')) || 0)) : null;
  const goStep = (n: number | null) => setParams(n === null ? {} : { step: String(n) }, { replace: true });
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<null | 'info' | 'duplicate' | 'decline' | 'member' | 'assign' | 'accept' | 'status' | 'waitlist' | 'unlist' | 'services'>(null);
  const [onward, setOnward] = useState(false); const [letter, setLetter] = useState(false); const [priority, setPriority] = useState<number | null>(50); const [outcome, setOutcome] = useState('declined');
  const [text, setText] = useState('');
  const [due, setDue] = useState<string | undefined>();
  const [dupeOf, setDupeOf] = useState<string | undefined>();
  const [notSame, setNotSame] = useState(false);
  const [memberId, setMemberId] = useState<string | undefined>();
  const [owner, setOwner] = useState<string | null>(null);
  const [backup, setBackup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const r = q.data?.referral;
  useEffect(() => { if (r) { fillAround(form, r, String(r.id)); setDirty(form.isFieldsTouched()); } }, [r, form]);
  const editable = Boolean(r && !CLOSED.includes(String(r.status)) && can('referral.edit'));
  const accepted = Boolean(r && r.status === 'converted' && can('referral.edit'));
  const missing = useMemo(() => new Set((q.data?.missing ?? []).map((m) => m.key)), [q.data]);
  const refresh = () => client.invalidateQueries({ queryKey: ['intake'] });
  const sensitive = useSensitiveTags('referral', r ? { id, memberId: r.member_id, tags: r.sensitive_tags } : null);

  if (q.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 12 }} /></div>;
  if (q.error || !q.data || !r || !def) return <RestrictedRecord object="referral" id={id} title="Restricted referral" back={{ to: '/referrals', label: 'Referral inbox' }} other={<div className="ss-page"><Alert type="error" showIcon title="Referral could not be opened" description={(q.error as Error | null)?.message} action={<Button onClick={() => navigate('/referrals')}>Referral inbox</Button>} /></div>} />;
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
      message.success('Saved'); setDirty(false); savedNow(form); await refresh();
    } catch (e) { message.error((e as Error).message); } finally { setSaving(false); }
  };
  const firstOpen = () => Math.max(0, STEPS.findIndex((x) => d.missing.some((m) => x.sections.includes(m.section))));
  const resolve = (c: Detail['conflicts'][number], keep: 'referral' | 'member') => act('Updated', () => (keep === 'referral'
    ? api(`/api/o/member/${d.member!.id}`, { method: 'PATCH', json: { [c.memberField]: c.referral } })
    : api(`/api/o/referral/${id}`, { method: 'PATCH', json: { [c.field]: c.member } })));
  const status = option('referral_status', r.status);
  const canAccept = editable && d.missing.length === 0 && Boolean(d.member);
  const acceptBlocked = !d.member ? 'Link a member first.' : d.missing.length ? `Missing: ${d.missing.map((m) => m.label).join(', ')}.` : '';

  // What stands between this referral and its acceptance is the one thing to press; Accept takes its place once nothing does.
  const who = Boolean(r.person_first_name && r.person_last_name && r.person_dob);
  const link = () => { setMemberId(undefined); setNotSame(false); setText(''); setDialog('member'); };
  const before = !editable || d.member ? null
    : d.matches.length ? { why: d.matches.length === 1 ? 'Someone on file may be this person' : `${d.matches.length} people on file may be this person`, then: 'Compare before you accept.', label: 'Compare', run: link }
      : who ? { why: 'Nobody on file matches this person', then: 'Create the member before you accept.', label: 'Create member', run: () => void act('Member created', () => api(`/api/intake/referrals/${id}/member`, { json: { create: true } })) }
        : { why: 'No member is linked yet', then: 'Record the first name, last name and date of birth. The member is created from them.', label: 'Link member', run: link };
  // The plan's answer comes first once the referral is decided; while it is being worked, what was referred comes first.
  const told = r.direction !== 'out' && step === null && <Panel><StatusHistory referralId={id} memberId={d.member?.id ?? null} /></Panel>;
  const facts = [r.status === 'declined' && r.decline_reason ? `Why not taken on: ${String(r.decline_reason).replace(/\.\s*$/, '')}` : '',
    `Received ${formatDateTime(String(r.received_at))} (${fromNow(String(r.received_at))})`, `Owner: ${r.owner_id ? personName(String(r.owner_id)) : 'no one'}`,
    r.acknowledge_by && !r.acknowledged_at ? `Acknowledge by ${formatDate(String(r.acknowledge_by))}` : ''].filter(Boolean).join(' · ');
  const items = editable ? [
    !r.acknowledged_at && r.owner_id === meta?.user.id && ['new', 'in_review'].includes(String(r.status)) && { key: 'claim', label: 'Acknowledge', onClick: () => void act('Acknowledged', () => api(`/api/intake/referrals/${id}/claim`, { method: 'POST' })) },
    !r.owner_id && { key: 'claim', label: 'Claim', onClick: () => void act('Claimed', () => api(`/api/intake/referrals/${id}/claim`, { method: 'POST' })) },
    { key: 'assign', label: 'Change owner', onClick: () => { setOwner((r.owner_id as string) ?? null); setBackup((r.backup_owner_id as string) ?? null); setDialog('assign'); } },
    { key: 'guided', label: step === null ? 'Guided intake' : 'Show the whole referral', onClick: () => goStep(step === null ? firstOpen() : null) },
    aiOn && !r.sensitive_tags && awayItem(aiAway, { key: 'read', label: 'Fill from referral text', onClick: () => setReading(true) }),
    { key: 'status', label: 'Change status', onClick: () => setDialog('status') },
    r.status !== 'waitlisted' && { key: 'waitlist', label: 'Put on the waitlist', onClick: () => setDialog('waitlist') },
    r.status === 'waitlisted' && { key: 'unlist', label: 'Remove from waitlist', onClick: () => setDialog('unlist') },
    Boolean(r.service_key) && services.length > 1 && can('referral.create') && { key: 'services', label: 'Add other services', onClick: () => setDialog('services') },
    { key: 'duplicate', label: 'Mark duplicate', onClick: () => { setDupeOf(d.duplicates.find((x) => x.object === 'referral')?.id); setDialog('duplicate'); } },
    ...sensitive.items,
    { key: 'decline', label: 'Decline', danger: true, onClick: () => setDialog('decline') },
  ].filter(Boolean) as NonNullable<MenuProps['items']> : sensitive.items;

  return (
    <Page cards className="ri-detail">
      <RecordBack object="referral" record={r} to="/referrals" label="Referral inbox" />
      <Head title={(() => { const who = [r.person_first_name, r.person_last_name].filter(Boolean).join(' '); return who ? `Referral for ${who}` : 'Referral, name not provided'; })()} tab="Referral"
        status={<><Tag color={status?.color ?? 'default'} variant="filled">{r.status === 'converted' ? 'Accepted by us' : r.status === 'declined' ? 'Not taken on by us' : status?.label ?? String(r.status)}</Tag>{r.urgency === 'expedited' && <Tag color="red" variant="filled">Expedited</Tag>}</>}
        about={<>{facts}{r.status === 'duplicate' && r.duplicate_of_id ? <> · <Link to={`/referrals/${String(r.duplicate_of_id)}`}>Earlier referral</Link></> : null}</>}
        actions={<>
          {!editable && items.length > 0 && <MoreActions items={items} />}
          {editable && <MoreActions items={items}><Button onClick={() => { setText(d.missing.map((m) => m.label).join(', ')); setDialog('info'); }}>Request information</Button></MoreActions>}
          {editable && before && !phone && <Button type={dirty ? 'default' : 'primary'} disabled={dirty} loading={busy} onClick={before.run}>{before.label}</Button>}
          {editable && !before && <Tooltip title={acceptBlocked}><Button type={dirty ? 'default' : 'primary'} disabled={!canAccept} onClick={() => setDialog('accept')}>Accept referral</Button></Tooltip>}
          <SendReferrerStatus referralId={id} updated={r.updated_at} />
          {['declined', 'waitlisted', 'accepted'].includes(String(r.status)) && d.member && can('document.create') && <Button onClick={() => setLetter(true)}>Notice letter</Button>}
          {r.status === 'declined' && d.member && can('referral_out.create') && <Button type="primary" onClick={() => setOnward(true)}>Refer elsewhere</Button>}
          {Boolean(r.episode_id) && (r.sensitive_tags ? <Button type="primary" onClick={() => navigate(`/o/member/${String(r.member_id)}`)}>Member’s record</Button> : <Button type="primary" onClick={() => navigate(`/o/episode/${String(r.episode_id)}`)}>Open episode</Button>)}
        </>} />
      {sensitive.dialog}
      {reading && <ReadText referralId={id} onClose={() => setReading(false)} onUse={(values) => { typedIn(form, values); setDirty(true); }} />}
      {letter && d.member && <CreateDocument record={{ object: 'referral', id }} onClose={() => setLetter(false)} />}
      {onward && d.member && <NewReferralDrawer open member={d.member} from={{ referralId: id, reason: r.reason ? String(r.reason) : null }} onClose={() => setOnward(false)} />}
      <Notice of={[
        editable && d.missing.length > 0 && { tone: 'warn', title: `${d.missing.length} required ${d.missing.length === 1 ? 'item is' : 'items are'} missing`, why: 'Each one is marked on its field.' },
        before && { tone: 'info', title: before.why, why: before.then, action: phone && <Button type={dirty ? 'default' : 'primary'} disabled={dirty} loading={busy} onClick={before.run}>{before.label}</Button> },
      ]} />

      <Columns side={<div className="ri-side">
          <Panel><Original referralId={id} /></Panel>
          {(d.member || d.conflicts.length > 0) && <Panel title="Member">
            {d.member && <Space orientation="vertical" size={4}><Link to={`/o/member/${d.member.id}`}><LinkOutlined /> {d.member.name}</Link><Typography.Text type="secondary">{d.member.number} · {option('member_status', d.member.status)?.label ?? d.member.status}</Typography.Text></Space>}
            {d.conflicts.length > 0 && (
              <div className="ri-conflicts">
                <Typography.Text strong>Conflicting values</Typography.Text>
                {d.conflicts.map((c) => (
                  <div key={c.field} className="ri-conflict">
                    <div className="l-quiet l-tiny">{c.label}</div>
                    <div className="ri-conflict-pair l-grid l-g8 l-two">
                      <div><Typography.Text type="secondary">Referral</Typography.Text><div>{String(c.referral)}</div>{editable && <Button size="small" onClick={() => void resolve(c, 'referral')}>Use this</Button>}</div>
                      <div><Typography.Text type="secondary">Member</Typography.Text><div>{String(c.member)}</div>{editable && <Button size="small" onClick={() => void resolve(c, 'member')}>Use this</Button>}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>}
          {Boolean(r.payer_id && r.service_key) && <Panel><ServiceGuide referralId={id} /></Panel>}
          {d.duplicates.length > 0 && (
            <Panel title="Possible duplicates" className="ri-warn">
              <ul className="ri-list">{d.duplicates.map((x) => <li key={x.id}><Link to={x.object === 'referral' ? `/referrals/${x.id}` : `/o/member/${x.id}`}>{x.number} {x.name}</Link> <Typography.Text type="secondary">· {x.why}</Typography.Text></li>)}</ul>
            </Panel>
          )}
          <Panel title="Details">
            <Facts items={[['Reference', String(r.number)], ['Backup', r.backup_owner_id ? personName(String(r.backup_owner_id)) : 'no one'],
              ...['acknowledge_by', 'acknowledged_at', 'decision_due', 'decided_at', 'opened_at', 'escalated_at'].filter((k) => field('referral', k) && (r[k] || (k === 'acknowledge_by' && !r.acknowledged_at) || (k === 'decision_due' && !r.decided_at))).map((k): [string, ReactNode] => [({ acknowledge_by: 'Acknowledge by', acknowledged_at: 'Acknowledged', decision_due: 'Our decision due', decided_at: 'We decided', escalated_at: 'Escalated' } as Record<string, string>)[k] ?? field('referral', k)!.label,
                r[k] ? <><FieldValue field={field('referral', k)!} record={r} />{k === 'acknowledge_by' && d.ackSource && <Typography.Text type="secondary" className="ri-small"> {d.ackSource}</Typography.Text>}</> : <Typography.Text type="secondary">{k === 'acknowledge_by' ? 'No deadline set on the payer' : 'Not set'}</Typography.Text>])]} />
            {d.settings.notOpenedHours && !r.opened_at && !r.escalated_at && <Typography.Text type="secondary" className="ri-small">Escalates to the backup owner and supervisors after {d.settings.notOpenedHours} hours unopened.</Typography.Text>}
          </Panel>
          <Panel title="As received">
            {d.source ? (
              <>
                <Typography.Paragraph type="secondary">Row {d.source.row} · <Link to={`/exchange/files/${d.source.fileId}`}>{d.source.fileNumber}</Link> · Received {formatDateTime(d.source.receivedAt)}</Typography.Paragraph>
                <Descriptions size="small" column={1} className="ri-raw" items={Object.entries(d.source.raw).filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => ({ key: k, label: k, children: String(v) }))} />
              </>
            ) : <Typography.Paragraph type="secondary">{option('referral_origin', r.origin)?.label ? `Origin: ${option('referral_origin', r.origin)!.label}. ` : ''}{r.arrived_by === 'web_form' ? 'Sent through the website form' : `Entered${r.created_by ? ` by ${personName(String(r.created_by))}` : ''}`} on {formatDateTime(String(r.created_at))}.</Typography.Paragraph>}
          </Panel>
      </div>}>
        <div className="ri-left">
        {!editable && told}
        {step === null && Boolean(r.service_key) && <Panel><RequestServices referralId={id} /></Panel>}
        {dialog === 'services' && <AddServices referralId={id} service={String(r.service_key)} services={services} onClose={() => setDialog(null)} />}
        <AddInPlace><Form form={form} layout="vertical" className={editable ? 'ri-form l-min0' : 'ri-form l-min0 ss-form-read'} disabled={!editable && !accepted} onValuesChange={() => setDirty(true)} requiredMark={false}>
          {step !== null && <Segmented block className="ss-gap-bottom" aria-label="Intake step" value={step} onChange={(n) => void save().then(() => goStep(Number(n)))} options={STEPS.map((x, i) => ({ value: i, label: x.title }))} />}
          {SECTIONS.filter((s) => step === null || STEPS[step]!.sections.includes(s.key)).map((s) => {
            // A decided referral is read: what was recorded, and the fields that can still be completed. The rest is not shown empty.
            const empty = (key: string) => r[key] == null || r[key] === '' || r[key] === false || (Array.isArray(r[key]) && !(r[key] as unknown[]).length);
            // An empty field that matters is still said: what the referral lacked, and a guardian's consent for somebody under 18.
            const open = (key: string) => !editable && step === null && empty(key) && !(accepted && AFTER.includes(key));
            const kept = (key: string) => editable || step !== null || !empty(key) || (accepted && AFTER.includes(key)) || missing.has(key) || (key === 'guardian_consent' && d.minor);
            if (!s.fields.some(kept)) return null;
            const body = (
                <div className="ri-grid">
                  {s.fields.filter(kept).filter((key) => key !== 'person_phone_unknown' || r.person_phone_unknown === true || !r.person_phone).filter((key) => d.ecm !== false || !ECM_ONLY.includes(key) || Boolean(r[key]) && !(Array.isArray(r[key]) && !(r[key] as unknown[]).length)).filter((key) => key !== 'guardian_consent' || d.minor || Boolean(r.guardian_consent)).filter((key) => key !== 'service_key' || services.length > 1 || Boolean(r.service_key)).map((key) => {
                    const f = field('referral', key);
                    if (!f) return null;
                    const planned = d.planValues[key];
                    return (
                      <Form.Item key={key} name={open(key) ? undefined : key} validateStatus={missing.has(key) ? 'warning' : undefined} label={<span>{f.label}{missing.has(key) && <Tag color="orange" variant="outlined" className="ri-chip">Missing</Tag>}{key === 'payer_id' && d.planVerified === false && <Tag color="orange" variant="outlined" className="ri-chip">Plan not verified</Tag>}{r.origin === 'plan_assignment_file' && Boolean(r[key]) && (planned === undefined || String(planned) === String(r[key])) && ['person_first_name', 'person_last_name', 'person_dob', 'person_cin', 'populations'].includes(key) && <Tag color="blue" variant="outlined" className="ri-chip">From plan</Tag>}</span>}
                        extra={f.help}>
                        {open(key) ? <span className="l-quiet">Not answered</span> : <FieldInput field={f} among={key === 'service_key' ? services.map((s) => s.key) : undefined} disabled={!editable && !(accepted && AFTER.includes(key))} />}
                      </Form.Item>
                    );
                  })}
                </div>
            );
            if (!editable && step === null && s.key !== 'member') {
              // A fold that holds an unanswered field that matters stands open and says so.
              const lacking = s.fields.filter((key) => kept(key) && open(key)).length; const said = s.fields.filter((key) => !empty(key)).length;
              return <Panel key={s.key}><Fold title={s.label} open={lacking > 0} summary={`${said === 1 ? '1 answer' : `${said} answers`}${lacking ? `, ${lacking} not answered` : ''}`}>{body}</Fold></Panel>;
            }
            return (
              <Panel key={s.key} title={s.label}>{body}</Panel>
            );
          })}
          {step !== null && (
            <div className="ri-save">
              {step > 0 && <Button onClick={() => void save().then(() => goStep(step - 1))}>Back</Button>}
              {step < STEPS.length - 1
                ? <Button type="primary" loading={saving} onClick={() => void save().then(() => goStep(step + 1))}>Save and continue</Button>
                : <Button type="primary" loading={saving} onClick={() => void save().then(() => { goStep(null); setOwner((r.owner_id as string) ?? null); setBackup((r.backup_owner_id as string) ?? null); setDialog('assign'); })}>Save and assign</Button>}
              <Button type="text" onClick={() => void save().then(() => goStep(null))}>Leave guided intake</Button>
            </div>
          )}
          {step === null && dirty && (editable || accepted) && (
            <div className="ri-save">
              <Button type="primary" loading={saving} onClick={() => void save()}>Save</Button>
              <Typography.Text type="secondary">Unsaved changes</Typography.Text>
            </div>
          )}
        </Form></AddInPlace>
        {(() => {
          const lists = <>
            {r.direction !== 'out' && d.ecm !== false && (step === null || step === 2) && <Criteria referralId={id} editable={editable} />}
            {r.direction !== 'out' && (step === null || step === 2) && Boolean(r.program_id) && <ProgramCriteria referralId={id} programId={String(r.program_id)} editable={editable} />}
          </>;
          return !editable && r.direction !== 'out' && (d.ecm !== false || Boolean(r.program_id)) ? <Panel><Fold title="Eligibility checklist" summary="Populations of focus and other programs">{lists}</Fold></Panel> : <Panel>{lists}</Panel>;
        })()}
        {editable && told}
        {step === null && can('plan_form.view') && Boolean(r.payer_id) && <Panel><PlanFormsCard subject={{ referralId: id }} kinds={['referral', 'screening']} /></Panel>}
        {step === null && can('document.view') && (
          <Panel title="Referral documents" className="ri-files">
            <RecordFiles object="referral" id={id} label={`Referral ${String(r.number)}`} category="referral" emptyText="No documents" />
          </Panel>
        )}
        {step === null && (<>
        <Panel>
          {editable ? <RecordsCard object="task" title="Tasks" addText="New task" empty="No tasks" filters={[{ field: 'referral_id', op: 'eq', value: id }]} defaults={{ referral_id: id }} columns={['subject', 'status', 'priority', 'due_date', 'assignee_id']} /> : <>
            <RecordsCard object="task" title="Open tasks" addText="New task" empty="No open tasks" filters={[{ field: 'referral_id', op: 'eq', value: id }, { field: 'status', op: 'in', value: ['open'] }]} defaults={{ referral_id: id }} columns={['subject', 'due_date', 'assignee_id']} />
            <Fold title="Finished tasks" summary="Done and canceled"><RecordsCard object="task" title="Finished tasks" addText="" readOnly empty="No finished tasks" filters={[{ field: 'referral_id', op: 'eq', value: id }, { field: 'status', op: 'in', value: ['done', 'cancelled'] }]} columns={['subject', 'status', 'due_date', 'assignee_id']} /></Fold>
          </>}
          <RecordsCard object="outreach_attempt" title="Outreach attempts" addText="" empty="No outreach attempts" readOnly filters={[{ field: 'referral_id', op: 'eq', value: id }]} columns={['attempted_at', 'method', 'outcome', 'staff_id']} />
        </Panel>
        <Panel title="Activity">
          <ActivityTimeline object="referral" id={id} canAdd={can('referral.edit')} />
          <Collapse ghost className="ri-history" items={[{ key: 'h', label: 'Change history', children: <RecordHistory object="referral" id={id} /> }]} />
        </Panel>
        </>)}
        </div>
      </Columns>

      <Modal title="Change status" open={dialog === 'status'} onCancel={() => setDialog(null)} footer={null} destroyOnHidden>
        <Segmented block vertical value={String(r.status)} options={(picklist('referral_status')?.options ?? []).filter((o) => !CLOSED.includes(o.value) && o.value !== 'waitlisted').map((o) => ({ value: o.value, label: o.label }))}
          onChange={(v) => void act('Status changed', () => api(`/api/o/referral/${id}`, { method: 'PATCH', json: { status: v } }))} />
      </Modal>
      <Modal title={dialog === 'unlist' ? 'Remove from waitlist' : 'Put on the waitlist'} open={dialog === 'waitlist' || dialog === 'unlist'} onCancel={() => setDialog(null)} destroyOnHidden
        okText={dialog === 'unlist' ? 'Take off' : 'Put on the waitlist'} okButtonProps={{ disabled: !text.trim() || (dialog === 'waitlist' && !priority) }} confirmLoading={busy}
        onOk={() => void act(dialog === 'unlist' ? 'Removed from the waitlist.' : 'On the waitlist.', () => actions('set_referral_waitlist', { referral_id: id, priority: dialog === 'unlist' ? null : priority, reason: text.trim() }))}>
        <Space orientation="vertical" className="ss-full">
          {dialog === 'waitlist' && <label className="l-grid l-g4"><span>Priority, 1 to 100. Higher numbers go first.</span><InputNumber min={1} max={100} precision={0} value={priority} onChange={setPriority} aria-label="Priority" className="ss-full" /></label>}
          <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 2 }} maxLength={500} placeholder="Why" aria-label="Why" />
        </Space>
      </Modal>
      <Modal title="Request information" open={dialog === 'info'} onCancel={() => setDialog(null)} okText="Request information" confirmLoading={busy} onOk={() => void act('Information requested.', () => api(`/api/intake/referrals/${id}/request-information`, { json: { what: text, dueDate: due ?? null } }))} destroyOnHidden>
        <Space orientation="vertical" className="ss-full">
          <Typography.Text>Information requested from {r.referrer_name ? String(r.referrer_name) : 'the referrer'}</Typography.Text>
          <WriteWithAi place="form" memberId={(r.member_id as string | null) ?? null} field="info_requested" name="Information requested" value={text} onChange={setText} label={<span>What is needed</span>}>
            <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 3 }} maxLength={1000} aria-label="Information requested" />
          </WriteWithAi>
          <label className="l-grid l-g4"><span>Follow-up date</span><DateInput value={due} onChange={(v) => setDue(v ?? undefined)} /></label>
        </Space>
      </Modal>
      <Modal title="Mark duplicate" open={dialog === 'duplicate'} onCancel={() => setDialog(null)} okText="Mark duplicate" okButtonProps={{ disabled: !dupeOf }} confirmLoading={busy} onOk={() => void act('Marked duplicate', () => api(`/api/intake/referrals/${id}/duplicate`, { json: { ofReferralId: dupeOf ?? null, note: text || null } }))} destroyOnHidden>
        <Space orientation="vertical" className="ss-full">
          <label className="l-grid l-g4"><span>Duplicate of</span><LookupInput object="referral" value={dupeOf} onChange={(v) => setDupeOf((v as string) ?? undefined)} placeholder="Select referral" /></label>
          <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} placeholder="Reason" autoSize={{ minRows: 2 }} maxLength={1000} aria-label="Reason" />
        </Space>
      </Modal>
      <Modal title="Do not take on this referral" open={dialog === 'decline'} onCancel={() => setDialog(null)} okText="Decline" okButtonProps={{ danger: true, disabled: !text.trim() }} confirmLoading={busy} onOk={() => void act('Declined', () => api(`/api/intake/referrals/${id}/decline`, { json: { outcome, reason: text } }))} destroyOnHidden>
        <Typography.Paragraph>The reason goes back to the referrer and the plan.</Typography.Paragraph>
        <Segmented block vertical value={outcome} onChange={setOutcome} options={(picklist('decision_outcome')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} autoSize={{ minRows: 3 }} maxLength={1000} aria-label="Decline reason" />
        <Typography.Text type="secondary">What to report to the plan if the member is not eligible: {d.settings.notEligibleReport ?? 'Not confirmed'}</Typography.Text>
      </Modal>
      <Modal title="Link member" open={dialog === 'member'} onCancel={() => setDialog(null)} width={860} footer={null} destroyOnHidden>
        <div className="ri-match l-grid l-g12">
          <Descriptions size="small" column={{ xs: 1, sm: 2, md: 4 }} title="Referral details" items={[
            { key: 'name', label: 'Name', children: [r.person_first_name, r.person_last_name].filter(Boolean).join(' ') || 'Not provided' },
            { key: 'dob', label: 'Date of birth', children: r.person_dob ? formatDate(String(r.person_dob)) : 'Not provided' },
            { key: 'cin', label: 'Medi-Cal ID', children: r.person_cin ? String(r.person_cin) : 'Not provided' },
            { key: 'phone', label: 'Phone', children: r.person_phone ? formatPhone(r.person_phone) : 'Not provided' },
          ]} />
          <Typography.Title level={5}>{d.matches.length ? `Possible matches (${d.matches.length})` : 'No matches'}</Typography.Title>
          {d.matches.length === 0 ? <Typography.Text type="secondary">No members match this Medi-Cal ID, name, date of birth, or phone number.</Typography.Text> : (
            <DataTable<Match> opens={{ to: (m) => `/o/member/${m.id}` }} size="small" rowKey="id" pagination={false} dataSource={d.matches} scroll={{ x: 720 }} columns={[
              { title: 'Member', key: 'name', render: (_, m) => <><Link className="ss-row-link" to={`/o/member/${m.id}`}>{m.name}</Link><br /><Typography.Text type="secondary" className="ri-small">{m.number}{m.status ? ` · ${option('member_status', m.status)?.label ?? m.status}` : ''}{m.city ? ` · ${m.city}` : ''}</Typography.Text></> },
              { title: 'Date of birth', key: 'dob', render: (_, m) => <span className={`l-nowrap${m.same.dob ? ' ri-same' : ''}`}>{m.date_of_birth ? formatDate(m.date_of_birth) : ''}</span> },
              { title: 'Medi-Cal ID', key: 'cin', render: (_, m) => <span className={`l-nowrap${m.same.cin ? ' ri-same' : ''}`}>{m.cin ?? ''}</span> },
              { title: 'Phone', key: 'phone', render: (_, m) => <span className={`l-nowrap${m.same.phone ? ' ri-same' : ''}`}>{m.phone ? formatPhone(m.phone) : ''}</span> },
              { title: 'Match reason', key: 'why', render: (_, m) => <Space size={4} wrap>{m.reasons.map((reason) => <Tag key={reason} color={m.strong ? 'red' : 'gold'} variant="filled">{reason}</Tag>)}</Space> },
              { title: <span className="ss-sr-only">Actions</span>, key: 'act', align: 'right', render: (_, m) => <Space size={4} wrap>
                {m.mayLink !== false && <Button size="small" loading={busy} onClick={() => void act('Member linked', () => api(`/api/intake/referrals/${id}/member`, { json: { memberId: m.id } }))}>Link member</Button>}
                {(d.mayDecideMatch || !m.strong) && <Button size="small" onClick={() => void act('Marked as a different person', () => actions('answer_referral_match', { referral_id: id, member_id: m.id, answer: 'different' }))}>Different person</Button>}
                {!d.mayDecideMatch && !d.matchAsked && <Button size="small" loading={busy} onClick={() => void act('A supervisor will decide', () => actions('answer_referral_match', { referral_id: id, member_id: m.id, answer: 'not_sure' }))}>Ask a supervisor</Button>}
              </Space> },
            ]} />
          )}
          {d.matches.length > 0 && <Typography.Text type="secondary" className="ri-small">Bold values match the referral.</Typography.Text>}
          {d.matchAsked && <Typography.Text type="secondary" className="ri-small">Waiting for {d.matchAsked.name ?? 'a supervisor'} to decide.</Typography.Text>}
          {d.mayDecideMatch && <div className="ri-match-row">
            <Typography.Text strong>Another member</Typography.Text>
            <div className="ri-match-pick"><LookupInput purpose="intake" object="member" value={memberId} onChange={(v) => setMemberId((v as string) ?? undefined)} placeholder="Search by name, Medi-Cal ID, or phone" /></div>
            <Button disabled={!memberId} loading={busy} onClick={() => void act('Member linked', () => api(`/api/intake/referrals/${id}/member`, { json: { memberId } }))}>Link member</Button>
          </div>}
          <div className="ri-match-new">
            <Typography.Text strong>New member</Typography.Text>
            {d.matches.some((m) => m.same.cin) ? <Alert type="error" showIcon title="Medi-Cal ID already in use" description="Link the referral to that member, or correct the ID on the referral." /> : !d.mayDecideMatch && d.matches.some((m) => m.strong) ? <Typography.Text type="secondary">A supervisor decides whether this is a new person, because a match is close.</Typography.Text> : (
              <>
                {d.matches.length > 0 && <Checkbox checked={notSame} onChange={(e) => setNotSame(e.target.checked)}>{d.matches.length === 1 ? 'The match above is' : `None of the ${d.matches.length} matches above is`} not the member on this referral.</Checkbox>}
                {d.matches.some((m) => m.strong) && <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} maxLength={400} autoSize={{ minRows: 2 }} placeholder="Reason" aria-label="Reason" />}
                <Button icon={<UserAddOutlined />} loading={busy} disabled={(d.matches.length > 0 && !notSame) || (d.matches.some((m) => m.strong) && !text.trim())}
                  onClick={() => void act('Member created', () => api(`/api/intake/referrals/${id}/member`, { json: { create: true, notSamePerson: d.matches.length > 0 ? notSame : undefined, reason: text.trim() || null } }))}>Create member</Button>
              </>
            )}
          </div>
        </div>
      </Modal>
      <AcceptReferral open={dialog === 'accept'} ecm={d.ecm !== false} referral={r} member={d.member} minor={d.minor} dual={d.dual} eligibility={d.eligibility} careTeam={d.careTeam} conflicts={d.conflicts.length} onClose={() => setDialog(null)} onChecked={() => void refresh()}
        onAccepted={(ep, who) => { setDialog(null); void refresh(); const m = who ?? (r.member_id ? String(r.member_id) : null); /* The member's page says what comes next for the new case; the case's own page did not. */ if (m) navigate(`/o/member/${m}`); else if (ep) navigate(`/o/episode/${ep}`); }} />
      <Modal title="Assign referral" open={dialog === 'assign'} onCancel={() => setDialog(null)} okText="Assign" confirmLoading={busy} onOk={() => void act('Assigned', () => api(`/api/intake/referrals/${id}/assign`, { json: { ownerId: owner, backupOwnerId: backup } }))} destroyOnHidden>
        <Space orientation="vertical" className="ss-full">
          <label className="l-grid l-g4"><span>Owner</span><UserInput members value={owner ?? undefined} onChange={(v) => setOwner((v as string) ?? null)} /></label>
          <label className="l-grid l-g4"><span>Backup owner</span><UserInput members value={backup ?? undefined} onChange={(v) => setBackup((v as string) ?? null)} /></label>
        </Space>
      </Modal>
    </Page>
  );
}

