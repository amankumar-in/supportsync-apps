// One stored check in a side panel: the answer, a way to ask again, and the member's other checks.
import { App, Button, Drawer, Skeleton } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { Fold, Folds, Nothing } from '../../ui/Page';
import { recheck, useCheck, useEligibilityRefresh } from './data';
import { ManualCheckForm } from './ManualCheckForm';
import { CompareChecks } from './Questions';
import { MemberTimeline } from './MemberTimeline';
import { ResultCard } from './ResultCard';
import { errorText } from './shared';

export function CheckDrawer({ checkId, onClose, onOpenCheck }: { checkId: string | null; onClose: () => void; onOpenCheck: (id: string) => void }) {
  const { message } = App.useApp(); const refresh = useEligibilityRefresh(); const { data, isLoading, error, refetch } = useCheck(checkId); const [busy, setBusy] = useState(false); const [fixing, setFixing] = useState(false); const status = error instanceof ApiError ? error.status : 0;
  const again = async () => { if (!checkId) return; setBusy(true); try { const r = await recheck(checkId); refresh(); onOpenCheck(r.check.id); } catch (e) { message.error(errorText(e, 'The check did not run.')); } finally { setBusy(false); } };
  return (
    <><Drawer open={Boolean(checkId) && !fixing} onClose={onClose} size={960} title={data?.check.number ? `Eligibility check ${data.check.number}` : 'Eligibility check'} destroyOnHidden>
      {isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : error || !data ? <Nothing title={status === 403 ? 'Your role cannot see this check' : status === 404 ? 'This check was not found' : 'This check could not be loaded'} action={status === 403 || status === 404 ? undefined : <Button onClick={() => void refetch()}>Try again</Button>}>{status === 403 ? 'An administrator can add it to your role.' : status === 404 ? null : errorText(error, '')}</Nothing>
        : <><ResultCard named data={data} onRecheck={() => void again()} rechecking={busy} onOpenCheck={onOpenCheck} onCorrect={() => setFixing(true)} /><Folds><Fold title="Compare"><CompareChecks key={data.check.id} check={data.check} /></Fold><Fold title="Other checks"><MemberTimeline memberId={data.check.member_id} currentId={data.check.id} onOpen={onOpenCheck} /></Fold></Folds></>}
    </Drawer>
      {data && <ManualCheckForm open={fixing} onClose={() => setFixing(false)} memberId={data.check.member_id} coverageId={data.check.coverage_id} corrects={data.check} onSaved={(r) => onOpenCheck(r.check.id)} />}</>
  );
}
