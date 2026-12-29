// Who has access, as Drive and Box show it: add people, roles, and teams with a level; what flows down from folders; a
// folder limited to the people named; access requests; ownership; and links for people outside.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Skeleton, Switch } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Fold, Folds, Nothing } from '../../../ui/Page';
import { Icon } from '../../../ui/Icon';
import { UserInput } from '../../../platform/FieldInput';
import { act, errorText, type Level } from '../api';
import { FILE_LEVELS, FOLDER_LEVELS, LEVEL_MEANS, levelName } from './levels';
import { count, documentsKey, useOverview, useRefreshDocuments } from './data';

export interface ShareTarget { type: 'file' | 'folder'; id: string; name: string }
type WhoType = 'user' | 'role' | 'team' | 'agency';
interface Entry { who_type: WhoType; who_id: string; level: Level; name: string | null; folder?: string }
interface Access {
  name: string; level: Level; may_share: boolean; owner: { id: string; name: string } | null; restricted: boolean; about_member: boolean; direct: Entry[]; inherited: Entry[];
  links: Array<{ id: string; kind: 'view' | 'request'; title: string | null; expires_at: string; no_download: boolean; watermark: boolean; has_password: boolean; opens: number; uploads: number; audience: 'anyone' | 'invited'; guests: Array<{ email: string; opens: number; last_opened_at: string | null }> }>;
  requests: Array<{ id: string; name: string; note: string | null }>;
  also: string[];
}

export function ShareDialog({ target, onClose, onMove }: { target: ShareTarget; onClose: () => void; onMove?: () => void }) {
  const { message, modal } = App.useApp();
  const { can } = useMeta();
  const overview = useOverview();
  const client = useQueryClient();
  const refresh = useRefreshDocuments();
  const key = [...documentsKey, 'access', target.type, target.id];
  const q = useQuery({ queryKey: key, queryFn: () => act<Access>('list_item_access', { target_type: target.type, target_id: target.id }) });
  const [who, setWho] = useState<WhoType>('user');
  const [whoId, setWhoId] = useState<string | undefined>(undefined);
  const [level, setLevel] = useState<Level>('viewer');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<'view' | 'request' | 'invite' | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [form] = Form.useForm<{ emails?: string[]; days: number; password?: string; no_download?: boolean; watermark?: boolean; title?: string }>();
  const at = { target_type: target.type, target_id: target.id };

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true); setProblem(null);
    try { await work(); if (done) void message.success(done); await client.invalidateQueries({ queryKey: key }); await refresh(); return true; }
    catch (error) { setProblem(errorText(error)); return false; }
    finally { setBusy(false); }
  };
  const share = (entry: { who_type: WhoType; who_id: string }, next: Level | null, done: string) => run(() => act('share_document_item', { ...at, who_type: entry.who_type, who_id: entry.who_type === 'agency' ? '' : entry.who_id, level: next }), done);
  const data = q.data;
  const levels = target.type === 'folder' ? FOLDER_LEVELS : FILE_LEVELS;
  const library = overview.data?.library;
  const makeLink = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    if (link === 'invite') {
      const ok = await run(() => act('invite_to_document', { document_id: target.id, emails: values.emails, days: values.days, no_download: values.no_download, watermark: values.watermark }), 'Invitations sent');
      if (ok) { setLink(null); form.resetFields(); }
      return;
    }
    await run(async () => {
      const made = await act<{ path: string }>(link === 'view' ? 'create_document_link' : 'create_upload_link', link === 'view'
        ? { document_id: target.id, days: values.days, password: values.password || undefined, no_download: values.no_download, watermark: values.watermark }
        : { ...at, days: values.days, title: values.title });
      setMade(`${window.location.origin}${made.path}`);
    });
  };

  const row = (e: Entry, inherited: boolean) => (
    <li key={`${e.who_type}-${e.who_id}-${e.folder ?? ''}`}>
      <Icon name={e.who_type === 'user' ? 'person' : 'group'} />
      <span><b>{e.name ?? 'Unknown'}</b>{e.folder && <small>From {e.folder}</small>}</span>
      {inherited || !data?.may_share ? <span className="l-quiet">{levelName(e.level)}</span> : (
        <>
          <Select value={e.level} options={levels} onChange={(next) => void share(e, next, 'Access changed')} aria-label={`Access for ${e.name}`} className="dx-level-pick" popupMatchSelectWidth={false} />
          <Button type="text" icon={<Icon name="close" />} aria-label={`Remove ${e.name}`} onClick={() => void share(e, null, 'Access removed')} />
        </>
      )}
    </li>
  );

  const choices = who === 'role' ? overview.data?.roles ?? [] : overview.data?.teams ?? [];
  return (
    <Modal open title={link === 'invite' ? `Invite people to ${target.name}` : link === 'view' ? `Link to ${target.name}` : link === 'request' ? `Request files for ${target.name}` : `Share ${target.name}`} width={640} className="dx-dialog" onCancel={onClose} footer={null} destroyOnHidden>
      {q.isLoading ? <Skeleton active /> : q.error || !data ? <Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : (
        <div className="l-grid l-g12">
          {problem && <p className="dx-problem" role="alert">{problem}</p>}
          {/* One thing at a time: while a link is made, the dialog holds only that. */}
          {!link && (<>
          {data.requests.map((r) => (
            <div key={r.id} className="dx-asking">
              <span><b>{r.name}</b> asks for access{r.note ? `: ${r.note}` : ''}</span>
              <Button loading={busy} onClick={() => void run(() => act('answer_access_request', { request_id: r.id, level: null }), 'Request declined')}>Decline</Button>
              <Button loading={busy} onClick={() => void run(() => act('answer_access_request', { request_id: r.id, level: 'viewer' }), 'Access given')}>Give viewer access</Button>
            </div>
          ))}
          {data.may_share && (
            <div className="dx-share-add">
              <Select value={who} onChange={(v) => { setWho(v); setWhoId(undefined); }} aria-label="Share with" options={[{ value: 'user', label: 'Person' }, { value: 'role', label: 'Role' }, { value: 'team', label: 'Team' }, { value: 'agency', label: 'Everyone' }]} />
              {who === 'user' ? <UserInput value={whoId} onChange={(v) => setWhoId(v as string | undefined)} placeholder="Name" aria-label="Name" /> : who === 'agency' ? <span className="l-quiet">Everyone in the agency</span>
                : <Select value={whoId} onChange={setWhoId} placeholder="Select" options={choices.map((c) => ({ value: c.id, label: c.name }))} showSearch={choices.length > 7 ? { optionFilterProp: 'label' } : false} aria-label={who === 'role' ? 'Role' : 'Team'} />}
              <Select value={level} onChange={setLevel} options={levels} aria-label="Access" popupMatchSelectWidth={false} />
              <Button type="primary" loading={busy} disabled={who !== 'agency' && !whoId} onClick={() => void share({ who_type: who, who_id: whoId ?? '' }, level, 'Shared').then((ok) => { if (ok) setWhoId(undefined); })}>Share</Button>
            </div>
          )}
          {data.also.map((words) => <p key={words} className="dx-also">{words}{onMove && <> <Button type="link" size="small" className="dx-inline" onClick={onMove}>Move the file elsewhere</Button></>}</p>)}
          <ul className="dx-people l-list l-grid l-g4">
            {data.owner && <li><Icon name="person" /><span><b>{data.owner.name}</b></span><span className="l-quiet">Owner</span></li>}
            {data.direct.map((e) => row(e, false))}
            {data.inherited.map((e) => row(e, true))}
          </ul>
          {target.type === 'folder' && data.may_share && (
            <label className="l-mid l-flex l-g8"><Switch checked={data.restricted} loading={busy} onChange={(restricted) => void run(() => act('limit_folder_access', { folder_id: target.id, restricted }), restricted ? 'Folder access restricted' : 'Access restriction removed')} /> Limit to the people listed</label>
          )}
          {target.type === 'folder' && <Notices id={target.id} />}
          {data.may_share && (
            <Folds>
              <Fold title="What each level allows"><dl className="dx-means l-grid l-g6 l-m0">{levels.map((l) => <div key={l.value}><dt>{l.label}</dt><dd>{LEVEL_MEANS[l.value]}</dd></div>)}</dl></Fold>
              <Fold title="Links" summary={data.links.length ? count(data.links.length, 'active link') : 'None'} open={data.links.length > 0}>
                <ul className="dx-people l-list l-grid l-g4">
                  {data.links.map((l) => (
                    <li key={l.id}><Icon name="link" /><span><b>{l.kind === 'request' ? `Upload: ${l.title}` : l.audience === 'invited' ? l.guests.map((g) => g.email).join(', ') : 'Anyone with the link'}</b><small>Ends {formatDate(l.expires_at)} · {l.kind === 'view' ? count(l.opens, 'open') : count(l.uploads, 'upload')}{l.has_password ? ' · Password' : ''}{l.watermark ? ' · Watermark' : ''}{l.no_download ? ' · No download' : ''}</small>{l.audience === 'invited' && l.guests.length > 1 && l.guests.some((g) => g.opens) && <small>Opened by {l.guests.filter((g) => g.opens).map((g) => g.email).join(', ')}</small>}</span>
                      <Button onClick={() => modal.confirm({ title: 'Turn off this link?', content: 'The link stops working for everyone who has it.', okText: 'Turn off link', onOk: () => run(() => act('revoke_document_link', { link_id: l.id }), 'Link turned off') })}>Turn off</Button></li>
                  ))}
                </ul>
                {target.type === 'file' && library?.guest_links && !data.about_member && <Button onClick={() => { setMade(null); setLink('invite'); }}>Invite by email</Button>}
                {target.type === 'file' && library?.public_links && !library.share_domains.length && !data.about_member && <Button onClick={() => { setMade(null); setLink('view'); }}>Make a link for anyone</Button>}
                {target.type === 'folder' && library?.upload_links && can('document.create') && <Button onClick={() => { setMade(null); setLink('request'); }}>Request files</Button>}
              </Fold>
              {target.type === 'file' && data.owner && (
                <Fold title="Transfer ownership">
                  <UserInput placeholder="New owner" aria-label="New owner" onChange={(v) => { const id = v as string | undefined; if (id) modal.confirm({ title: 'Transfer ownership?', content: 'The new owner manages this document. You keep editor access.', okText: 'Transfer ownership', onOk: () => run(() => act('transfer_document_ownership', { document_id: target.id, user_id: id }), 'Ownership transferred') }); }} />
                </Fold>
              )}
            </Folds>
          )}
          </>)}
          {link && (
            <div className="dx-link-form">
              {made ? (
                <>
                  <p>Copy the link now. It is not shown again.</p>
                  <Input readOnly value={made} aria-label="Link" onFocus={(e) => e.target.select()} />
                  <div className="dx-row-end l-mt12"><Button onClick={() => { setLink(null); setMade(null); }}>Done</Button><Button type="primary" onClick={() => void navigator.clipboard.writeText(made).then(() => message.success('Link copied'))}>Copy link</Button></div>
                </>
              ) : (
                <Form form={form} layout="vertical" initialValues={{ days: 14 }}>
                  {link === 'invite' && <Form.Item name="emails" label="Email" extra={library?.share_domains.length ? `Addresses at ${library.share_domains.join(', ')}` : undefined} rules={[{ required: true, message: 'Email is required.' }]}><Select mode="tags" tokenSeparators={[',', ';', ' ']} open={false} suffixIcon={null} /></Form.Item>}
                  {link === 'request' && <Form.Item name="title" label="Requested document" rules={[{ required: true, whitespace: true, message: 'Requested document is required.' }]}><Input maxLength={120} /></Form.Item>}
                  <Form.Item name="days" label="Expires after (days)" rules={[{ required: true, message: 'Number of days is required.' }]}><InputNumber min={1} max={link === 'request' ? 90 : 365} /></Form.Item>
                  {link !== 'request' && (
                    <>
                      {link === 'view' && <Form.Item name="password" label="Password" rules={[{ min: 8, message: 'Password needs at least 8 characters.' }]}><Input.Password autoComplete="new-password" /></Form.Item>}
                      <Form.Item name="no_download" valuePropName="checked" noStyle><Checkbox>No download</Checkbox></Form.Item>
                      <Form.Item name="watermark" valuePropName="checked" noStyle><Checkbox>Watermark</Checkbox></Form.Item>
                    </>
                  )}
                  <div className="dx-row-end l-mt12"><Button onClick={() => setLink(null)}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void makeLink()}>{link === 'invite' ? 'Send invitation' : 'Make link'}</Button></div>
                </Form>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

const EVENTS = [{ value: 'view', label: 'Opened' }, { value: 'download', label: 'Downloaded' }, { value: 'upload', label: 'Added' }, { value: 'comment', label: 'Commented on' }, { value: 'share', label: 'Shared' }];
/** What this person hears about the folder. It is theirs alone and changes nothing for others. */
function Notices({ id }: { id: string }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const key = [...documentsKey, 'notices', id];
  const q = useQuery({ queryKey: key, queryFn: () => act<{ events: string[] }>('read_folder_notices', { folder_id: id }) });
  const [busy, setBusy] = useState(false);
  const save = async (events: string[]) => {
    setBusy(true);
    try { await act('set_folder_notices', { folder_id: id, events }); await client.invalidateQueries({ queryKey: key }); }
    catch (error) { void message.error(errorText(error)); }
    finally { setBusy(false); }
  };
  if (!q.data) return null;
  return <fieldset className="dx-notices"><legend>Notify me when a document here is</legend><Checkbox.Group disabled={busy} value={q.data.events} options={EVENTS} onChange={(v) => void save(v as string[])} /></fieldset>;
}

/** A request opened from its notification. */
export function RequestDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { message } = App.useApp();
  const q = useQuery({ queryKey: [...documentsKey, 'request', id], queryFn: () => act<{ name: string; item_name: string; note: string | null; status: string }>('read_access_request', { request_id: id }) });
  const [level, setLevel] = useState<Level>('viewer');
  const answer = (next: Level | null) => act('answer_access_request', { request_id: id, level: next }).then(() => { void message.success(next ? 'Access given' : 'Request declined'); onClose(); }, (e: unknown) => void message.error(errorText(e)));
  const open = q.data?.status === 'pending';
  return (
    <Modal open title="Access request" onCancel={onClose} destroyOnHidden footer={open ? [<Button key="no" onClick={() => void answer(null)}>Decline</Button>, <Button key="yes" type="primary" onClick={() => void answer(level)}>Give access</Button>] : [<Button key="x" onClick={onClose}>Close</Button>]}>
      {q.isLoading ? <Skeleton active /> : q.error || !q.data ? <p>{errorText(q.error)}</p> : (
        <>
          <p><b>{q.data.name}</b> asks for access to <b>{q.data.item_name}</b>{q.data.note ? `: ${q.data.note}` : '.'}</p>
          {open ? <Select className="ss-full" value={level} onChange={setLevel} options={FILE_LEVELS} aria-label="Access" /> : <p>Already answered.</p>}
        </>
      )}
    </Modal>
  );
}
