// One stored check in a side panel: the answer, a way to ask again, and the member's other checks.
import { App, Button, Drawer, Skeleton } from 'antd';
import { useState } from 'react';
import { ApiError, isMissing } from '../../lib/api';
import { Nothing, Panel } from '../../ui/Page';
import { recheck, useCheck, useEligibilityRefresh } from './data';
import { ManualCheckForm } from './ManualCheckForm';
import { MemberTimeline } from './MemberTimeline';
import { ResultCard } from './ResultCard';
import { errorText } from './shared';
import { AskAdmin } from '../../platform/denied';

export function CheckDrawer({ checkId, onClose, onOpenCheck }: { checkId: string | null; onClose: () => void; onOpenCheck: (id: string) => void }) {
  const { message } = App.useApp(); const refresh = useEligibilityRefresh(); const { data, isLoading, error, refetch } = useCheck(checkId); const [busy, setBusy] = useState(false); const [fixing, setFixing] = useState(false); const status = error instanceof ApiError ? error.status : 0;
  const again = async () => { if (!checkId) return; setBusy(true); try { const r = await recheck(checkId); refresh(); onOpenCheck(r.check.id); } catch (e) { message.error(errorText(e, 'The check did not run.')); } finally { setBusy(false); } };
  return (
    <><Drawer open={Boolean(checkId) && !fixing} onClose={onClose} size={960} title={data?.check.number ? `Eligibility check ${data.check.number}` : 'Eligibility check'} destroyOnHidden>
      {isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : error || !data ? <Nothing title={status === 403 ? 'Your role cannot see this check' : isMissing(error) ? 'This check was not found' : 'This check could not be loaded'} action={status === 403 || isMissing(error) ? undefined : <Button onClick={() => void refetch()}>Try again</Button>}>{status === 403 ? <AskAdmin /> : isMissing(error) ? null : errorText(error, '')}</Nothing>
        : <div className="mm-stack"><ResultCard named onLeave={onClose} data={data} onRecheck={() => void again()} rechecking={busy} onOpenCheck={onOpenCheck} onCorrect={() => setFixing(true)} /><Panel title="Other checks"><MemberTimeline memberId={data.check.member_id} without={data.check.id} onOpen={onOpenCheck} limit={5} /></Panel></div>}
    </Drawer>
      {data && <ManualCheckForm open={fixing} onClose={() => setFixing(false)} memberId={data.check.member_id} coverageId={data.check.coverage_id} corrects={data.check} onSaved={(r) => onOpenCheck(r.check.id)} />}</>
  );
}
