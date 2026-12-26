// Staff › Training › Courses. Follows the Relias course library: search and filters for category, format, length and credit hours over one list, and the
// requirements in a list of their own.
import { Button, Input, Select } from 'antd';
import { useMemo, useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { RecordForm } from '../../../platform/RecordForm';
import { Section, Status } from '../../../ui/Page';
import { Loading, usePick } from './helpers';

/** Length and credit in the steps people look for, from and up to a number of hours. */
const LENGTHS: Array<{ value: string; label: string; min: number; max: number }> = [{ value: 'short', label: 'Up to 1 hour', min: 0, max: 1 }, { value: 'middle', label: '1 to 3 hours', min: 1.001, max: 3 }, { value: 'half', label: '3 to 8 hours', min: 3.001, max: 8 }, { value: 'long', label: 'Over 8 hours', min: 8.001, max: Infinity }];
const CREDITS: Array<{ value: string; label: string; min: number; max: number }> = [{ value: 'any', label: 'Any credit', min: 0.001, max: Infinity }, { value: 'three', label: '3 credit hours or more', min: 3, max: Infinity }, { value: 'six', label: '6 credit hours or more', min: 6, max: Infinity }];
const within = (list: typeof LENGTHS, chosen: string | undefined, hours: unknown) => { const step = list.find((l) => l.value === chosen); if (!step) return true; if (hours === null || hours === undefined || hours === '') return false; return Number(hours) >= step.min && Number(hours) <= step.max; };

export function Courses() {
  const { can, picklist } = useMeta(); const pick = usePick(); const [q, setQ] = useState(''); const [chosen, setChosen] = useState<Record<string, string | undefined>>({}); const [adding, setAdding] = useState(false);
  const courses = useRecords('training_course', { sort: [{ field: 'title', dir: 'asc' }], pageSize: 500 });
  const all = useMemo(() => courses.data?.records ?? [], [courses.data]); const words = q.trim().toLowerCase();
  const rows = all.filter((c) => (!words || [c.title, c.issuer, c.number].some((v) => String(v ?? '').toLowerCase().includes(words))) && ['category', 'format', 'language'].every((k) => !chosen[k] || c[k] === chosen[k]) && within(LENGTHS, chosen.length, c.hours) && within(CREDITS, chosen.credit, c.credit_hours));
  const used = (key: string, list: string) => (picklist(list)?.options ?? []).filter((o) => all.some((c) => c[key] === o.value)).map((o) => ({ value: o.value, label: o.label }));
  const filter = (key: string, label: string, options: Array<{ value: string; label: string }>) => (options.length > 1 || chosen[key] ? <Select key={key} allowClear placeholder={label} aria-label={label} value={chosen[key]} options={options.map(({ value, label: name }) => ({ value, label: name }))} onChange={(v?: string) => setChosen((c) => ({ ...c, [key]: v }))} /> : null);
  return (
    <Section title="Courses" count={all.length || undefined} extra={can('training_course.create') && <Button onClick={() => setAdding(true)}>Add course</Button>}>
      <div className="wf-filters l-mb12">
        <Input.Search allowClear className="wf-search" placeholder="Search courses" aria-label="Search courses" onChange={(e) => setQ(e.target.value)} />
        {filter('category', 'Category', used('category', 'wf_training_category'))}
        {filter('format', 'Format', used('format', 'wf_training_format'))}
        {filter('language', 'Language', used('language', 'language'))}
        {all.length > 0 && filter('length', 'Duration', LENGTHS)}
        {all.length > 0 && filter('credit', 'Credit hours', CREDITS)}
      </div>
      <Loading query={courses} rows={3}>
        {() => (
          <DataTable<RecordRow> opens={{ to: (r) => `/o/training_course/${r.id}` }} rowKey="id" size="small" dataSource={rows} pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} locale={{ emptyText: all.length ? 'No matching courses' : 'No courses' }} cards={['c', 'h', 's']}
            columns={[
              { title: 'Course', key: 't', sorter: (a, b) => String(a.title).localeCompare(String(b.title)), render: (_, r) => <><b>{String(r.title ?? '')}</b>{r.issuer ? <span className="wf-sub l-quiet l-block l-small">{String(r.issuer)}</span> : null}</> },
              { title: 'Category', key: 'c', render: (_, r) => pick('wf_training_category', r.category) },
              { title: 'Format', key: 'f', render: (_, r) => pick('wf_training_format', r.format) },
              { title: 'Language', key: 'l', render: (_, r) => pick('language', r.language) },
              { title: 'Hours', key: 'h', align: 'right', sorter: (a, b) => Number(a.hours ?? -1) - Number(b.hours ?? -1), render: (_, r) => (r.hours == null ? '' : String(Number(r.hours))) },
              { title: 'Credit hours', key: 'k', align: 'right', sorter: (a, b) => Number(a.credit_hours ?? -1) - Number(b.credit_hours ?? -1), render: (_, r) => (r.credit_hours == null ? '' : String(Number(r.credit_hours))) },
              { title: 'Status', key: 's', render: (_, r) => <Status tone={r.status === 'active' ? 'good' : 'none'}>{pick('wf_course_status', r.status)}</Status> },
            ]} />
        )}
      </Loading>
      {adding && <RecordForm object="training_course" open onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void courses.refetch(); }} title="Add course" />}
    </Section>
  );
}
