// Staff › Files: the staff files a person may open, each with the one thing that presses most. HR starts with what waits for HR, a direct supervisor with their own staff.
// Precedent: the compliance documents of Deel: one row per worker, the counts as states over the list.
import { Input, Skeleton } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import '../../../styles/staff-file.css';
import { DataTable } from '../../../platform/DataTable';
import { States } from '../../../platform/Views';
import { Notice } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { PeopleFrame, PersonCell, useWorkforce } from '../people/shared';
import { fullName, isLate, type FileState, type Named, type Reader } from './model';

interface FileRow { user_id: string; name: string; suffix: string | null; job_title: string | null; image: string | null; start_date: string | null; direct: Named | null; clinical: Named | null; cleared: boolean | null; first: { title: string; words: string; state: FileState; move: 'worker' | 'hr' | null } | null; review: number; missing: number; expiring: number }
type Show = 'review' | 'missing' | 'expiring' | 'all';

export function Files() {
  const q = useWorkforce<{ reader: Reader; files: FileRow[] }>('files'); const [params] = useSearchParams(); const [text, setText] = useState('');
  const phone = useSize() === 'phone'; const files = q.data?.files ?? []; const n = (key: 'review' | 'missing' | 'expiring') => files.filter((f) => f[key] > 0).length; const hr = q.data?.reader === 'hr';
  const asked = params.get('tab') as Show | null; const first: Show = hr ? 'review' : 'all'; const show = asked ?? first; const words = text.trim().toLowerCase();
  const rows = files.filter((f) => (show === 'all' || f[show] > 0) && (!words || [f.name, f.job_title, f.direct?.name, f.clinical?.name].some((v) => v?.toLowerCase().includes(words))));
  const all = { value: 'all' as const, label: 'All', count: files.length };
  return (
    <PeopleFrame>
      {q.error ? <Notice of={[{ tone: 'bad', title: 'Could not load staff files', why: q.error.message }]} /> : !q.data ? <Skeleton active paragraph={{ rows: 8 }} /> : (
        <>
          <div className="wf-filters sf-filters">
            {files.length > 0 && <States<Show> value={show} options={[!hr && all, hr && { value: 'review', label: 'To review', count: n('review') }, { value: 'missing', label: 'Missing', count: n('missing') }, { value: 'expiring', label: 'Expiring', count: n('expiring') }, hr && all]} />}
            {files.length > 7 && <span className="sf-find"><Input.Search allowClear className="wf-search" placeholder="Search staff" aria-label="Search staff" value={text} onChange={(e) => setText(e.target.value)} />{phone && <span className="ls-sort-slot" />}</span>}
          </div>
          <DataTable<FileRow> opens={{ to: (f) => `/workforce/staff/${f.user_id}?tab=file` }} rowKey="user_id" size="middle" dataSource={rows} pagination={rows.length > 50 ? { pageSize: 50, showSizeChanger: false } : false} cards={['File']} scroll={{ x: 'max-content' }}
            locale={{ emptyText: words ? 'No matches' : show === 'review' ? 'Nothing waits for HR' : show === 'missing' ? 'Nothing is missing' : show === 'expiring' ? 'Nothing expires soon' : 'No staff files' }}
            columns={[
              { title: 'Name', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, f) => <PersonCell own person={{ user_id: f.user_id, name: f.name, image: f.image, credential_suffix: f.suffix }} sub={f.job_title} /> },
              { title: 'File', key: 'f', render: (_, f) => {
                if (!f.first) return <span className="l-quiet">Complete</span>;
                const more = f.review + f.missing + f.expiring - 1; const how = `${f.first.state === 'returned' ? 'Sent back' : f.first.words}${more > 0 ? `, and ${more} more` : ''}`; const what = <span className={isLate(f.first) ? 'l-bad' : undefined}>{f.first.title}</span>;
                return phone ? <span>{what} · {how}</span> : <span className="l-min0">{what}<span className="l-block l-quiet l-small">{how}</span></span>;
              } },
              { title: 'Direct supervisor', key: 'd', sorter: (a, b) => String(a.direct?.name ?? '').localeCompare(String(b.direct?.name ?? '')), render: (_, f) => (f.direct ? fullName(f.direct) : '') },
              { title: 'Clinical supervisor', key: 'c', align: 'left', sorter: (a, b) => String(a.clinical?.name ?? '').localeCompare(String(b.clinical?.name ?? '')), render: (_, f) => (f.clinical ? fullName(f.clinical) : '') },
            ]} />
        </>
      )}
    </PeopleFrame>
  );
}
