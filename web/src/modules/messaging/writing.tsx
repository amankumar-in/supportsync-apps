// What the reply box and the compose window share: copies, files, drafts that save themselves, sending later and taking a message back.
// Precedents: Gmail (undo, schedule, autosave), Front (shared drafts).
import { findRecords } from '../../lib/lookup';
import type { JSONContent } from '@tiptap/core';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Dropdown, Modal, Select, Spin, Tag, Upload, Input } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { LookupInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { act } from '../cards/data';
import { type Attachment, type Channel, type Copy, errorText, firstReason, fileSize, type Purpose, type SendResult, uploadFile, useRefreshMessaging, useBootstrap } from './data';

/** What a draft holds: everything the screen needs to go on where the person stopped. */
export interface Words {
  channel?: Channel | null; body?: string; doc?: JSONContent | null; subject?: string | null; cc?: Copy[]; bcc?: Copy[]; files?: Attachment[]; purpose?: Purpose; templateId?: string | null;
  /** Only a new message. */ to?: { object: string; id: string; name: string } | null; address?: string; queueId?: string | null; category?: string | null; priority?: string; sensitive?: boolean; topic?: string;
}
export interface Draft { id: string; version: number; shared: boolean; content: Words }

// ---------- Copies ----------
const keyOf = (c: Copy) => (c.userId ? `user:${c.userId}` : c.object && c.id ? `${c.object}:${c.id}` : `address:${c.address}`);
/** People who get a copy: records, colleagues, or an address that is on file. Each one is checked by the sending rules. */
export function CopyField({ label, value, onChange, autoFocus }: { label: string; value: Copy[]; onChange: (v: Copy[]) => void; autoFocus?: boolean }) {
  const { meta, can, personName } = useMeta(); const { data: boot } = useBootstrap(); const [term, setTerm] = useState(''); const q = term.trim();
  const orgs = useQuery({ queryKey: ['messaging', 'copy-organizations', q], enabled: q.length > 1 && can('organization.view'), staleTime: 15_000, queryFn: () => findRecords('organization', { q, limit: 6 }) });
  // A team inbox stands for the people in it, so a group is written to by one choice.
  const teams = q.length > 1 ? (boot?.queues ?? []).filter((x) => x.active !== false && x.member_ids?.length && x.name.toLowerCase().includes(q.toLowerCase())) : [];
  const { data, isFetching } = useQuery({ queryKey: ['messaging', 'people', q], enabled: q.length > 1, staleTime: 15_000, queryFn: () => api<{ groups: Array<{ object: string; label: string; results: Array<{ id: string; name: string }> }> }>(`/api/messaging/people?q=${encodeURIComponent(q)}`) });
  const staff = q.length > 1 ? meta.people.filter((p) => p.status === 'active' && p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  const typed = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q) ? q : null;
  const options = [
    ...(typed ? [{ label: 'Address', options: [{ value: `address:${typed}`, label: typed }] }] : []),
    ...(staff.length ? [{ label: 'Staff', options: staff.map((p) => ({ value: `user:${p.id}`, label: p.name })) }] : []),
    ...(q.length > 1 ? data?.groups ?? [] : []).map((g) => ({ label: g.label, options: g.results.map((r) => ({ value: `${g.object}:${r.id}`, label: r.name })) })),
    ...(q.length > 1 && orgs.data?.options.length ? [{ label: 'Organizations', options: orgs.data.options.map((o) => ({ value: `organization:${o.id}`, label: o.name })) }] : []),
    ...(teams.length ? [{ label: 'Groups', options: teams.map((x) => ({ value: `team:${x.id}`, label: `Everyone in ${x.name}` })) }] : []),
  ];
  const expand = (v: { value: string; label?: React.ReactNode }): Copy[] => (v.value.startsWith('team:')
    ? (boot?.queues.find((x) => `team:${x.id}` === v.value)?.member_ids ?? []).map((id) => ({ userId: id, name: personName(id) }))
    : [read(v)]);
  const read = (v: { value: string; label?: React.ReactNode }): Copy => { const had = value.find((c) => keyOf(c) === v.value); if (had) return had; const at = v.value.indexOf(':'); const kind = v.value.slice(0, at); const id = v.value.slice(at + 1); const name = String(v.label ?? id); return kind === 'address' ? { address: id, name: id } : kind === 'user' ? { userId: id, name } : { object: kind, id, name }; };
  return (
    <div className="msg-copy-row"><span className="msg-compose-label">{label}</span>
      <Select mode="multiple" labelInValue variant="borderless" className="ss-full" autoFocus={autoFocus} aria-label={label} suffix={null} placeholder="Name or email" value={value.map((c) => ({ value: keyOf(c), label: c.name ?? c.address }))} options={options}
        showSearch={{ filterOption: false, onSearch: setTerm, searchValue: term }} notFoundContent={q.length < 2 ? null : isFetching ? <Spin size="small" /> : 'No results'}
        onChange={(next: Array<{ value: string; label?: React.ReactNode }>) => { setTerm(''); const all = next.flatMap(expand); onChange(all.filter((c, i) => all.findIndex((o) => keyOf(o) === keyOf(c)) === i)); }} onBlur={() => { if (typed && !value.some((c) => c.address === typed)) onChange([...value, { address: typed, name: typed }]); setTerm(''); }} />
    </div>
  );
}

// ---------- Files ----------
export function useFiles(threadId: string | null, start: Attachment[] = []) {
  const { message } = App.useApp(); const [files, setFiles] = useState<Attachment[]>(start); const [checked, setChecked] = useState(false); const [busy, setBusy] = useState(0);
  const run = async (work: () => Promise<Attachment>) => { setBusy((n) => n + 1); try { const a = await work(); setFiles((f) => [...f, a]); setChecked(false); return a; } catch (e) { void message.error(errorText(e, 'Could not attach the file.')); return null; } finally { setBusy((n) => n - 1); } };
  return { files, setFiles, checked, setChecked, busy: busy > 0, add: (list: File[]) => { for (const f of list) void run(() => uploadFile(f, 'conversation', threadId)); }, picture: (f: File) => run(() => uploadFile(f, 'conversation', threadId)), addDocument: (id: string) => run(() => act<Attachment>('attach_document_to_message', { document_id: id, thread_id: threadId })) };
}
type Files = ReturnType<typeof useFiles>;
export function AttachButton({ files, word }: { files: Files; word?: boolean }) {
  const { can } = useMeta(); const [pick, setPick] = useState(false); const [doc, setDoc] = useState<string | null>(null); const input = useRef<HTMLSpanElement>(null);
  const button = <Button size="small" type="text" loading={files.busy} icon={<Icon name="attach" />} aria-label="Attach file">{word && <span className="pg-word">Attach</span>}</Button>;
  const upload = <Upload showUploadList={false} multiple beforeUpload={(f) => { files.add([f]); return false; }}>{can('document.view') ? <span ref={input} hidden /> : button}</Upload>;
  if (!can('document.view')) return upload;
  return (
    <>
      {upload}
      <Dropdown trigger={['click']} menu={{ items: [{ key: 'computer', label: 'From this device', icon: <Icon name="upload" /> }, { key: 'documents', label: 'From Documents', icon: <Icon name="documents" /> }], onClick: ({ key }) => { if (key === 'documents') { setDoc(null); setPick(true); } else input.current?.closest('.ant-upload')?.querySelector('input')?.click(); } }}>{button}</Dropdown>
      <Modal title="Attach from Documents" open={pick} width={480} onCancel={() => setPick(false)} okText="Attach" okButtonProps={{ disabled: !doc }} onOk={() => { setPick(false); void files.addDocument(doc!); }} destroyOnHidden>
        <LookupInput object="document" value={doc ?? undefined} onChange={(v) => setDoc((v as string | null) ?? null)} placeholder="Search documents" />
      </Modal>
    </>
  );
}
/** The files of a message being written. An email about a member asks whether somebody looked at them. */
export function FileChips({ files, ask, inWords = [] }: { files: Files; ask: boolean; /** Files that stand as pictures in the words. */ inWords?: string[] }) {
  if (!files.files.length) return null; const beside = files.files.filter((f) => !inWords.includes(f.id));
  return (
    <div className="msg-file-row">
      <div className="l-flex l-wrap l-g4">{beside.map((f) => <Tag key={f.id} closable onClose={() => files.setFiles((x) => x.filter((y) => y.id !== f.id))} icon={<Icon name="attach" size={12} />}>{f.name} {fileSize(f.size)}</Tag>)}</div>
      {ask && <Checkbox checked={files.checked} onChange={(e) => files.setChecked(e.target.checked)}>{inWords.length ? 'These files and pictures' : 'These files'} hold no health or identity details</Checkbox>}
    </div>
  );
}
/** "See the attached plan", and nothing is attached. */
export const forgotFile = (words: string, files: Attachment[]) => !files.length && /\b(attach(ed|ment|ments|ing)?|enclosed|adjunt[oa]s?)\b/i.test(words);

// ---------- Drafts ----------
export type SaveState = 'none' | 'saving' | 'saved' | 'changed' | 'failed';
/** Saves what is written about a second after the last key, and the rest when the window closes. */
export function useDraft({ threadId, content, empty, on, start }: { threadId: string | null; content: Words; empty: boolean; on: boolean; start?: Draft | null }) {
  const [draft, setDraft] = useState<{ id: string; version: number; shared: boolean } | null>(start ? { id: start.id, version: start.version, shared: start.shared } : null); const [state, setState] = useState<SaveState>(start ? 'saved' : 'none');
  const words = JSON.stringify(content); const now = useRef({ draft, words, empty, on, threadId }); const saved = useRef(start ? words : ''); const line = useRef<Promise<unknown>>(Promise.resolve()); const timer = useRef<ReturnType<typeof setTimeout> | null>(null); const stopped = useRef(false);
  useEffect(() => { now.current = { ...now.current, words, empty, on, threadId }; });
  const put = useCallback((d: typeof draft) => { now.current.draft = d; setDraft(d); }, []);
  const save = useCallback((shared?: boolean) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    line.current = line.current.then(async () => {
      const at = now.current; if (stopped.current || !at.on) return;
      if (at.empty) { if (at.draft) { const { id } = at.draft; put(null); saved.current = ''; setState('none'); await act('delete_message_draft', { id }).catch((e: unknown) => { if (!(e instanceof ApiError && e.status === 404)) setState('failed'); }); } return; }
      if (at.words === saved.current && shared === undefined) return;
      setState('saving');
      try { const r = await act<{ id: string; version: number; shared: boolean }>('save_message_draft', { id: at.draft?.id ?? null, thread_id: at.threadId, content: JSON.parse(at.words), version: at.draft?.version ?? null, ...(shared === undefined ? {} : { shared }) }); saved.current = at.words; put({ id: r.id, version: r.version, shared: r.shared }); setState('saved'); }
      catch (e) { setState(e instanceof ApiError && e.status === 409 ? 'changed' : 'failed'); }
    });
    return line.current;
  }, [put]);
  useEffect(() => { if (!on || state === 'changed' || words === saved.current) return undefined; timer.current = setTimeout(() => void save(), 1000); return () => { if (timer.current) clearTimeout(timer.current); }; }, [words, empty, on, save]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (timer.current) void save(); }, [save]);
  return {
    draft, state,
    /** The draft that goes with the message: whatever is on its way to the server arrives first. */
    settle: async () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } await line.current; return now.current.draft?.id ?? null; },
    /** The message went: the server has removed the draft. */
    done: () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } saved.current = JSON.stringify({}); put(null); setState('none'); },
    take: (d: Draft) => { saved.current = ''; put({ id: d.id, version: d.version, shared: d.shared }); setState('saved'); },
    share: (shared: boolean) => save(shared), flush: () => save(),
    discard: async () => { stopped.current = true; await line.current; const d = now.current.draft; if (d) { put(null); await act('delete_message_draft', { id: d.id }); } stopped.current = false; saved.current = ''; setState('none'); },
  };
}
export function DraftState({ state, shared, onNewest }: { state: SaveState; shared?: boolean; onNewest?: () => void }) {
  if (state === 'none') return null;
  if (state === 'changed') return <span className="msg-draft-state l-faint l-small is-late">Changed by a teammate{onNewest && <Button type="link" size="small" onClick={onNewest}>Show newest</Button>}</span>;
  return <span className={`msg-draft-state l-faint l-small${state === 'failed' ? ' is-late' : ''}`} role="status">{state === 'failed' ? 'Draft not saved' : state === 'saving' ? 'Saving' : shared ? 'Shared draft saved' : 'Draft saved'}</span>;
}

// ---------- After sending ----------
/** Says what happened, with Undo while the message has not left. */
export function useAfterSend(onTakenBack?: (threadId: string) => void) {
  const { message, notification } = App.useApp(); const refresh = useRefreshMessaging();
  return useMemo(() => {
    const undo = async (id: string) => {
      message.destroy(`sent-${id}`);
      try {
        const r = await act<{ threadId: string; content: Words & { attachments?: Attachment[] } }>('take_back_message', { message_id: id }); const { attachments, ...rest } = r.content;
        await act('save_message_draft', { thread_id: r.threadId, content: { ...rest, files: attachments ?? [] } }); await refresh(); void message.success('Send canceled. Your message is back in the draft.'); onTakenBack?.(r.threadId);
      } catch (e) { void message.error(errorText(e)); }
    };
    const call = async (id: string, key: string) => { try { await act('call_instead_of_message', { message_id: id, not_told: true }); notification.destroy(key); await refresh(); void message.success('Call task created'); } catch (e) { void message.error(errorText(e)); } };
    return (r: SendResult, channel: Channel) => {
      const id = r.message?.id; const seconds = r.undoUntil ? Math.max(1, Math.round((new Date(r.undoUntil).getTime() - Date.now()) / 1000)) : 0;
      if (r.outcome === 'held') notification.info({ title: 'Waiting to send', description: r.sendAt ? `This will be sent at ${zoned(r.sendAt).format('h:mm A [on] ddd, MMM D')}.${r.reasons[0] ? ` ${r.reasons[0]}` : ''}` : r.reasons[0] });
      else if (id && seconds) void message.open({ key: `sent-${id}`, type: 'success', duration: Math.min(30, seconds), content: <>{r.simulated ? 'Simulated · Nothing sent' : 'Sent'}<Button type="link" size="small" onClick={() => void undo(id)}>Undo</Button></> });
      else void message.success(channel === 'note' ? 'Note added' : r.simulated ? 'Simulated · Nothing sent' : 'Sent');
      if (r.prompt?.outcome === 'blocked') notification.warning({ title: 'Secure message saved. Notice not sent', description: firstReason(r.prompt.reasons), duration: 0 });
      // One line and the way on: the reasons are there for whoever asks, and the call is one press.
      if (r.noNotice?.length) { const key = `untold-${id ?? 'x'}`; notification.warning({ key, title: 'Sent. No text or email tells the member that it waits.', description: <><details className="msg-why"><summary>Why</summary><ul className="msg-reasons">{r.noNotice.map((x) => <li key={x}>{x}</li>)}</ul></details>{id && <Button size="small" onClick={() => void call(id, key)}>Create call task</Button>}</>, duration: 0 }); }
    };
  }, [message, notification, refresh, onTakenBack]);
}

export type SecureChoice = { days: number; password: string } | null;
/** Secure email: the words stay with us, the email carries a link that ends, and the password goes another way. */
export function SecureFields({ value, onChange }: { value: NonNullable<SecureChoice>; onChange: (next: SecureChoice) => void }) {
  return (
    <div className="msg-secure">
      <Select aria-label="Link ends after" value={value.days} onChange={(days) => onChange({ ...value, days })} popupMatchSelectWidth={false} options={[1, 7, 30, 90].map((d) => ({ value: d, label: d === 1 ? 'Ends in 1 day' : `Ends in ${d} days` }))} />
      <Input aria-label="Password for the reader" placeholder="Password for the reader" value={value.password} maxLength={100} autoComplete="off" onChange={(e) => onChange({ ...value, password: e.target.value })} />
      <Button type="link" size="small" onClick={() => onChange(null)}>Not secure</Button>
      <p>The email contains only a link. Tell the reader the password by phone.</p>
    </div>
  );
}
