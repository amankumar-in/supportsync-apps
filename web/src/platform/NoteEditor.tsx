// Where a note on a record is written: simple formatting, "@" to name a colleague, "." for a text phrase, and files. What is typed is
// kept on the server while it is written, so a closed page loses nothing.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Upload } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { htmlToText, RichTextEditor, type Suggest } from '../lib/richtext';
import { phrasesKey, type PhraseList } from '../modules/clinical/notes/phrases';
import { documentsKey } from '../modules/documents/files/data';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Page';

interface Note { rich: string; files?: string[]; mentions: string[] }
const uploaded = new WeakMap<File, string>();
/** Puts a chosen file on the record once, also when saving the note is tried again. */
async function putFile(file: File, object: string, id: string): Promise<string> {
  const had = uploaded.get(file); if (had) return had;
  const form = new FormData(); form.append('object', object); form.append('record_id', id); form.append('on_duplicate', 'keep_both'); form.append('file', file);
  const { results: [r] } = await api<{ results: Array<{ status: string; message?: string; document?: { id: string } }> }>('/api/documents/upload', { method: 'POST', body: form });
  if (!r?.document) throw new Error(r?.message ?? `“${file.name}” could not be uploaded.`);
  uploaded.set(file, r.document.id); return r.document.id;
}

export function NoteEditor({ object, id, start, draft, hint, okText, problem, word = 'Note', quiet, attach, onSave, onCancel }: {
  object: string; id: string; start?: string | null; /** Keeps what is typed until it is saved. An entry that is edited has no draft. */ draft?: boolean; hint?: string; okText: string;
  /** What is being written, as the box names it. */ word?: string; /** Does not take the cursor when it appears. */ quiet?: boolean; /** Offers files also where nothing is kept as a draft. */ attach?: boolean;
  problem?: { text: string; hold: boolean } | null; onSave: (note: Note, hold?: boolean) => Promise<void>; onCancel?: () => void;
}) {
  const { meta, can } = useMeta(); const client = useQueryClient(); const [html, setHtml] = useState(start ?? ''); const [files, setFiles] = useState<File[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [kept, setKept] = useState<'saving' | 'saved' | null>(null); const last = useRef(start ?? ''); const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const memberId = object === 'member' ? id : null; const mayPhrases = can('note.view');
  const phrases = useQuery({ queryKey: [...phrasesKey(memberId), 'use'], queryFn: () => act<PhraseList>('list_text_phrases', { member_id: memberId }), enabled: mayPhrases, staleTime: 60_000 });
  const people = useMemo(() => meta.people.filter((p) => p.status === 'active' && p.id !== meta.user.id), [meta]);
  const groups = useMemo(() => [...meta.teams.map((t) => ({ key: `team:${t.id}`, name: t.name, more: 'Team' })), ...(meta.roles ?? []).map((r) => ({ key: `role:${r.id}`, name: r.name, more: 'Role' }))], [meta]);
  const suggest = useMemo<Suggest[]>(() => [
    { sign: '@', options: [...people.map((p) => ({ key: p.id, label: p.name, more: p.title ?? undefined, text: `@${p.name}` })), ...groups.map((g) => ({ key: g.key, label: g.name, more: g.more, text: `@${g.name}` }))] },
    // Without a member, a phrase that asks for a member's details has nothing to fill in.
    { sign: '.', options: (phrases.data?.phrases ?? []).filter((p) => !p.text.includes('{{')).map((p) => ({ key: p.id, label: p.shortcut, more: p.text, text: p.text })) },
    { sign: '#', options: (phrases.data?.phrases ?? []).filter((p) => !p.text.includes('{{')).map((p) => ({ key: p.id, label: p.shortcut, more: p.text, text: p.text })) },
  ], [people, groups, phrases.data]);
  const send = async (next: string) => {
    if (next === last.current) return; last.current = next; setKept('saving');
    try { await api(`/api/o/${object}/${id}/activity/draft`, { method: 'PUT', json: { rich: next } }); setKept(htmlToText(next) ? 'saved' : null); } catch { last.current = ''; setKept(null); }
  };
  const latest = useRef(html); const sendRef = useRef(send); const done = useRef(!draft); useEffect(() => { latest.current = html; sendRef.current = send; });
  const change = (next: string) => { setHtml(next); setError(null); if (!draft) return; clearTimeout(wait.current); wait.current = setTimeout(() => void sendRef.current(next), 800); };
  // Leaving the page within that moment still keeps the last words.
  useEffect(() => () => { clearTimeout(wait.current); if (!done.current) void sendRef.current(latest.current); }, []);
  const save = async (hold?: boolean) => {
    const text = htmlToText(html); if (!text && !files.length) { setError(`${word} is required.`); return; }
    setBusy(true); setError(null); clearTimeout(wait.current);
    try {
      const ids = []; for (const f of files) ids.push(await putFile(f, object, id));
      const was = done.current; done.current = true; try { await onSave({ rich: html, ...(ids.length ? { files: ids } : {}), mentions: [...people.filter((p) => text.includes(`@${p.name}`)).map((p) => p.id), ...groups.filter((g) => text.includes(`@${g.name}`)).map((g) => g.key)].slice(0, 20) }, hold); } catch (e) { done.current = was; throw e; }
      if (ids.length) void client.invalidateQueries({ queryKey: documentsKey });
    } catch (e) { if (e instanceof Error) setError(e.message); } finally { setBusy(false); }
  };
  const cancel = () => { clearTimeout(wait.current); done.current = true; if (draft) void sendRef.current(''); onCancel?.(); };
  return (
    <div className="at-note">
      <Notice of={[problem ? { tone: 'bad', title: problem.text, action: problem.hold && <Button size="small" onClick={() => void save(true)}>Ask privacy officer</Button> } : error ? { tone: 'bad', title: error } : null]} />
      <RichTextEditor short focus={!quiet} value={html} onChange={change} suggest={suggest} placeholder={`${word}, @ to mention`} ariaLabel={word} minRows={3} onSubmit={() => void save()} />
      {files.length > 0 && <ul className="at-files">{files.map((f) => <li key={`${f.name}${f.size}`}><Icon name="file" size={16} /><span>{f.name}</span><Button type="text" size="small" aria-label={`Remove ${f.name}`} icon={<Icon name="close" />} onClick={() => setFiles(files.filter((x) => x !== f))} /></li>)}</ul>}
      {(hint || kept) && <div className="at-by" aria-live="polite">{[hint, kept === 'saving' ? 'Saving draft' : kept === 'saved' ? 'Draft saved' : null].filter(Boolean).join('. ')}</div>}
      <div className="ss-activity-composer-foot">
        {(draft || attach) && can('document.create') ? <Upload multiple showUploadList={false} beforeUpload={(f) => { setFiles((was) => [...was, f]); return false; }}><Button type="text" icon={<Icon name="attach" />}>Attach</Button></Upload> : <span />}
        <span className="at-do">{onCancel && <Button onClick={cancel}>Cancel</Button>}<Button type="primary" loading={busy} onClick={() => void save()}>{okText}</Button></span>
      </div>
    </div>
  );
}
