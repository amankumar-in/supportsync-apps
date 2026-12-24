// Every version of a course, newest first, as on the version history of a learning management system: until when each one was used, who replaced it, and whether
// people had to take the course again.
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { formatDateTime } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';

interface Mark { version: string | null; until: string | null; changed_by: string | null; material: boolean }
interface Row { key: string; version: string; since: string | null; until: string | null; by: string | null; again: boolean }

export function CourseVersions({ course }: { course: RecordRow }) {
  const { personName } = useMeta(); const marks = (Array.isArray(course.versions) ? course.versions : []) as Mark[];
  // A mark is written when a version is replaced, so each one says how the next version came in.
  const rows: Row[] = [...marks.map((m) => ({ version: m.version, until: m.until })), { version: course.version as string | null, until: null }].map((v, i) => {
    const before = marks[i - 1];
    return { key: String(i), version: v.version ?? 'Not recorded', since: before?.until ?? (course.created_at as string | null) ?? null, until: v.until, by: before ? before.changed_by : personName(course.created_by as string | null) || null, again: Boolean(before?.material) };
  }).reverse();
  return (
    <DataTable<Row> opens={null} rowKey="key" size="small" pagination={false} dataSource={rows} cards={['version', 'since']} columns={[
      { title: 'Version', dataIndex: 'version', key: 'version', render: (v: string, r) => <><strong>{v}</strong>{!r.until && ' (current)'}</> },
      { title: 'In use from', dataIndex: 'since', key: 'since', render: (v: string | null) => (v ? formatDateTime(v) : 'Not recorded') },
      { title: 'Until', dataIndex: 'until', key: 'until', render: (v: string | null) => (v ? formatDateTime(v) : '') },
      { title: 'Published by', dataIndex: 'by', key: 'by', render: (v: string | null) => v ?? 'Not recorded' },
      { title: 'Retake required', dataIndex: 'again', key: 'again', render: (v: boolean, r) => (v ? 'Yes' : r.key === '0' ? '' : 'No') },
    ]} />
  );
}
