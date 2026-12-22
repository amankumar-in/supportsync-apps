// One referral out: what was sent, the dated status history, follow-ups, and the actions that close the loop.
import { CheckCircleOutlined, ClockCircleOutlined, PhoneOutlined, RedoOutlined, SwapOutlined } from '@ant-design/icons';
import { Alert, App, Button, Drawer, Form, Input, Modal, Select, Skeleton, Tag, Timeline, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput, PicklistInput } from '../../../platform/FieldInput';
import { cPost, errorText, useClinical, useClinicalSettings, useRefreshClinical, useToday } from '../api';
import { Facts, LoadError, memberPath, PickTag, usePickLabel } from '../shared';
import { LOOP_STATUSES, useReferral, type LoopEntry, type LoopStatus, type ReferralGuide } from './data';

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const isOpen = (r: RecordRow) => r.loop_status !== 'loop_closed' && !r.outcome;

export function StatusDialog({ referral, preset, presetReason, onClose }: { referral: RecordRow | null; preset?: LoopStatus | null; presetReason?: string | null; onClose: () => void }) {
  const { picklist } = useMeta();
  const { message, modal } = App.useApp();
  const today = useToday();
  const refresh = useRefreshClinical();
  const [status, setStatus] = useState<LoopStatus | null>(null);
  const [on, setOn] = useState<string | null>(today);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (referral) { setStatus(preset ?? null); setOn(today); setReason(presetReason ?? null); setNote(''); setError(null); } }, [referral, preset, presetReason, today]);
  if (!referral) return null;
  const history = (referral.status_history ?? []) as LoopEntry[];
  const last = history.at(-1);
  const waiting = referral.plan_tracked === true && !referral.authorization_decision_on;
  const closing = status === 'loop_closed';
  const save = async () => {
    if (!status) { setError('Status is required.'); return; }
    if (!on) { setError('Status date is required.'); return; }
    if (closing && !reason) { setError('Closure reason is required.'); return; }
    setSaving(true); setError(null);
    try {
      const result = await cPost<{ warnings: string[]; closureReasonLabel: string | null }>(`/referrals-out/${referral.id}/status`, { status, on, closureReason: closing || status === 'declined' ? reason : null, note: note.trim() || null });
      refresh(); onClose();
      if (result.warnings.length) modal.warning({ title: 'Status saved with warnings', content: result.warnings.join(' ') });
      else message.success(closing ? `Loop closed: ${result.closureReasonLabel ?? ''}` : 'Status saved');
    } catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title={`Update status: ${referral.number ?? 'Referral'}`} open onCancel={onClose} okText={closing ? 'Close loop' : 'Save status'} okButtonProps={{ loading: saving, disabled: waiting }} onOk={() => void save()} destroyOnHidden>
      {waiting && <Alert className="ss-gap-bottom" type="warning" showIcon title="Pending plan authorization decision" description="Enter the plan decision date on the referral before recording a status." />}
      <Form layout="vertical">
        <Form.Item label="Status" required htmlFor="clc-status">
          <Select id="clc-status" className="ss-full" placeholder="Select" value={status ?? undefined} onChange={(v) => { setStatus(v); setError(null); }} options={(picklist('referral_loop_status')?.options ?? []).filter((o) => (LOOP_STATUSES as readonly string[]).includes(o.value)).map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        <Form.Item label="Status date" required htmlFor="clc-status-on" extra={last ? `On or after ${formatDate(last.on)}, not in the future` : 'Not in the future'}>
          <span className="clc-date"><DateInput id="clc-status-on" value={on ?? undefined} onChange={setOn} /></span>
        </Form.Item>
        {(closing || status === 'declined') && (
          <Form.Item label={closing ? 'Closure reason' : 'Reason'} required={closing} htmlFor="clc-status-reason" extra={referral.plan_denied === true ? undefined : 'Authorization Denied requires a recorded plan denial.'}>
            <Select id="clc-status-reason" className="ss-full" allowClear placeholder="Select" value={reason ?? undefined} onChange={(v) => setReason(v ?? null)} options={(picklist('referral_loop_closure')?.options ?? []).map((o) => ({ value: o.value, label: o.label, disabled: o.value === '7' && referral.plan_denied !== true }))} />
          </Form.Item>
        )}
        <Form.Item label="Comments" htmlFor="clc-status-note"><Input.TextArea id="clc-status-note" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></Form.Item>
      </Form>
      {closing && <Alert className="ss-gap-bottom" type="info" showIcon title="Closing the loop is final." />}
      {error && <Alert type="error" showIcon title={error} />}
    </Modal>
  );
}

function OutcomeDialog({ referral, onClose }: { referral: RecordRow | null; onClose: () => void }) {
  const { message } = App.useApp();
  const today = useToday();
  const refresh = useRefreshClinical();
  const [outcome, setOutcome] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(today);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (referral) { setOutcome(null); setDate(today); setNotes(''); setError(null); } }, [referral, today]);
  if (!referral) return null;
  const save = async () => {
    if (!outcome) { setError('Outcome is required.'); return; }
    setSaving(true); setError(null);
    try { await cPost(`/referrals-out/${referral.id}/outcome`, { outcome, date: date ?? undefined, notes: notes.trim() || null }); message.success('Outcome recorded'); refresh(); onClose(); }
    catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title="Record outcome" open onCancel={onClose} okText="Save outcome" okButtonProps={{ loading: saving }} onOk={() => void save()} destroyOnHidden>
      <Form layout="vertical">
        <Form.Item label="Outcome" required htmlFor="clc-outcome"><PicklistInput id="clc-outcome" picklist="referral_out_outcome" value={outcome ?? undefined} onChange={(v) => setOutcome(v as string | null)} /></Form.Item>
        <Form.Item label="Outcome date" htmlFor="clc-outcome-date"><span className="clc-date"><DateInput id="clc-outcome-date" value={date ?? undefined} onChange={setDate} /></span></Form.Item>
        <Form.Item label="Comments" htmlFor="clc-outcome-notes"><Input.TextArea id="clc-outcome-notes" rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Form.Item>
      </Form>
      {error && <Alert type="error" showIcon title={error} />}
    </Modal>
  );
}

function FollowUpDialog({ referral, onClose }: { referral: RecordRow | null; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const settings = useClinicalSettings();
  const [note, setNote] = useState('');
  const [nextDate, setNextDate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (referral) { setNote(''); setNextDate(null); setError(null); } }, [referral]);
  if (!referral) return null;
  const days = settings.data?.settings.referralFollowUpDays;
  const save = async () => {
    if (!note.trim()) { setError('Comments are required.'); return; }
    setSaving(true); setError(null);
    try { await cPost(`/referrals-out/${referral.id}/follow-up`, { note: note.trim(), nextDate }); message.success('Follow-up logged'); refresh(); onClose(); }
    catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  };
  return (
    <Modal title="Log follow-up" open onCancel={onClose} okText="Save follow-up" okButtonProps={{ loading: saving }} onOk={() => void save()} destroyOnHidden>
      <Form layout="vertical">
        <Form.Item label="Comments" required htmlFor="clc-fu-note"><Input.TextArea id="clc-fu-note" autoFocus rows={3} maxLength={4000} value={note} onChange={(e) => { setNote(e.target.value); setError(null); }} /></Form.Item>
        <Form.Item label="Next follow-up" htmlFor="clc-fu-next" extra={days ? `Default: ${days} ${days === 1 ? 'day' : 'days'} from today` : undefined}><span className="clc-date"><DateInput id="clc-fu-next" value={nextDate ?? undefined} onChange={setNextDate} /></span></Form.Item>
      </Form>
      {error && <Alert type="error" showIcon title={error} />}
    </Modal>
  );
}

export function ReferralDrawer({ id, onClose, onOpenOther, statusPreset, onPresetUsed }: { id: string | null; onClose: () => void; onOpenOther?: (id: string) => void; statusPreset?: LoopStatus | null; onPresetUsed?: () => void }) {
  const { can, personName } = useMeta();
  const { message, modal } = App.useApp();
  const label = usePickLabel();
  const today = useToday();
  const refresh = useRefreshClinical();
  const query = useReferral(id);
  const [dialog, setDialog] = useState<'status' | 'outcome' | 'follow' | null>(null);
  // From a suggestion: the status dialog opens with it chosen. Nothing is recorded until the person saves it.
  const [suggested, setSuggested] = useState<{ status: LoopStatus; reason: string | null } | null>(null);
  const guide = useClinical<ReferralGuide>(['referral-guide', id], id ? `/referrals-out/${id}/guide` : null);
  const referral = query.data && query.data.id === id ? query.data : null;
  const canEdit = can('referral_out.edit');
  // A card dropped on a board column opens the status dialog with that status chosen.
  useEffect(() => { if (statusPreset && referral) setDialog('status'); }, [statusPreset, referral]);
  const closeDialog = () => { setDialog(null); setSuggested(null); onPresetUsed?.(); void guide.refetch(); };

  const reRefer = () => modal.confirm({
    title: 'Create new referral?', content: 'A new referral to the same service and organization is created today, linked to this one.', okText: 'Create referral',
    onOk: async () => {
      try {
        const result = await cPost<{ referral: RecordRow }>(`/referrals-out/${id}/re-refer`);
        message.success(`Referral ${result.referral.number ?? ''} created`); refresh(); onOpenOther?.(result.referral.id);
      } catch (e) { message.error(errorText(e)); }
    },
  });

  const history = ((referral?.status_history ?? []) as LoopEntry[]);
  const open = referral ? isOpen(referral) : false;
  const followUp = day(referral?.follow_up_date);
  const late = open && followUp !== null && followUp < today;
  return (
    <Drawer title={referral ? `${referral.number ?? 'Referral'}: ${label('referral_out_service', referral.service)}` : 'Referral'} open={Boolean(id)} onClose={onClose} size="large" rootClassName="clc-drawer">
      {query.isLoading || (id && !referral && !query.error) ? <Skeleton active paragraph={{ rows: 8 }} /> : query.error || !referral ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : (
        <div className="cl-stack">
          <div className="cl-row-between">
            <span className="cl-row">
              <PickTag list="referral_loop_status" value={referral.loop_status} />
              {Boolean(referral.outcome) && <PickTag list="referral_out_outcome" value={referral.outcome} />}
              {referral.plan_tracked === true && <Tag variant="outlined">Plan authorization required</Tag>}
              {late && <Tag color="red" variant="outlined" icon={<ClockCircleOutlined />}>Follow-up overdue</Tag>}
            </span>
            <Link to={memberPath(String(referral.member_id))}>{referral._labels?.member_id ?? 'Open member'}</Link>
          </div>
          {canEdit && (
            <div className="clc-actions">
              {open && <Button type="primary" icon={<SwapOutlined />} onClick={() => setDialog('status')}>Update status</Button>}
              {open && <Button icon={<PhoneOutlined />} onClick={() => setDialog('follow')}>Log follow-up</Button>}
              {open && referral.plan_tracked !== true && <Button icon={<CheckCircleOutlined />} onClick={() => setDialog('outcome')}>Record outcome</Button>}
              {!open && can('referral_out.create') && <Button icon={<RedoOutlined />} onClick={reRefer}>Create new referral</Button>}
              <Link to={`/o/referral_out/${referral.id}`}><Button type="link">Edit referral</Button></Link>
            </div>
          )}
          {referral.plan_tracked === true && !referral.authorization_decision_on && <Alert type="warning" showIcon title="Pending plan authorization decision" description="Enter the decision date under Edit referral." />}
          {referral.loop_status === 'loop_closed' && <Alert type="success" showIcon title={`Loop closed ${formatDate(referral.closed_on)}`} description={label('referral_loop_closure', referral.closure_reason)} />}
          {open && guide.data?.suggestion && canEdit && (
            <Alert type="info" showIcon title={`Suggested status: ${label('referral_loop_status', guide.data.suggestion.status)}${guide.data.suggestion.closureReason ? ` · ${label('referral_loop_closure', guide.data.suggestion.closureReason)}` : ''}`}
              description={guide.data.suggestion.why}
              action={<Button size="small" onClick={() => { setSuggested({ status: guide.data!.suggestion!.status as LoopStatus, reason: guide.data!.suggestion!.closureReason ?? null }); setDialog('status'); }}>Record status</Button>} />
          )}
          {(guide.data?.planDuties.length ?? 0) > 0 && (
            <section aria-label="Plan duties">
              <Typography.Title level={5} className="clc-section-title">Plan duties</Typography.Title>
              <ul className="clc-duties">
                {guide.data!.planDuties.map((d) => (
                  <li key={d.key}>
                    <Tag color={d.state === 'done' ? 'green' : d.state === 'late' ? 'red' : d.state === 'waiting' ? 'gold' : 'default'} variant="filled">{d.state === 'done' ? 'Done' : d.state === 'late' ? 'Overdue' : d.state === 'waiting' ? 'Pending' : 'Upcoming'}</Tag>
                    <span><strong>{d.label}</strong>{d.due && (d.state === 'waiting' || d.state === 'late') ? ` · due ${formatDate(d.due)}` : ''}<br /><Typography.Text type="secondary">{d.note}</Typography.Text></span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {open && (guide.data?.unknown.length ?? 0) > 0 && (
            <section aria-label="Unknown">
              <Typography.Title level={5} className="clc-section-title">Unknown</Typography.Title>
              <ul className="clc-unknown">{guide.data!.unknown.map((u) => <li key={u}>{u}</li>)}</ul>
            </section>
          )}
          <Facts columns={2} items={[
            { label: 'Service', value: [label('referral_out_service', referral.service), referral.service_detail].filter(Boolean).join(': ') },
            { label: 'Organization', value: referral.organization_id ? <Link to={`/o/organization/${String(referral.organization_id)}`}>{String(referral.organization_name ?? referral._labels?.organization_id ?? 'Organization')}</Link> : (referral.organization_name as string) },
            ...(referral.episode_id ? [{ label: 'Episode', value: <Link to={`/o/episode/${String(referral.episode_id)}`}>{referral._labels?.episode_id ?? 'Open episode'}</Link> }] : []),
            { label: 'Contact', value: [referral.contact_name, referral.contact_phone ? formatPhone(referral.contact_phone) : null].filter(Boolean).join(' · ') },
            { label: 'Priority', value: <PickTag list="priority" value={referral.priority} /> },
            { label: 'Date sent', value: `${formatDate(referral.sent_on)}${referral.sent_by ? ` · ${personName(referral.sent_by)}` : ''}${referral.route ? ` · ${label('share_route', referral.route)}` : ''}` },
            { label: 'Sharing basis', value: label('sharing_basis', referral.consent_basis) },
            { label: 'Next follow-up', value: followUp ? <span className={late ? 'clc-late' : undefined}>{formatDate(followUp)}{late ? ' (overdue)' : ''}</span> : '—' },
            { label: 'Follow-up owner', value: referral.follow_up_owner_id ? personName(referral.follow_up_owner_id) : null },
            { label: 'Follow-ups', value: String(referral.follow_up_count ?? 0) },
            referral.first_service_on ? { label: 'First service date', value: formatDate(referral.first_service_on) } : null,
            referral.outcome ? { label: 'Outcome', value: `${label('referral_out_outcome', referral.outcome)} · ${formatDate(referral.outcome_date)}` } : null,
            referral.authorization_decision_on ? { label: 'Plan decision', value: `${formatDate(referral.authorization_decision_on)}${referral.plan_denied === true ? ' (denied)' : ''}` } : null,
            referral.prior_referral_id ? { label: 'Prior referral', value: <Button type="link" className="clc-ref-card-title" onClick={() => onOpenOther?.(String(referral.prior_referral_id))}>{referral._labels?.prior_referral_id ?? 'Open'}</Button> } : null,
            referral.disclosure_id ? { label: 'Disclosure log entry', value: referral._labels?.disclosure_id ?? 'Logged' } : null,
          ]} />
          {Boolean(referral.reason) && <div><Typography.Text type="secondary">Reason for referral</Typography.Text><div className="cl-pre">{String(referral.reason)}</div></div>}
          {Boolean(referral.what_was_sent) && <div><Typography.Text type="secondary">Documents sent</Typography.Text><div className="cl-pre">{String(referral.what_was_sent)}</div></div>}
          <div>
            <Typography.Title level={5} className="clc-section-title">Status history</Typography.Title>
            {history.length === 0 ? <Typography.Text type="secondary">No status history</Typography.Text> : (
              <Timeline items={[...history].reverse().map((entry) => ({
                content: (
                  <div>
                    <strong>{label('referral_loop_status', entry.status)}</strong> · {formatDate(entry.on)}{entry.closure_reason ? ` · ${label('referral_loop_closure', entry.closure_reason)}` : ''}
                    <div className="cl-muted cl-small">{entry.by_name}</div>
                    {entry.note && <div className="clc-history-note">{entry.note}</div>}
                  </div>
                ),
              }))} />
            )}
          </div>
          {Boolean(referral.outcome_notes) && <div><Typography.Title level={5} className="clc-section-title">Outcome notes</Typography.Title><div className="cl-pre">{String(referral.outcome_notes)}</div></div>}
        </div>
      )}
      <StatusDialog referral={dialog === 'status' ? referral : null} preset={suggested?.status ?? statusPreset} presetReason={suggested?.reason} onClose={closeDialog} />
      <OutcomeDialog referral={dialog === 'outcome' ? referral : null} onClose={closeDialog} />
      <FollowUpDialog referral={dialog === 'follow' ? referral : null} onClose={closeDialog} />
    </Drawer>
  );
}
