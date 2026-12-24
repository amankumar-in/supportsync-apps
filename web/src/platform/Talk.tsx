// What people say under a note on a record or a comment on a task: reactions, replies, resolved or open again, and the earlier wording.
// Precedents: Slack threads for replies and reactions, Notion for resolving.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { formatDateTime, fromNow } from '../lib/format';
import { useMeta } from '../lib/meta';
import { RichTextView, textToHtml } from '../lib/richtext';
import { Drop } from '../ui/Drop';
import { Icon } from '../ui/Icon';
import { Nothing, Status } from '../ui/Page';
import { NoteEditor } from './NoteEditor';

interface Marks { rich?: string; mentions?: string[]; mention_groups?: string[]; files?: Array<{ id: string; name: string }>; reactions?: Record<string, string[]> }
export interface Said { id: string; body: string | null; user_id: string | null; user_name: string | null; occurred_at: string; edited_at?: string | null; resolved_at?: string | null; resolved_by_name?: string | null; meta?: Marks | Record<string, unknown> | null; replies?: Said[] }
type NoteOut = { rich: string; files?: string[]; mentions: string[] };
const REACTIONS: Array<[string, string]> = [['👍', 'Thumbs up'], ['❤️', 'Heart'], ['🎉', 'Celebrate'], ['👀', 'Looking'], ['✅', 'Done']];
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Could not save.');
/** An older comment names people as @[Name](id). */
const tokens = /@\[([^\]]+)\]\([^)]+\)/g;

/** The words, with the colleagues, teams and roles it names standing out. */
export function Words({ of }: { of: Said }) {
  const { meta } = useMeta(); const m = (of.meta ?? {}) as Marks; let html = typeof m.rich === 'string' ? m.rich : textToHtml((of.body ?? '').replace(tokens, '@$1'));
  for (const name of [...meta.people.filter((x) => m.mentions?.includes(x.id)).map((x) => x.name), ...(m.mention_groups ?? [])]) { const at = `@${textToHtml(name)}`; html = html.split(at).join(`<strong>${at}</strong>`); }
  return <RichTextView html={html} className="at-words" />;
}
export const Files = ({ of }: { of: Said }) => { const files = ((of.meta ?? {}) as Marks).files; return Array.isArray(files) && files.length ? <ul className="at-files">{files.map((f) => <li key={f.id}><Icon name="file" size={16} /><Link to={`/o/document/${f.id}`}>{f.name}</Link></li>)}</ul> : null; };

/** Tells the writer whom the note could not reach. */
export function useNotTold(): (names: string[] | undefined) => void {
  const { notification } = App.useApp();
  return (names) => { if (names?.length) notification.warning({ title: `${names.join(', ')} ${names.length === 1 ? 'was' : 'were'} not notified`, description: `${names.length === 1 ? 'This person' : 'These people'} cannot open this record.`, duration: 0 }); };
}

/** What wording a note had before, newest first. */
export function Versions({ id, noun, onClose }: { id: string; noun: string; onClose: () => void }) {
  const { data, error } = useQuery({ queryKey: ['note-versions', id], queryFn: () => act<{ versions: Array<{ id: string; subject: string | null; body: string | null; replaced_at: string }> }>('list_wording_versions', { entry_id: id }) });
  return (
    <Modal open title={`Earlier versions of this ${noun}`} footer={<Button type="primary" onClick={onClose}>Close</Button>} onCancel={onClose} width={560}>
      {error ? <Nothing title={errorText(error)} /> : !data ? <Skeleton active /> : !data.versions.length ? <p className="ss-quiet">No earlier versions</p> : <ol className="at-thread">{data.versions.map((v) => <li key={v.id}><div className="at-by">Until {formatDateTime(v.replaced_at)}</div>{v.subject && <b>{v.subject}</b>}<div className="ss-longtext">{(v.body ?? '').replace(tokens, '@$1')}</div></li>)}</ol>}
    </Modal>
  );
}

function Reactions({ of, canAdd, onChanged }: { of: Said; canAdd: boolean; onChanged: () => void }) {
  const { meta, personName } = useMeta(); const { message } = App.useApp(); const has = Object.entries(((of.meta ?? {}) as Marks).reactions ?? {}); const [open, setOpen] = useState(false);
  const react = async (emoji: string) => { setOpen(false); try { await act('react_to_note', { entry_id: of.id, emoji }); onChanged(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      {has.map(([emoji, who]) => { const mine = who.includes(meta.user.id); const names = who.map((x) => (x === meta.user.id ? 'You' : personName(x))).join(', '); return <Button key={emoji} size="small" aria-pressed={mine} aria-label={`${REACTIONS.find((r) => r[0] === emoji)?.[1] ?? 'Reaction'}: ${names}`} title={names} disabled={!canAdd} className={mine ? 'at-react is-mine' : 'at-react'} onClick={() => void react(emoji)}>{emoji} {who.length}</Button>; })}
      {canAdd && <Drop open={open} onOpen={setOpen} title="Add a reaction" content={<div className="at-emoji">{REACTIONS.map(([emoji, name]) => <Button key={emoji} type="text" aria-label={name} onClick={() => void react(emoji)}>{emoji}</Button>)}</div>}><Button size="small" type="text" className="at-react" icon={<Icon name="smile" />} aria-label="Add a reaction" /></Drop>}
    </>
  );
}

/** Everything under one note. `post` saves a reply, `noun` is what the note is called here. */
export function Talk({ entry, object, recordId, noun = 'note', canAdd, post, onChanged }: { entry: Said; object: string; recordId: string; noun?: string; canAdd: boolean; post: (note: NoteOut & { parent_id: string }) => Promise<{ not_told?: string[] }>; onChanged: () => void }) {
  const { meta } = useMeta(); const { message, modal } = App.useApp(); const notTold = useNotTold(); const replies = entry.replies ?? []; const resolved = Boolean(entry.resolved_at);
  const [writing, setWriting] = useState(false); const [editing, setEditing] = useState<string | null>(null); const [open, setOpen] = useState(false); const [versions, setVersions] = useState<string | null>(null);
  const shown = resolved && !open ? [] : open || replies.length <= 3 ? replies : replies.slice(-2); const hidden = replies.length - shown.length;
  const send = async (note: NoteOut) => { const r = await post({ ...note, parent_id: entry.id }); setWriting(false); notTold(r.not_told); onChanged(); };
  const amend = async (id: string, note: NoteOut) => { const r = await api<{ not_told?: string[] }>(`/api/activity/${id}`, { method: 'PATCH', json: { rich: note.rich, mentions: note.mentions } }); setEditing(null); notTold(r.not_told); onChanged(); };
  const remove = (r: Said) => modal.confirm({ title: 'Delete this reply?', content: 'It leaves this record for everybody.', okText: 'Delete reply', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/activity/${r.id}`, { method: 'DELETE' }); onChanged(); } catch (e) { void message.error(errorText(e)); } } });
  return (
    <>
      {resolved && <div className="at-resolved"><Status tone="good">Resolved</Status><span className="at-by">{entry.resolved_by_name}, {fromNow(entry.resolved_at!)}</span></div>}
      {hidden > 0 && <button type="button" className="at-group at-replies" aria-expanded={open} onClick={() => setOpen(true)}>{resolved ? `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}` : `${hidden} earlier ${hidden === 1 ? 'reply' : 'replies'}`}<Icon name="down" size={12} /></button>}
      {shown.length > 0 && (
        <ol className="at-thread">{shown.map((r) => (
          <li key={r.id}>
            {editing === r.id ? <NoteEditor object={object} id={recordId} word="Reply" okText="Save reply" start={((r.meta ?? {}) as Marks).rich ?? textToHtml(r.body ?? '')} onSave={(note) => amend(r.id, note)} onCancel={() => setEditing(null)} /> : <Words of={r} />}
            <Files of={r} />
            <div className="at-talk"><span className="at-by">{r.user_name ?? 'System'}, <time dateTime={r.occurred_at} title={formatDateTime(r.occurred_at)}>{fromNow(r.occurred_at)}</time></span><Edited of={r} onOpen={() => setVersions(r.id)} /><Reactions of={r} canAdd={canAdd} onChanged={onChanged} />
              {canAdd && r.user_id === meta.user.id && editing !== r.id && <Dropdown trigger={['click']} menu={{ items: [{ key: 'edit', label: 'Edit', onClick: () => setEditing(r.id) }, { key: 'delete', label: 'Delete', danger: true, onClick: () => remove(r) }] }}><Button type="text" size="small" aria-label="More about this reply" icon={<Icon name="more" />} /></Dropdown>}</div>
          </li>
        ))}</ol>
      )}
      {(canAdd || Object.keys(((entry.meta ?? {}) as Marks).reactions ?? {}).length > 0) && <div className="at-talk"><Reactions of={entry} canAdd={canAdd} onChanged={onChanged} />{canAdd && !resolved && !writing && <Button size="small" type="text" className="at-react" onClick={() => setWriting(true)}>Reply</Button>}</div>}
      {writing && <NoteEditor object={object} id={recordId} word="Reply" okText="Reply" attach onSave={send} onCancel={() => setWriting(false)} />}
      {versions && <Versions id={versions} noun={versions === entry.id ? noun : 'reply'} onClose={() => setVersions(null)} />}
    </>
  );
}

/** "Edited", which opens what it said before. */
export function Edited({ of, onOpen }: { of: Said; onOpen: () => void }) { return of.edited_at ? <Button size="small" type="link" className="at-edited" onClick={onOpen}>Edited</Button> : null; }
/** Resolves a note, or opens it again. */
export async function resolveNote(id: string, resolved: boolean): Promise<void> { await act('resolve_note', { entry_id: id, resolved }); }
