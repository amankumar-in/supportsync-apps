// A note laid out for paper or PDF, with both dates for a late entry, signatures and amendments.
import { Skeleton } from 'antd';
import { useParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { LoadError, PrintPage, usePickLabel } from '../shared';
import { useNote } from './data';
import { NoteDocument } from './NoteParts';

export function NotePrintPage() {
  const { id } = useParams();
  const { can } = useMeta();
  const label = usePickLabel();
  const query = useNote(id);
  if (query.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 12 }} /></div>;
  if (query.error || !query.data) return <div className="ss-page"><LoadError page error={query.error} onRetry={() => void query.refetch()} /></div>;
  const { note, template, goals } = query.data;
  const watermark = note.status === 'draft' ? 'DRAFT' : note.status === 'pending_cosign' ? 'NOT FINAL' : null;
  return (
    <PrintPage
      back={`/notes/${note.id}`} watermark={watermark}
      title={`${label('note_type', note.type) || 'Note'} note`}
      sub={<><span>{note._labels?.member_id}</span><span>Note {note.number}</span><span>Service date {formatDate(note.service_date)}</span>{note.status === 'amended' && <span>Amended: see the end of the note</span>}{note.sensitive && <span>Restricted record</span>}</>}
    >
      <NoteDocument note={note} template={template?.definition} goals={goals} billing={can('service_line.view') || can('notes.sign')} idPrefix="print" />
    </PrintPage>
  );
}
