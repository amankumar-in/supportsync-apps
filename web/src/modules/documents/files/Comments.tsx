// Comments on a file: replies, mentions, and resolve, as in Drive.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { act, errorText } from '../api';
import { documentsKey } from './data';

interface Comment { id: string; parent_id: string | null; body: string; by_name: string | null; created_at: string; resolved_at: string | null }

export function Comments({ id, editable }: { id: string; editable: boolean }) {
  const { message } = App.useApp();
  const { meta } = useMeta() as unknown as { meta?: { users?: Array<{ id: string; name: string; active?: boolean }> } };
  const users = useMeta().users ?? meta?.users ?? [];
  const client = useQueryClient();
  const key = [...documentsKey, 'comments', id];
  const q = useQuery({ queryKey: key, queryFn: () => act<Comment[]>('list_document_comments', { document_id: id }) });
  const [body, setBody] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (name: string, input: Record<string, unknown>) => {
    setBusy(true);
    try { client.setQueryData(key, await act<Comment[]>(name, { document_id: id, ...input })); return true; }
    catch (error) { void message.error(errorText(error)); return false; }
    finally { setBusy(false); }
  };
  const post = () => run('add_document_comment', { body: body.trim(), parent_id: replyTo, mentions }).then((ok) => { if (ok) { setBody(''); setMentions([]); setReplyTo(null); } });
  if (q.isLoading) return <Skeleton active />;
  if (q.error) return <p role="alert">{errorText(q.error)}</p>;
  const all = q.data ?? [];
  const one = (c: Comment) => (
    <div className="dx-comment">
      <b>{c.by_name ?? 'Unknown'}</b> <small>{formatDateTime(c.created_at)}</small>
      <p>{c.body}</p>
    </div>
  );
  return (
    <div className="dx-comments">
      {!all.length && <p className="dx-quiet">No comments</p>}
      {all.filter((c) => !c.parent_id).map((c) => (
        <section key={c.id} className={c.resolved_at ? 'is-resolved' : undefined}>
          {one(c)}
          <div className="dx-replies">{all.filter((r) => r.parent_id === c.id).map((r) => <div key={r.id}>{one(r)}</div>)}</div>
          {editable && (
            <span>
              <Button type="link" size="small" onClick={() => setReplyTo(c.id)}>Reply</Button>
              <Button type="link" size="small" loading={busy} onClick={() => void run('resolve_document_comment', { comment_id: c.id, resolved: !c.resolved_at })}>{c.resolved_at ? 'Reopen' : 'Resolve'}</Button>
            </span>
          )}
        </section>
      ))}
      {editable && (
        <div className="dx-comment-new">
          {replyTo && <span className="dx-quiet">Replying <Button type="link" size="small" onClick={() => setReplyTo(null)}>Cancel reply</Button></span>}
          <Input.TextArea value={body} onChange={(e) => setBody(e.target.value)} autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} placeholder={replyTo ? 'Reply' : 'Comment'} aria-label={replyTo ? 'Reply' : 'Comment'} />
          <Select mode="multiple" value={mentions} onChange={setMentions} placeholder="Mention" aria-label="Mention" optionFilterProp="label" options={users.filter((u) => u.active !== false).map((u) => ({ value: u.id, label: u.name }))} />
          <Button loading={busy} disabled={!body.trim()} onClick={() => void post()}>{replyTo ? 'Post reply' : 'Post comment'}</Button>
        </div>
      )}
    </div>
  );
}
