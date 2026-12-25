// The parts of a member's open case that used to stand on a page of their own (the workflow, the program's work, the case's details and its actions),
// shown on the member's page. They are the same parts the case registered for its own page, so nothing is built twice.
import { Button, Skeleton } from 'antd';
import { Fragment } from 'react';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { ChangeOwner } from '../../platform/ChangeOwner';
import { RecordDetails } from '../../platform/RecordDetails';
import { RecordForm } from '../../platform/RecordForm';
import { useSendForReview } from '../../platform/SendForReview';
import { Nothing } from '../../ui/Page';
import { extrasFor } from '../registry';
import { useCase } from './case';
import { useState } from 'react';

export function CasePart({ member, part }: { member: RecordRow; part: 'workflow' | 'program' | 'details' }) {
  const { object, can } = useMeta(); const def = object('episode'); const current = useCase(member.id); const id = current.data?.episode?.id; const episode = useRecord('episode', id).data;
  const [params, setParams] = useSearchParams(); const editing = params.get('case-edit') === '1'; const [owner, setOwner] = useState(false);
  const edit = (on: boolean) => { const next = new URLSearchParams(params); if (on) next.set('case-edit', '1'); else next.delete('case-edit'); setParams(next, { replace: true }); };
  const review = useSendForReview('episode', id);
  if (current.isLoading || (id && !episode)) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (!def || !episode) return <Nothing title="No open case" />;
  const parts = extrasFor('episode').map((fn) => fn(episode, def, can));
  if (part !== 'details') return <>{parts.flatMap((p) => p.tabs ?? []).find((t) => t.key === part)?.children ?? <Nothing title="Nothing here for this case" />}</>;
  const canEdit = can('episode.edit');
  return (
    <>
      <div className="cs-case-do">
        {parts.map((p, i) => <Fragment key={i}>{p.actions}</Fragment>)}
        {review.items.map((item) => (item && 'label' in item && 'onClick' in item ? <Button key={String(item.key)} onClick={() => (item.onClick as () => void)()}>{item.label}</Button> : null))}
        {canEdit && <Button onClick={() => edit(true)}>Edit case</Button>}
      </div>
      <RecordDetails def={def} record={episode} canEdit={canEdit} onOwner={() => setOwner(true)} />
      {parts.map((p, i) => <Fragment key={i}>{p.side}</Fragment>)}
      {review.dialog}
      <ChangeOwner def={def} record={episode} open={owner} onClose={() => setOwner(false)} />
      <RecordForm object="episode" open={editing} record={episode} focus={params.get('field')} onClose={() => edit(false)} />
    </>
  );
}
