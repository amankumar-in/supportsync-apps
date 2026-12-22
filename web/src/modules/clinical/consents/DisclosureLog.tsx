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
    if (recipientName.trim().length < 2) found.push('Recipient is required.');
    if (!categories.length) found.push('Information categories are required.');
    if (!purpose) found.push('Purpose is required.');
    if (description.trim().length < 3) found.push('Description is required.');
    if (byLaw && !lawDetail.trim()) found.push('Law or order is required.');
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
      setProblems([errorText(e), ...(e instanceof ApiError && e.status === 403 && reasons.length ? ['Nothing was logged.'] : [])]);
    } finally { setSaving(false); }
  };
  const blocked = check && !check.allowed && !byLaw;

  return (
    <Drawer title="Log disclosure" open={open} onClose={onClose} size="large" rootClassName="clc-drawer" destroyOnHidden
      footer={<div className="clc-drawer-foot"><Button onClick={onClose}>Cancel</Button><span className="cl-grow" /><Button type="primary" loading={saving} disabled={Boolean(blocked)} onClick={() => void save()}>Log disclosure</Button></div>}>
      <Form layout="vertical">
        <div className="clc-form-grid">
          <Form.Item label="Recipient" required htmlFor="clc-dis-recipient"><Input id="clc-dis-recipient" maxLength={250} value={recipientName} onChange={(e) => { setRecipientName(e.target.value); setProblems([]); }} /></Form.Item>
          <Form.Item label="Organization" htmlFor="clc-dis-org"><LookupInput id="clc-dis-org" object="organization" value={organizationId ?? undefined} onChange={setOrganizationId} /></Form.Item>
          <Form.Item label="Purpose" required htmlFor="clc-dis-purpose"><PicklistInput id="clc-dis-purpose" picklist="disclosure_purpose" value={purpose ?? undefined} onChange={(v) => setPurpose(v as string | null)} /></Form.Item>
          <Form.Item label="Purpose details" htmlFor="clc-dis-purpose-detail"><Input id="clc-dis-purpose-detail" maxLength={500} value={purposeDetail} onChange={(e) => setPurposeDetail(e.target.value)} /></Form.Item>
        </div>
        <Form.Item label="Information categories" required>
          <Checkbox.Group className="clc-category-grid" value={categories} onChange={(v) => { setCategories(v as string[]); setProblems([]); }} options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        <Form.Item label="Recipient location">
          <Radio.Group value={outOfState} onChange={(e) => setOutOfState(e.target.value)} options={[{ value: false, label: 'In California' }, { value: true, label: 'Outside California' }]} />
        </Form.Item>
        {check && <div className="ss-gap-bottom"><ShareDecisions check={check} /></div>}
        <Form.Item label="Description" required htmlFor="clc-dis-description" extra="List documents or facts sent. Do not include clinical detail."><Input.TextArea id="clc-dis-description" rows={3} maxLength={10000} value={description} onChange={(e) => { setDescription(e.target.value); setProblems([]); }} /></Form.Item>
        <div className="clc-form-grid">
          <Form.Item label="Submission method" htmlFor="clc-dis-route"><PicklistInput id="clc-dis-route" picklist="share_route" value={route ?? undefined} onChange={(v) => setRoute(v as string | null)} /></Form.Item>
          <Form.Item label="Document" htmlFor="clc-dis-doc"><Input id="clc-dis-doc" maxLength={250} value={documentRef} onChange={(e) => setDocumentRef(e.target.value)} /></Form.Item>
        </div>
        {can('phi.sensitive') && (
          <>
            <Form.Item><Checkbox checked={byLaw} onChange={(e) => setByLaw(e.target.checked)}>Required by law (court order or mandated report)</Checkbox></Form.Item>
            {byLaw && <Form.Item label="Law or order" required htmlFor="clc-dis-law"><Input id="clc-dis-law" maxLength={500} value={lawDetail} onChange={(e) => setLawDetail(e.target.value)} /></Form.Item>}
          </>
        )}
      </Form>
      {problems.length > 0 && <Alert type="error" showIcon title="Not logged" description={<ul className="clc-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>} />}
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
    const text = await ask({ title: 'Add correction note', label: 'Correction', required: true, initial: row.correction ?? '' });
    if (!text) return;
    try { await api(`/api/o/disclosure/${row.id}`, { method: 'PATCH', json: { correction: text } }); message.success('Correction saved'); refresh(); }
    catch (e) { message.error(errorText(e)); }
  };
  const kinds = (row: DisclosureRow) => (row.categories ?? []).map((c) => label('disclosure_category', c));

  return (
    <Card className="cl-card clc-print-area" title="Disclosure log" extra={<div className="cl-row cl-no-print">
      <Button icon={<PrinterOutlined />} onClick={printLog} disabled={!rows.length}>Print</Button>
      {can('disclosure.create') && <Button type="primary" icon={<PlusOutlined />} onClick={onNew}>Log disclosure</Button>}
    </div>}>
      <div className="clc-print-only">
        <Typography.Title level={4}>Accounting of disclosures</Typography.Title>
        <Typography.Paragraph>{memberName} · {from || to ? `${from ? formatDate(from) : 'Start'} to ${to ? formatDate(to) : 'today'}` : 'All dates'} · Printed {formatDate(new Date().toISOString())}</Typography.Paragraph>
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
            locale={{ emptyText: <Blank>{from || to ? 'No disclosures' : 'No disclosures'}</Blank> }}
            onRow={(row) => ({ onClick: () => setOpen(row), onKeyDown: (e) => { if (e.key === 'Enter') setOpen(row); }, tabIndex: 0, className: 'clc-click-row' })}
            columns={[
              { title: 'Date and time', dataIndex: 'disclosed_at', width: 170, render: (v: string, row) => <span><span className="ss-num">{formatDateTime(v)}</span>{row.correction ? <Tag color="gold" variant="outlined" className="clc-tag-gap">Corrected</Tag> : null}</span> },
              { title: 'Recipient', dataIndex: 'recipient_name', render: (v: string) => <strong>{v}</strong> },
              { title: 'Purpose', dataIndex: 'purpose', render: (v: string) => label('disclosure_purpose', v) },
              { title: 'Information categories', key: 'kinds', render: (_, row) => kinds(row).join(', ') },
              { title: 'Legal basis', dataIndex: 'legal_basis', render: (v: string) => BASIS_LABEL[v] ?? v },
              { title: 'Disclosed by', dataIndex: 'disclosed_by_name' },
            ]}
          />
        </div>
      )}
      <Drawer title={current ? `Disclosure ${current.number ?? ''}` : ''} open={Boolean(current)} onClose={() => setOpen(null)} size="large" rootClassName="clc-drawer"
        extra={current && can('disclosure.edit') ? <Button onClick={() => void correct(current)}>{current.correction ? 'Edit correction note' : 'Add correction note'}</Button> : null}>
        {current && (
          <div className="cl-stack">
            {current.correction && <Alert type="warning" showIcon title="Correction note" description={<span className="cl-pre">{current.correction}</span>} />}
            <Facts columns={2} items={[
              { label: 'Date and time', value: formatDateTime(current.disclosed_at) }, { label: 'Disclosed by', value: current.disclosed_by_name },
              { label: 'Recipient', value: current.recipient_name }, { label: 'Submission method', value: label('share_route', current.route) },
              { label: 'Purpose', value: [label('disclosure_purpose', current.purpose), current.purpose_detail].filter(Boolean).join(': ') },
              { label: 'Information categories', value: kinds(current).join(', ') },
              { label: 'Legal basis', value: BASIS_LABEL[current.legal_basis] ?? current.legal_basis },
            ]} />
            <div><Typography.Text type="secondary">Description</Typography.Text><div className="cl-pre">{current.description}</div></div>
            {current.basis_detail && <div><Typography.Text type="secondary">Basis detail</Typography.Text><div className="cl-pre">{current.basis_detail}</div></div>}
          </div>
        )}
      </Drawer>
    </Card>
  );
}
