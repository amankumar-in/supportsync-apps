// Payer files: every electronic file sent or received, newest first, whatever part of the product it came through. Follows the file
// history of the leading clearinghouses: one list, both directions, filters for kind and payer, and the file itself one click away.
import { ClaimsFrame } from './PaymentsFrame';
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Input, Select } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';
import { act } from '../cards/data';
import { AckImportDrawer } from './AckImport';
import { FILE_KIND, fileName, PayerFileDrawer, type PayerFileRow } from './PayerFile';
import { count, MoreFilters, usePhone, LoadError, paths } from './shared';
import { askedPayer, PayerFilter } from './payerFilter';

const SIZE = 50; const KEYS = ['kind', 'direction', 'payer', 'from', 'to', 'attention'] as const;
/** The page about what is in the file, when there is one. */
export const aboutPath = (f: PayerFileRow) => (!f.about_id ? null : f.about === 'batch' ? paths.batch(f.about_id) : f.about === 'claim' ? `${paths.claim(f.about_id)}?tab=sending` : f.about === 'remittance' ? paths.remittance(f.about_id) : f.about === 'eligibility' ? paths.record('eligibility_check', f.about_id) : null);
const ABOUT: Record<string, string> = { batch: 'Go to the batch', claim: 'Go to the claim', remittance: 'Go to the remittance', eligibility: 'Go to the eligibility check' };

export function PayerFiles() {
  const { can } = useMeta(); const phone = usePhone(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const p = Object.fromEntries(KEYS.map((k) => [k, params.get(k)])) as Record<(typeof KEYS)[number], string | null>;
  const [text, setText] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [open, setOpen] = useState<PayerFileRow | null>(null); const [importing, setImporting] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [text]);
  const narrow = (changes: Record<string, string | null | undefined>) => { setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; }); setPage(1); };
  const input = { kind: p.kind, direction: p.direction, ...askedPayer(p.payer), from: p.from, to: p.to, attention: p.attention ? true : null, q: q || null, page, page_size: SIZE };
  const list = useQuery({ queryKey: ['billing', 'payer-files', input], queryFn: () => act<{ files: PayerFileRow[]; total: number }>('list_payer_files', input), placeholderData: (old) => old });
  const mayOpen = can('billing.submit') || can('billing.post'); const filtered = Boolean(q || KEYS.some((k) => p[k])); const kinds = Object.entries(FILE_KIND).filter(([k]) => can('eligibility.run') || !['270', '271'].includes(k));
  const go = (f: PayerFileRow) => { if (mayOpen) setOpen(f); else { const to = aboutPath(f); if (to) navigate(to); } };
  const main = [<Select key="kind" allowClear className="bl-filter" placeholder="File type" aria-label="File type" value={p.kind ?? undefined} onChange={(v?: string) => narrow({ kind: v })} showSearch={searchBox(kinds.length)} options={kinds.map(([value, label]) => ({ value, label }))} />,
    <Select key="direction" allowClear className="bl-filter" placeholder="Sent or received" aria-label="Sent or received" value={p.attention ? 'attention' : p.direction ?? undefined} onChange={(v?: string) => narrow({ direction: v === 'attention' ? null : v, attention: v === 'attention' ? 'yes' : null })} options={[{ value: 'out', label: 'Sent' }, { value: 'in', label: 'Received' }, { value: 'attention', label: 'Received with errors' }]} />];
  const rest = [<PayerFilter key="payer" value={p.payer} onChange={(v) => narrow({ payer: v })} />,
    <DatePicker.RangePicker key="dates" aria-label="Dates" format={DATE_FORMATS} placeholder={['From', 'to']} value={p.from && p.to ? [dayjs(p.from), dayjs(p.to)] : null} onChange={(d) => narrow({ from: d?.[0]?.format('YYYY-MM-DD'), to: d?.[1]?.format('YYYY-MM-DD') })} />];
  // An outcome that only repeats the kind of file says nothing.
  const said = (f: PayerFileRow) => (f.result && (FILE_KIND[f.kind] ?? '').startsWith(f.result) ? (f.direction === 'in' ? 'Received' : 'Created') : f.result);
  return (
    <ClaimsFrame actions={can('billing.post') && <Button type="primary" aria-label="Import acknowledgment" onClick={() => setImporting(true)}>{phone ? 'Import' : 'Import acknowledgment'}</Button>}>
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder="File name or number" aria-label="Search payer files" value={text} onChange={(e) => setText(e.target.value)} />
        {phone ? <MoreFilters active={KEYS.filter((k) => p[k] && k !== 'to').length}>{[...main, ...rest]}</MoreFilters> : <>{main}<MoreFilters active={[p.payer, p.from].filter(Boolean).length}>{rest}</MoreFilters></>}
        {filtered && <Button type="text" onClick={() => { setText(''); narrow(Object.fromEntries(KEYS.map((k) => [k, null]))); }}>Clear</Button>}
      </div>
      {list.error ? <LoadError error={list.error} onRetry={() => void list.refetch()} title="Could not load payer files" /> : (
        <DataTable<PayerFileRow> rowKey={(f) => `${f.source}-${f.id}`} loading={list.isLoading} dataSource={list.data?.files ?? []} scroll={{ x: 'max-content' }} opens={{ run: go }} cards={['Date']}
          locale={{ emptyText: <Nothing sign={filtered ? 'search' : 'file'} title={filtered ? 'No files found' : 'No payer files'} /> }}
          pagination={{ current: page, pageSize: SIZE, total: list.data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false, showTotal: (n) => count(n, 'file') }}
          columns={[
            { title: 'File', key: 'file', render: (_, f) => phone ? <><b>{FILE_KIND[f.kind] ?? f.kind}</b><span className="bl-under">{fileName(f)}</span>{Boolean(f.attention) && <span className="bl-under bl-attention">{f.result}</span>}</> : <><b className="bl-file-name">{fileName(f)}</b><span className="bl-under">{[f.name && f.number, f.payer].filter(Boolean).join(', ')}</span></> },
            ...(phone ? [] : [{ title: 'Type', key: 'type', render: (_: unknown, f: PayerFileRow) => FILE_KIND[f.kind] ?? f.kind }]),
            ...(phone ? [] : [{ title: 'Result', key: 'result', render: (_: unknown, f: PayerFileRow) => <span className={f.attention ? 'bl-needs bl-attention' : 'bl-needs'}>{said(f)}</span> }]),
            { title: 'Date', key: 'at', render: (_, f) => <><span className="bl-nowrap">{f.direction === 'in' ? 'Received' : /^(Sent|Test file sent)/.test(f.result ?? '') ? 'Sent' : 'Created'} {formatDateTime(f.at)}</span>{f.who && !phone && <span className="bl-under">{f.who}</span>}</> },
            { title: '', key: 'more', width: 48, render: (_, f) => { const to = aboutPath(f); return to && mayOpen ? <Dropdown trigger={['click']} menu={{ items: [{ key: 'about', label: <Link to={to}>{ABOUT[f.about!]}</Link> }] }}><Button type="text" size="small" icon={<Icon name="more" />} aria-label={`More actions for ${fileName(f)}`} /></Dropdown> : null; } },
          ]} />
      )}
      <PayerFileDrawer file={open} onClose={() => setOpen(null)} />
      <AckImportDrawer open={importing} onClose={() => setImporting(false)} />
    </ClaimsFrame>
  );
}
