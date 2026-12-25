// Asked before files are added from the Documents page: whose is each one, said with who will be able to open it. A file that
// points to a member by its name or its words has that member filled in; nothing is chosen for the agency's own side.
// Precedent: the "file to patient" step of athenahealth's and Elation's document upload.
import { Alert, Button, Modal, Radio, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import { errorText } from '../api';

interface Found { agency: string; files: Array<{ member: { id: string; name: string } | null; from: 'name' | 'text' | null }> }
/** `whose` is unset until chosen; `member` is the member's ID, or nothing for the agency's own. */
interface Row { whose?: 'member' | 'agency'; member?: string; name?: string; from?: 'name' | 'text' | null }

const READ_UP_TO = 15 * 1024 * 1024;

async function ask(files: File[], folderId: string | null): Promise<Found> {
  const out: Found = { agency: '', files: [] };
  for (let at = 0; at < files.length; at += 10) {
    const form = new FormData();
    if (folderId) form.append('folder_id', folderId);
    // A very large file is judged by its name alone, so that it is not sent twice.
    for (const file of files.slice(at, at + 10)) form.append('file', file.size > READ_UP_TO ? new File([], file.name) : file, file.name);
    const found = await api<Found>('/api/documents/owner', { method: 'POST', body: form });
    out.agency = found.agency; out.files.push(...found.files);
  }
  return out;
}

export function WhoseFiles({ files, folderId, onDone, onCancel }: { files: File[]; folderId: string | null; /** One entry for each file: the member's ID, or null for the agency. */ onDone: (members: Array<string | null>) => void; onCancel: () => void }) {
  const { can } = useMeta();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [agency, setAgency] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const asked = useRef(false);
  const load = () => {
    setProblem(null);
    ask(files, folderId).then((found) => {
      setAgency(found.agency);
      setRows(found.files.map((f) => (f.member ? { whose: 'member', member: f.member.id, name: f.member.name, from: f.from } : {})));
    }).catch((error: unknown) => setProblem(errorText(error)));
  };
  useEffect(() => { if (asked.current) return; asked.current = true; load(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (i: number, row: Row) => setRows((list) => list!.map((r, n) => (n === i ? row : r)));
  const ready = rows?.every((r) => r.whose === 'agency' || (r.whose === 'member' && r.member));
  const members = can('member.view');
  return (
    <Modal open title={files.length === 1 ? 'Whose document is this?' : 'Whose documents are these?'} width={560} onCancel={onCancel} destroyOnHidden
      footer={[<Button key="c" onClick={onCancel}>Cancel</Button>, <Button key="u" type="primary" disabled={!ready} onClick={() => onDone(rows!.map((r) => (r.whose === 'member' ? r.member! : null)))}>Upload</Button>]}>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} action={<Button size="small" onClick={load}>Try again</Button>} />}
      {!rows && !problem && <Spin />}
      {rows && files.length > 1 && (
        <div className="dx-whose-all">
          <Button size="small" onClick={() => setRows(rows.map(() => ({ whose: 'agency' })))}>All are the agency’s</Button>
          {members && <Button size="small" disabled={!rows[0]!.member} onClick={() => setRows(rows.map(() => ({ ...rows[0]!, from: null })))}>All belong to the first one’s member</Button>}
        </div>
      )}
      {rows && (
        <ul className="dx-whose">
          {rows.map((row, i) => (
            <li key={i}>
              <b>{files[i]!.name}</b>
              <Radio.Group optionType="button" value={row.whose} aria-label={`Whose is ${files[i]!.name}`} onChange={(e) => set(i, { ...row, whose: e.target.value as Row['whose'] })}
                options={[...(members ? [{ value: 'member', label: 'A member’s' }] : []), { value: 'agency', label: 'The agency’s' }]} />
              {row.whose === 'member' && <LookupInput object="member" aria-label={`Member for ${files[i]!.name}`} placeholder="Search members" value={row.member} initialLabel={row.name} onChange={(v) => set(i, { whose: 'member', member: v ?? undefined })} />}
              {row.whose === 'member' && row.from && <small>{row.from === 'name' ? 'Filled in from the file name.' : 'Filled in from what the document says.'}</small>}
              {row.whose === 'member' && <p>Opens to people who can open this member’s record.</p>}
              {row.whose === 'agency' && <p>Opens to: {agency}</p>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
