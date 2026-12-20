// The disclosure log for one member: who received information, when, why and on what basis. Entries are never changed.
import { PlusOutlined, PrinterOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Drawer, Form, Input, Radio, Table, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { api, ApiError } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, LookupInput, PicklistInput } from '../../../platform/FieldInput';
import { cPost, errorText, useMemberEpisodes, useRefreshClinical } from '../api';
import { Blank, Facts, LoadError, useAsk, usePickLabel } from '../shared';
import { BASIS_LABEL, checkSharing, useDisclosures, type DisclosureRow, type ShareCheck } from './data';
import { ShareDecisions } from './ShareCheck';

/** Prints only the log: the rest of the chart is hidden while the print dialog is open. */
function printLog() {
  document.body.classList.add('clc-printing');
  window.addEventListener('afterprint', () => document.body.classList.remove('clc-printing'), { once: true });
  window.print();
}

export interface DisclosurePreset { recipientName?: string; recipientOrganizationId?: string | null; categories?: string[]; purpose?: string; outOfState?: boolean }

export function NewDisclosureDrawer({ open, onClose, memberId, preset }: { open: boolean; onClose: () => void; memberId: string; preset?: DisclosurePreset | null }) {
  const { picklist, can } = useMeta();
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const episodes = useMemberEpisodes(memberId);
  const [recipientName, setRecipientName] = useState('');
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [purpose, setPurpose] = useState<string | null>('care_coordination');
  const [purposeDetail, setPurposeDetail] = useState('');
  const [description, setDescription] = useState('');
  const [route, setRoute] = useState<string | null>(null);
  const [documentRef, setDocumentRef] = useState('');
  const [outOfState, setOutOfState] = useState(false);
  const [byLaw, setByLaw] = useState(false);
  const [lawDetail, setLawDetail] = useState('');
  const [check, setCheck] = useState<ShareCheck | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRecipientName(preset?.recipientName ?? ''); setOrganizationId(preset?.recipientOrganizationId ?? null); setCategories(preset?.categories ?? []); setPurpose(preset?.purpose ?? 'care_coordination');
    setPurposeDetail(''); setDescription(''); setRoute(null); setDocumentRef(''); setOutOfState(preset?.outOfState ?? false); setByLaw(false); setLawDetail(''); setCheck(null); setProblems([]);
  }, [open, preset]);

  // The answer is shown while the form is filled in, before anything is sent.
  const key = `${categories.join(',')}|${recipientName.trim()}|${organizationId}|${purpose}|${outOfState}`;
  useEffect(() => {
    if (!open || !categories.length) { setCheck(null); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      checkSharing({ memberId, categories, recipientName: recipientName.trim() || null, recipientOrganizationId: organizationId, purpose: purpose ?? undefined, outOfState })
        .then((result) => { if (live) setCheck(result); }).catch(() => { if (live) setCheck(null); });
    }, 350);
    return () => { live = false; window.clearTimeout(timer); };
    // key stands for the question asked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, memberId, key]);

  const save = async () => {
    const found: string[] = [];
    if (recipientName.trim().length < 2) found.push('Name who received the information.');
    if (!categories.length) found.push('Choose the kinds of information shared.');
    if (!purpose) found.push('Choose the purpose.');
    if (description.trim().length < 3) found.push('Describe what was shared.');
    if (byLaw && !lawDetail.trim()) found.push('Name the law or order that required it.');
    if (found.length) { setProblems(found); return; }
    setSaving(true);
    try {
      await cPost('/disclosures', {
        memberId, episodeId: (episodes.data?.[0]?.id as string | undefined) ?? null, recipientName: recipientName.trim(), recipientOrganizationId: organizationId, outOfState, purpose,
        purposeDetail: purposeDetail.trim() || null, categories, description: description.trim(), route, documentRef: documentRef.trim() || null, requiredByLaw: byLaw ? lawDetail.trim() : null,
      });
      message.success('Disclosure logged');
      refresh(); onClose();
    } catch (e) {
      const reasons = e instanceof ApiError && e.fields.length ? e.fields.map((f) => f.message) : [];
      setProblems([errorText(e), ...(e instanceof ApiError && e.status === 403 && reasons.length ? ['Nothing was logged. A task was created to offer the member a consent form where that would help.'] : [])]);
    } finally { setSaving(false); }
  };
  const blocked = check && !check.allowed && !byLaw;

  return (
    <Drawer title="Log a disclosure" open={open} onClose={onClose} size="large" rootClassName="clc-drawer" destroyOnHidden
      footer={<div className="clc-drawer-foot"><Button onClick={onClose}>Cancel</Button><span className="cl-grow" /><Button type="primary" loading={saving} disabled={Boolean(blocked)} onClick={() => void save()}>Save to the log</Button></div>}>
      <Typography.Paragraph type="secondary">Record each time this member’s information is sent outside the agency. The sharing check runs first; if something may not be shared, nothing is logged.</Typography.Paragraph>
      <Form layout="vertical">
        <div className="clc-form-grid">
          <Form.Item label="Who received it" required htmlFor="clc-dis-recipient"><Input id="clc-dis-recipient" maxLength={250} value={recipientName} onChange={(e) => { setRecipientName(e.target.value); setProblems([]); }} /></Form.Item>
          <Form.Item label="Organization on file (optional)" htmlFor="clc-dis-org"><LookupInput id="clc-dis-org" object="organization" value={organizationId ?? undefined} onChange={setOrganizationId} /></Form.Item>
          <Form.Item label="Purpose" required htmlFor="clc-dis-purpose"><PicklistInput id="clc-dis-purpose" picklist="disclosure_purpose" value={purpose ?? undefined} onChange={(v) => setPurpose(v as string | null)} /></Form.Item>
          <Form.Item label="Purpose details (optional)" htmlFor="clc-dis-purpose-detail"><Input id="clc-dis-purpose-detail" maxLength={500} value={purposeDetail} onChange={(e) => setPurposeDetail(e.target.value)} /></Form.Item>
        </div>
        <Form.Item label="Kinds of information shared" required>
          <Checkbox.Group className="clc-category-grid" value={categories} onChange={(v) => { setCategories(v as string[]); setProblems([]); }} options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        <Form.Item label="Where is the recipient?">
          <Radio.Group value={outOfState} onChange={(e) => setOutOfState(e.target.value)} options={[{ value: false, label: 'In California' }, { value: true, label: 'Outside California' }]} />
        </Form.Item>
        {check && <div className="ss-gap-bottom"><ShareDecisions check={check} /></div>}
        <Form.Item label="What was shared" required htmlFor="clc-dis-description" extra="Name the documents or facts sent, not the clinical detail."><Input.TextArea id="clc-dis-description" rows={3} maxLength={10000} value={description} onChange={(e) => { setDescription(e.target.value); setProblems([]); }} /></Form.Item>
        <div className="clc-form-grid">
          <Form.Item label="How it was sent" htmlFor="clc-dis-route"><PicklistInput id="clc-dis-route" picklist="share_route" value={route ?? undefined} onChange={(v) => setRoute(v as string | null)} /></Form.Item>
          <Form.Item label="Document sent (optional)" htmlFor="clc-dis-doc"><Input id="clc-dis-doc" maxLength={250} value={documentRef} onChange={(e) => setDocumentRef(e.target.value)} /></Form.Item>
        </div>
        {can('phi.sensitive') && (
          <>
            <Form.Item><Checkbox checked={byLaw} onChange={(e) => setByLaw(e.target.checked)}>This disclosure was required by law (for example a court order or a mandated report)</Checkbox></Form.Item>
            {byLaw && <Form.Item label="Law or order that required it" required htmlFor="clc-dis-law"><Input id="clc-dis-law" maxLength={500} value={lawDetail} onChange={(e) => setLawDetail(e.target.value)} /></Form.Item>}
          </>
        )}
      </Form>
      {problems.length > 0 && <Alert type="error" showIcon title="This was not logged" description={<ul className="clc-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
    </Drawer>
  );
}

export function DisclosureLog({ memberId, memberName, onNew }: { memberId: string; memberName: string; onNew: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const label = usePickLabel();
  const ask = useAsk();
  const refresh = useRefreshClinical();
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [open, setOpen] = useState<DisclosureRow | null>(null);
  const query = useDisclosures(memberId, from, to);
  const rows = query.data?.disclosures ?? [];
  const current = open ? rows.find((r) => r.id === open.id) ?? open : null;

  const correct = async (row: DisclosureRow) => {
    const text = await ask({ title: 'Add a correction note', label: 'What was recorded wrongly, and what is right?', required: true, initial: row.correction ?? '', intro: <Typography.Paragraph type="secondary">The entry itself is never changed. The note is shown with it.</Typography.Paragraph> });
    if (!text) return;
    try { await api(`/api/o/disclosure/${row.id}`, { method: 'PATCH', json: { correction: text } }); message.success('Correction note saved'); refresh(); }
    catch (e) { message.error(errorText(e)); }
  };
  const kinds = (row: DisclosureRow) => (row.categories ?? []).map((c) => label('disclosure_category', c));

  return (
    <Card className="cl-card clc-print-area" title="Disclosure log" extra={<div className="cl-row cl-no-print">
      <Button icon={<PrinterOutlined />} onClick={printLog} disabled={!rows.length}>Print</Button>
      {can('disclosure.create') && <Button type="primary" icon={<PlusOutlined />} onClick={onNew}>Log a disclosure</Button>}
    </div>}>
      <div className="clc-print-only">
        <Typography.Title level={4}>Accounting of disclosures</Typography.Title>
        <Typography.Paragraph>{memberName}. {from || to ? `From ${from ? formatDate(from) : 'the start'} to ${to ? formatDate(to) : 'today'}.` : 'All dates.'} Printed {formatDate(new Date().toISOString())}.</Typography.Paragraph>
      </div>
      <div className="cl-toolbar cl-no-print">
        <label htmlFor="clc-log-from" className="cl-muted">From</label><span className="clc-date"><DateInput id="clc-log-from" value={from ?? undefined} onChange={setFrom} /></span>
        <label htmlFor="clc-log-to" className="cl-muted">to</label><span className="clc-date"><DateInput id="clc-log-to" value={to ?? undefined} onChange={setTo} /></span>
        {(from || to) && <Button type="link" onClick={() => { setFrom(null); setTo(null); }}>All dates</Button>}
      </div>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : (
        <div className="cl-table cl-table-plain">
          <Table<DisclosureRow>
            rowKey="id" size="small" loading={query.isLoading} dataSource={rows} pagination={rows.length > 20 ? { pageSize: 20, hideOnSinglePage: true } : false} scroll={{ x: 760 }}
            locale={{ emptyText: <Blank>{from || to ? 'Nothing was shared in these dates.' : 'Nothing has been shared outside the agency yet.'}</Blank> }}
            onRow={(row) => ({ onClick: () => setOpen(row), onKeyDown: (e) => { if (e.key === 'Enter') setOpen(row); }, tabIndex: 0, className: 'clc-click-row' })}
            columns={[
              { title: 'When', dataIndex: 'disclosed_at', width: 170, render: (v: string, row) => <span><span className="ss-num">{formatDateTime(v)}</span>{row.correction ? <Tag color="gold" variant="outlined" className="clc-tag-gap">Corrected</Tag> : null}</span> },
              { title: 'Who received it', dataIndex: 'recipient_name', render: (v: string) => <strong>{v}</strong> },
              { title: 'Purpose', dataIndex: 'purpose', render: (v: string) => label('disclosure_purpose', v) },
              { title: 'Kinds of information', key: 'kinds', render: (_, row) => kinds(row).join(', ') },
              { title: 'Legal basis', dataIndex: 'legal_basis', render: (v: string) => BASIS_LABEL[v] ?? v },
              { title: 'Shared by', dataIndex: 'disclosed_by_name' },
            ]}
          />
        </div>
      )}
      <Drawer title={current ? `Disclosure ${current.number ?? ''}` : ''} open={Boolean(current)} onClose={() => setOpen(null)} size="large" rootClassName="clc-drawer"
        extra={current && can('disclosure.edit') ? <Button onClick={() => void correct(current)}>{current.correction ? 'Change the correction note' : 'Add a correction note'}</Button> : null}>
        {current && (
          <div className="cl-stack">
            {current.correction && <Alert type="warning" showIcon title="Correction note" description={<span className="cl-pre">{current.correction}</span>} />}
            <Facts columns={2} items={[
              { label: 'When', value: formatDateTime(current.disclosed_at) }, { label: 'Shared by', value: current.disclosed_by_name },
              { label: 'Who received it', value: current.recipient_name }, { label: 'How it was sent', value: label('share_route', current.route) },
              { label: 'Purpose', value: [label('disclosure_purpose', current.purpose), current.purpose_detail].filter(Boolean).join(': ') },
              { label: 'Kinds of information', value: kinds(current).join(', ') },
              { label: 'Legal basis', value: BASIS_LABEL[current.legal_basis] ?? current.legal_basis },
            ]} />
            <div><Typography.Text type="secondary">What was shared</Typography.Text><div className="cl-pre">{current.description}</div></div>
            {current.basis_detail && <div><Typography.Text type="secondary">Why it was allowed</Typography.Text><div className="cl-pre">{current.basis_detail}</div></div>}
            <Typography.Text type="secondary" className="cl-small">Log entries cannot be changed or deleted. If something was recorded wrongly, add a correction note.</Typography.Text>
          </div>
        )}
      </Drawer>
    </Card>
  );
}
