// What a records request has beside its facts: the records a correction is about, who was told of it, and every letter with the day and the way it went.
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { recordPath } from '../../platform/FieldValue';
import { Section } from '../../ui/Page';

interface Letter { title: string; document_id: string; sent_on: string; delivery: string; by_name: string }
interface Concerned { object: string; record_id: string; label: string }
interface Told { name: string; on: string; how: string | null; by_name: string }

export function RequestPapers({ record }: { record: RecordRow }) {
  const { option } = useMeta(); const letters = (record.letters as Letter[] | null) ?? []; const about = (record.amend_records as Concerned[] | null) ?? []; const told = (record.amend_told as Told[] | null) ?? [];
  return (
    <>
      {about.length > 0 && <Section title="Records to correct" count={about.length}><ul className="cp-lines">{about.map((c) => <li key={c.record_id}><Link to={recordPath(c.object, c.record_id)}>{c.label}</Link></li>)}</ul></Section>}
      {told.length > 0 && <Section title="Told about the correction" count={told.length}><ul className="cp-lines">{told.map((t) => <li key={`${t.name}${t.on}`}>{t.name}<small>{[formatDate(t.on), t.how, `recorded by ${t.by_name}`].filter(Boolean).join(', ')}</small></li>)}</ul></Section>}
      {letters.length > 0 && <Section title="Letters" count={letters.length}><DataTable<Letter> rowKey="document_id" pagination={false} dataSource={letters} opens={{ to: (l) => `/documents?doc=${l.document_id}` }} cards={['Sent', 'Method', 'Sent by']} columns={[
        { title: 'Letter', dataIndex: 'title', render: (v: string) => <strong>{v}</strong> }, { title: 'Sent', dataIndex: 'sent_on', render: formatDate },
        { title: 'Method', dataIndex: 'delivery', render: (v: string) => option('records_delivery', v)?.label ?? v }, { title: 'Sent by', dataIndex: 'by_name' },
      ]} /></Section>}
    </>
  );
}
