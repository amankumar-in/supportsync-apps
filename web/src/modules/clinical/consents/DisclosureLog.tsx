// The disclosure log: writing an entry, and one member's entries. Entries are never changed; a correction is a new entry (modules/compliance/DisclosureEntry.tsx).
// Precedent: Epic Release of Information (accounting of disclosures) and MRO.
import { App, Button, Checkbox, Drawer, Form, Input, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '../../../lib/api';
import { agencyToday, formatDate, formatDateTime, zoned } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, LookupInput, PicklistInput } from '../../../platform/FieldInput';
import { RecordForm } from '../../../platform/RecordForm';
import { Rows } from '../../../ui/Cards';
import { MoreActions, Nothing, Panel, Status } from '../../../ui/Page';
import { cPost, errorText, useMemberEpisodes, useRefreshClinical } from '../api';
import { LoadError, usePickLabel } from '../shared';
import { checkSharing, useDisclosures, type DisclosureRow, type ShareCheck } from './data';
import { Part2Notice } from './Part2Notice';
import { useWrongDisclosure } from '../../compliance/useWrongDisclosure';
import { ShareDecisions } from './ShareCheck';

export interface DisclosurePreset { recipientName?: string; recipientOrganizationId?: string | null; categories?: string[]; purpose?: string; outOfState?: boolean }
interface Values { member?: string; recipient?: string; organization?: string | null; state?: string | null; purpose?: string; purposeDetail?: string; categories?: string[]; description?: string; route?: string | null; document?: string; byLaw?: boolean; law?: string; part2?: boolean; at?: string; happened?: boolean }

/** `memberId` is left out on the agency's log: the member is chosen here. */
export function NewDisclosureDrawer({ open, onClose, memberId: fixed, preset }: { open: boolean; onClose: () => void; memberId?: string; preset?: DisclosurePreset | null }) {
  const { picklist, can } = useMeta(); const { message, modal } = App.useApp(); const refresh = useRefreshClinical();
  const [form] = Form.useForm<Values>(); const [check, setCheck] = useState<ShareCheck | null>(null); const [problem, setProblem] = useState<string | null>(null); const [saving, setSaving] = useState(false); const [dirty, setDirty] = useState(false); const wrong = useWrongDisclosure();
  const v = (Form.useWatch([], form) ?? {}) as Values; const memberId = fixed ?? v.member ?? undefined; const episodes = useMemberEpisodes(memberId);

  useEffect(() => {
    if (!open) return; setCheck(null); setProblem(null); setDirty(false); form.resetFields();
    form.setFieldsValue({ recipient: preset?.recipientName, organization: preset?.recipientOrganizationId, categories: preset?.categories, purpose: preset?.purpose ?? 'care_coordination', state: preset?.outOfState ? undefined : 'CA', at: new Date().toISOString() });
  }, [open, preset, form]);

  // The answer is shown while the form is filled in, before anything is saved.
  const outOfState = Boolean(v.state && v.state !== 'CA'); const key = JSON.stringify([memberId, v.categories, v.recipient?.trim(), v.organization, v.purpose, outOfState]);
  useEffect(() => {
    if (!open || !memberId || !v.categories?.length) { setCheck(null); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      checkSharing({ memberId, categories: v.categories!, recipientName: v.recipient?.trim() || null, recipientOrganizationId: v.organization, purpose: v.purpose ?? undefined, outOfState })
        .then((result) => { if (live) setCheck(result); }).catch(() => { if (live) setCheck(null); });
    }, 350);
    return () => { live = false; window.clearTimeout(timer); };
    // key stands for the question asked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);

  const part2 = !v.byLaw && Boolean(check?.decisions.some((d) => d.category === 'sud_part2' && d.allowed && d.consent_id)); const refused = Boolean(check && !check.allowed && !v.byLaw); const blocked = refused && !v.happened;
  const save = async (x: Values) => {
    setSaving(true); setProblem(null);
    try {
      const made = await cPost<{ disclosure: { number: string } }>('/disclosures', { memberId, episodeId: (episodes.data?.[0]?.id as string | undefined) ?? null, recipientName: x.recipient!.trim(), recipientOrganizationId: x.organization ?? null, recipientState: x.state, outOfState, purpose: x.purpose, purposeDetail: x.purposeDetail?.trim() || null, categories: x.categories, description: x.description!.trim(), route: x.route ?? null, documentRef: x.document?.trim() || null, requiredByLaw: x.byLaw ? x.law!.trim() : null, part2Notice: part2 && x.part2 === true, at: x.at, happened: refused });
      refresh(); onClose();
      if (!refused) { void message.success('Disclosure logged'); return; }
      const why = check!.decisions.filter((d) => !d.allowed).map((d) => d.reason).filter((r, i, all) => all.indexOf(r) === i).join(' ');
      wrong.ask({ number: made.disclosure.number, memberId, on: x.at ? zoned(x.at).format('YYYY-MM-DD') : undefined, why, mistake: x.purpose === 'mistake' });
    } catch (e) { setProblem(e instanceof ApiError && e.status === 403 ? `${errorText(e)} Nothing was logged.` : errorText(e)); } finally { setSaving(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }]; const pick = (label: string) => [{ required: true, message: `${label} is required.` }];

  if (wrong.panel) return wrong.panel();
  return (
    <Drawer title="Log disclosure" open={open} onClose={close} size={640} className="ss-form-drawer" destroyOnHidden
      footer={<div className="ss-drawer-footer"><Button onClick={close}>Cancel</Button><Button type="primary" loading={saving} disabled={blocked} onClick={() => form.submit()}>Log disclosure</Button></div>}>
      <Form form={form} layout="vertical" requiredMark="optional" onValuesChange={() => { setDirty(true); setProblem(null); }} onFinish={(x) => void save(x)}>
        {!fixed && <Form.Item name="member" label="Member" rules={pick('Member')}><LookupInput object="member" placeholder="Search members" /></Form.Item>}
        <div className="cp-pair">
          <Form.Item name="recipient" label="Recipient" rules={need('Recipient')}><Input maxLength={250} /></Form.Item>
          <Form.Item name="organization" label="Organization"><LookupInput object="organization" placeholder="Search organizations" onPick={(name) => { if (name && !form.getFieldValue('recipient')) form.setFieldValue('recipient', name); }} /></Form.Item>
          <Form.Item name="state" label="Recipient state" rules={pick('Recipient state')}><PicklistInput picklist="us_state" /></Form.Item>
          <Form.Item name="at" label="Date and time" rules={pick('Date and time')}><DateInput what="Date and time" max="today" showTime /></Form.Item>
          <Form.Item name="route" label="Submission method"><PicklistInput picklist="share_route" /></Form.Item>
          <Form.Item name="purpose" label="Purpose" rules={pick('Purpose')}><PicklistInput picklist="disclosure_purpose" /></Form.Item>
          <Form.Item name="purposeDetail" label="Purpose details"><Input maxLength={500} /></Form.Item>
        </div>
        <Form.Item name="categories" label="Information categories" rules={pick('Information categories')}><Checkbox.Group className="cp-kinds" options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        {check && <div className="ss-gap-bottom"><ShareDecisions check={check} /></div>}
        {refused && <Form.Item name="happened" valuePropName="checked"><Checkbox onChange={(e) => { if (e.target.checked && !form.isFieldTouched('purpose')) form.setFieldValue('purpose', 'mistake'); }}>The information was already sent</Checkbox></Form.Item>}
        {part2 && memberId && <Form.Item name="part2" valuePropName="value" rules={[{ validator: (_, x) => (x ? Promise.resolve() : Promise.reject(new Error('Confirm that the notice page was sent with the records.'))) }]}><Part2Notice memberId={memberId} recipientName={v.recipient} organizationId={v.organization} purpose={v.purpose} /></Form.Item>}
        <Form.Item name="description" label="Description" extra="Documents or facts sent, without clinical detail" rules={need('Description')}><Input.TextArea rows={3} maxLength={10000} /></Form.Item>
        <Form.Item name="document" label="Document"><Input maxLength={250} /></Form.Item>
        {can('phi.sensitive') && <Form.Item name="byLaw" valuePropName="checked"><Checkbox>Required by law (court order or mandated report)</Checkbox></Form.Item>}
        {v.byLaw && <Form.Item name="law" label="Law or order" rules={need('Law or order')}><Input maxLength={500} /></Form.Item>}
      </Form>
      {problem && <p className="cp-problem" role="alert">{problem}</p>}
    </Drawer>
  );
}

/** Where an entry stands beside its date: corrected, in error, or kept from the member for now. */
function EntryTag({ row }: { row: DisclosureRow }) {
  if (row.voided) return <span className="cp-replaced"><Status tone="none">Entered in error</Status></span>;
  if (row.corrected_by) return <span className="cp-replaced"><Status tone="none">Replaced</Status></span>;
  if (row.suspended_until && row.suspended_until >= agencyToday()) return <Status tone="warn">Not shown to the member until {formatDate(row.suspended_until)}</Status>;
  return null;
}
/** Entries as rows: on the member, and under the consent that allowed them. The day, to whom, why and what. */
export function DisclosureRows({ rows }: { rows: DisclosureRow[] }) {
  const label = usePickLabel();
  return <Rows label="Disclosures" items={rows.map((r) => ({
    key: r.id, day: zoned(r.disclosed_at).format('YYYY-MM-DD'), past: true, to: `/o/disclosure/${r.id}`, title: r.recipient_name,
    note: `${label('disclosure_purpose', r.purpose)}: ${(r.categories ?? []).map((c) => label('disclosure_category', c)).join(', ')}. ${label('disclosure_basis', r.legal_basis)}. ${formatDateTime(r.disclosed_at)}, ${r.disclosed_by_name ?? 'SupportSync'}`,
    end: (r.voided || r.corrected_by || (r.suspended_until && r.suspended_until >= agencyToday()) || r.delivery) ? <><EntryTag row={r} />{r.delivery && <Status tone={r.delivery === 'received' ? 'good' : r.delivery === 'failed' ? 'bad' : 'warn'}>{label('disclosure_delivery', r.delivery)}{r.delivery_on ? ` ${formatDate(r.delivery_on)}` : ''}</Status>}</> : undefined,
  }))} />;
}

const FEW = 5;
/** Everything that left the agency about this member, newest first; the days narrow it once there is more than a glance. */
export function DisclosureLog({ memberId, memberName, onNew }: { memberId: string; memberName: string; onNew: () => void }) {
  const { can } = useMeta(); const navigate = useNavigate(); const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null); const [asking, setAsking] = useState(false); const [all, setAll] = useState(false);
  const query = useDisclosures(memberId, from, to); const rows = query.data?.disclosures ?? []; const dated = Boolean(from || to); const shown = all ? rows : rows.slice(0, FEW);
  if (!can('disclosure.view')) return null;
  const add = can('disclosure.create'); const account = can('records_request.create');
  return (
    <Panel title="What was shared, and with whom" count={rows.length || undefined} extra={<span className="mpp-acts">{add && rows.length > 0 && <Button type="link" onClick={onNew}>Log a disclosure</Button>}{account && <MoreActions label="More about disclosures" items={[{ key: 'account', label: 'Request an accounting of disclosures', onClick: () => setAsking(true) }]} />}</span>}>
      {(all || dated) && <div className="mpp-dates"><DateInput id="cp-log-from" placeholder="From" value={from ?? undefined} onChange={setFrom} /><DateInput id="cp-log-to" placeholder="To" value={to ?? undefined} onChange={setTo} />{dated && <Button type="link" onClick={() => { setFrom(null); setTo(null); }}>All dates</Button>}</div>}
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : query.isLoading ? <Skeleton active paragraph={{ rows: 2 }} /> : !rows.length ? <Nothing title={dated ? 'Nothing was shared in these days.' : 'Nothing was shared outside the agency yet.'} action={add && !dated ? <Button onClick={onNew}>Log a disclosure</Button> : undefined} /> : <DisclosureRows rows={shown} />}
      {rows.length > FEW && <Button type="link" className="mpp-all" onClick={() => setAll(!all)}>{all ? 'Show the latest only' : `Show all ${rows.length}`}</Button>}
      <RecordForm object="records_request" open={asking} defaults={{ member_id: memberId, kind: 'accounting', requester: 'member', received_on: agencyToday() }} defaultLabels={{ member_id: memberName }} title="Request accounting of disclosures" onClose={() => setAsking(false)} onSaved={(saved) => navigate(`/compliance/records/${saved.id}`)} />
    </Panel>
  );
}
