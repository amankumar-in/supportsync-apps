// Comments on a file: replies, mentions, and resolve, as in Drive.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../../lib/format';
import { UserInput } from '../../../platform/FieldInput';
import { act, errorText } from '../api';
import { documentsKey } from './data';

interface Comment { id: string; parent_id: string | null; words: string; by_name: string; created_at: string; resolved_at: string | null }

export function Comments({ id, editable }: { id: string; editable: boolean }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const key = [...documentsKey, 'comments', id];
  const q = useQuery({ queryKey: key, queryFn: () => act<Comment[]>('list_document_comments', { object: 'document', record_id: id }) });
  const [body, setBody] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (name: string, input: Record<string, unknown>) => {
    setBusy(true);
    try { await act(name, { object: 'document', record_id: id, ...input }); await client.invalidateQueries({ queryKey: key }); return true; }
    catch (error) { void message.error(errorText(error)); return false; }
    finally { setBusy(false); }
  };
  const post = () => run('comment_on_document', { words: body.trim(), reply_to: replyTo, mentions }).then((ok) => { if (ok) { setBody(''); setMentions([]); setReplyTo(null); } });
  if (q.isLoading) return <Skeleton active />;
  if (q.error) return <p role="alert">{errorText(q.error)}</p>;
  const all = q.data ?? [];
  const one = (c: Comment) => (
    <div className="dx-comment">
      <b>{c.by_name}</b> <small>{formatDateTime(c.created_at)}</small>
      <p>{c.words}</p>
    </div>
  );
  return (
    <div className="dx-comments l-grid l-g16">
      {!all.length && <p className="dx-quiet">No comments</p>}
      {all.filter((c) => !c.parent_id).map((c) => (
        <section key={c.id} className={c.resolved_at ? 'is-resolved' : undefined}>
          {one(c)}
          <div className="dx-replies">{all.filter((r) => r.parent_id === c.id).map((r) => <div key={r.id}>{one(r)}</div>)}</div>
          {editable && (
            <span>
              {!c.resolved_at && <Button type="link" size="small" onClick={() => setReplyTo(c.id)}>Reply</Button>}
              <Button type="link" size="small" loading={busy} onClick={() => void run('resolve_comment', { id: c.id, resolved: !c.resolved_at })}>{c.resolved_at ? 'Reopen' : 'Resolve'}</Button>
            </span>
          )}
        </section>
      ))}
      {editable && (
        <div className="dx-comment-new l-grid l-g8 l-left">
          {replyTo && <span className="dx-quiet">Replying <Button type="link" size="small" onClick={() => setReplyTo(null)}>Cancel reply</Button></span>}
          <Input.TextArea value={body} onChange={(e) => setBody(e.target.value)} autoSize={{ minRows: 2, maxRows: 6 }} maxLength={4000} placeholder={replyTo ? 'Reply' : 'Comment'} aria-label={replyTo ? 'Reply' : 'Comment'} />
          <UserInput multiple value={mentions} onChange={(v) => setMentions((v as string[] | null) ?? [])} placeholder="Mention" />
          <Button loading={busy} disabled={!body.trim()} onClick={() => void post()}>{replyTo ? 'Post reply' : 'Post comment'}</Button>
        </div>
      )}
    </div>
  );
}
