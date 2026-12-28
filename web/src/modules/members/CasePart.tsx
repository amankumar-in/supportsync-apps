// The parts of a member's open case that used to stand on a page of their own (the workflow, the program's work, the case's details and its actions),
// shown on the member's page. They are the same parts the case registered for its own page, so nothing is built twice.
import { useQueryClient } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { ChangeOwner } from '../../platform/ChangeOwner';
import { RecordDetails } from '../../platform/RecordDetails';
import { RecordForm } from '../../platform/RecordForm';
import { useSendForReview } from '../../platform/SendForReview';
import { PlaceActions } from '../../platform/Places';
import { Band } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Nothing, Panel } from '../../ui/Page';
import { extrasFor } from '../registry';
import { BenefitCard } from '../benefits/BenefitCard';
import { FormHoldsCard } from '../planforms/FormHoldsCard';
import { PlanFormsCard } from '../planforms/PlanFormsCard';
import { AuthorizationCard } from './AuthorizationCard';
import { useCase } from './case';
import { CaseChoice } from './CaseChoice';
import { CaseFacts } from './CaseOverview';
import { CaseWork } from '../programs/case/CaseWork';
import '../../styles/member-papers.css';

export function CasePart({ member, part }: { member: RecordRow; part: 'workflow' | 'program' | 'details' | 'authorization' | 'forms' }) {
  const { object, can } = useMeta(); const def = object('episode'); const current = useCase(member.id); const id = current.data?.episode?.id; const episode = useRecord('episode', id).data;
  const [params, setParams] = useSearchParams(); const editing = params.get('case-edit') === '1'; const [owner, setOwner] = useState(false);
  const edit = (on: boolean) => { const next = new URLSearchParams(params); if (on) next.set('case-edit', '1'); else next.delete('case-edit'); setParams(next, { replace: true }); };
  const review = useSendForReview('episode', id); const client = useQueryClient();
  if (current.isLoading || (id && !episode)) return <Skeleton active paragraph={{ rows: 4 }} />;
  // The current authorization with what it still covers, and the member's benefit limits: they belong to the person, with or without an open case.
  if (part === 'authorization') return <div className="ov-stack">{can('authorization.view') && <AuthorizationCard memberId={member.id} onChanged={() => void client.invalidateQueries({ queryKey: ['case', member.id] })} />}<BenefitCard memberId={member.id} /></div>;
  if (part === 'forms') return id ? <div className="ov-stack"><PlanFormsCard subject={{ memberId: member.id, episodeId: id }} /><FormHoldsCard episodeId={String(id)} /></div> : <Nothing title="No open case" />;
  if (!def || !episode) return <Panel><Nothing title="No open case. One opens when a referral for this member is accepted." action={can('referral.view') ? <Link to="/referrals"><Button>Referral inbox</Button></Link> : undefined} /></Panel>;
  const parts = extrasFor('episode').map((fn) => fn(episode, def, can));
  const cases = current.data!.cases; const canEdit = can('episode.edit'); const stage = String(episode.stage ?? 'referral');
  if (part === 'program') {
    const closing = stage === 'closing'; const mayClose = canEdit && ['referral', 'outreach', 'enrolled', 'closing'].includes(stage); const close = `/closing/${episode.id}`;
    return (
      <div className="plc-stack">
        {mayClose && !closing && <PlaceActions><Link to={close}><Button icon={<Icon name="flag" />}>Close case</Button></Link></PlaceActions>}
        {cases.length > 1 && <CaseChoice cases={cases} value={String(episode.id)} />}
        {closing && <Band calm={!mayClose} mark={<Icon name="flag" size={24} />} title="This case is being closed" actions={mayClose ? <Link to={close}><Button type="primary">Continue closing</Button></Link> : undefined}>The steps you finished are saved.</Band>}
        <CaseWork episodeId={String(episode.id)} />
      </div>
    );
  }
  if (part !== 'details') return <>{parts.flatMap((p) => p.tabs ?? []).find((t) => t.key === part)?.children ?? <Nothing title="Nothing here for this case" />}</>;
  const sides = parts.filter((p) => p.side);
  return (
    <div className="mpp-cards plc-stack">
      <PlaceActions>
        {parts.map((p, i) => <Fragment key={i}>{p.actions}</Fragment>)}
        {review.items.map((item) => (item && 'label' in item && 'onClick' in item ? <Button key={String(item.key)} onClick={() => (item.onClick as () => void)()}>{item.label}</Button> : null))}
        {canEdit && <Button icon={<Icon name="edit" />} onClick={() => edit(true)}>Edit case</Button>}
      </PlaceActions>
      {cases.length > 1 && <CaseChoice cases={cases} value={String(episode.id)} />}
      <CaseFacts member={member} />
      <RecordDetails def={def} record={episode} canEdit={canEdit} onOwner={() => setOwner(true)} />
      {sides.length > 0 && <Panel>{sides.map((p, i) => <Fragment key={i}>{p.side}</Fragment>)}</Panel>}
      {review.dialog}
      <ChangeOwner def={def} record={episode} open={owner} onClose={() => setOwner(false)} />
      <RecordForm object="episode" open={editing} record={episode} focus={params.get('field')} onClose={() => edit(false)} />
    </div>
  );
}
