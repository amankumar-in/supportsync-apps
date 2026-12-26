// Staff › one person › Credentials and training: how the person qualifies for community health worker, doula and asthma services (PROG-152, 164, 171).
// Precedent: the requirement list of a CredentialStream provider file, each requirement with its state, what is open first to the eye.
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { useState } from 'react';
import { act } from '../../../lib/act';
import { useRecord } from '../../../lib/records';
import { RecordForm } from '../../../platform/RecordForm';
import { Notice, Section, Status } from '../../../ui/Page';
import { useWorkforceRefresh } from './shared';

interface Item { key: string; label: string; level: 'must' | 'track'; ok: boolean; note: string }
interface File { id: string; label: string; qualified: boolean; items: Item[]; notes: string | null }

export function WorkerFiles({ userId }: { userId: string }) {
  const q = useQuery({ queryKey: ['workforce', 'program-qualifications', userId], queryFn: () => act<{ files: File[]; offered: string[]; can_edit: boolean }>('get_program_qualifications', { user_id: userId }), retry: false });
  const refresh = useWorkforceRefresh(); const [edit, setEdit] = useState<string | 'new' | null>(null);
  if (q.error) return <Notice of={[{ tone: 'bad', title: 'Could not load program qualifications', why: (q.error as Error).message }]} />;
  const d = q.data; if (!d || (!d.files.length && !(d.offered.length && d.can_edit))) return null;
  const done = () => { setEdit(null); refresh(); void q.refetch(); };
  return (
    <Section title="Program qualifications" extra={d.can_edit && <Button size="small" onClick={() => setEdit('new')}>Add qualification</Button>}>
      {!d.files.length && <p className="l-quiet l-m0">No program qualifications</p>}
      {d.files.map((f) => (
        <div key={f.id} className="wf-worker">
          <div className="wf-worker-head l-mid l-flex l-wrap l-g8"><h4>{f.label}</h4><Status tone={f.qualified ? 'good' : 'bad'}>{f.qualified ? 'Qualified' : 'Not qualified'}</Status>{d.can_edit && <Button type="link" size="small" onClick={() => setEdit(f.id)} aria-label={`Edit ${f.label}`}>Edit</Button>}</div>
          <ul className="wf-clear">{f.items.map((i) => <li key={i.key}><span>{i.label}</span><span className="l-mid l-flex l-wrap l-g8"><Status tone={i.ok ? 'good' : i.level === 'must' ? 'bad' : 'warn'}>{i.note}</Status></span></li>)}</ul>
          {f.notes && <p>{f.notes}</p>}
        </div>
      ))}
      {edit === 'new' && <RecordForm object="program_qualification" open onClose={() => setEdit(null)} defaults={{ user_id: userId, ...(d.offered.length === 1 ? { benefit: d.offered[0] } : {}) }} title="Add qualification" onSaved={done} />}
      {edit && edit !== 'new' && <EditFile id={edit} onClose={() => setEdit(null)} onSaved={done} />}
    </Section>
  );
}
function EditFile({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const r = useRecord('program_qualification', id); if (!r.data) return null;
  return <RecordForm object="program_qualification" open record={r.data} onClose={onClose} title="Edit qualification" onSaved={onSaved} />;
}
