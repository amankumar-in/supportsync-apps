// The format of the agency export, open to anybody: each file with its columns. Precedent: the export format pages that certified health records publish (45 CFR 170.315(b)(10)).
import { useQuery } from '@tanstack/react-query';
import { Button, Collapse, Input } from 'antd';
import { DataTable } from '../../platform/DataTable';
import { useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { setPageTitle } from '../../lib/title';
import { PublicFrame } from '../calendar/public/PublicFrame';
import { LoadError } from '../clinical/shared';
import { Icon } from '../../ui/Icon';
import '../../styles/export.css';

interface Column { title: string; type: string; about: string }
interface Format { name: string; version: string; encoding: string; files: Array<{ file: string; holds: string; columns: Column[] }> }

export function FormatPage() {
  setPageTitle('Export file format'); const [q, setQ] = useState(''); const { data, error, refetch } = useQuery({ queryKey: ['export-format'], queryFn: () => api<Format>('/api/public/export-format') });
  const files = useMemo(() => { const words = q.trim().toLowerCase(); return (data?.files ?? []).filter((f) => !words || `${f.file} ${f.holds} ${f.columns.map((c) => c.title).join(' ')}`.toLowerCase().includes(words)); }, [data, q]);
  if (error) return <PublicFrame agency={{ name: 'SupportSync' }} own><LoadError page error={error} onRetry={() => void refetch()} /></PublicFrame>;
  const save = () => { const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = `export-format-${data?.version}.json`; a.click(); URL.revokeObjectURL(url); };
  return (
    <PublicFrame agency={{ name: 'SupportSync' }} own sheet>
      <div className="de-format">
        <div className="calb-intro"><h1>Export file format</h1>{data && <p>Version {data.version}. {data.encoding}</p>}</div>
        {data && <><div className="de-format-bar l-flex l-wrap l-g8 ss-gap-bottom"><Input allowClear prefix={<Icon name="search" />} aria-label="Search files and columns" placeholder="Search files and columns" value={q} onChange={(e) => setQ(e.target.value)} /><Button icon={<Icon name="download" />} onClick={save}>Download as JSON</Button></div></>}
        <Collapse ghost expandIconPlacement="end" items={files.map((f) => ({ key: f.file, label: <><strong>{f.file}</strong><span className="l-quiet l-block">{f.holds}</span></>, collapsible: f.columns.length ? undefined : 'icon' as const, showArrow: f.columns.length > 0, children: f.columns.length ? <DataTable<Column> opens={null} size="small" rowKey={(c) => `${c.title}${c.type}`} pagination={false} dataSource={f.columns} columns={[{ title: 'Column', render: (_, c) => <strong>{c.title}</strong> }, { title: 'Type', dataIndex: 'type' }, ...(f.columns.some((c) => c.about) ? [{ title: 'About', dataIndex: 'about' }] : [])]} scroll={{ x: 'max-content' }} /> : null }))} />
        {data && !files.length && <p>No files or columns match “{q}”.</p>}
      </div>
    </PublicFrame>
  );
}
