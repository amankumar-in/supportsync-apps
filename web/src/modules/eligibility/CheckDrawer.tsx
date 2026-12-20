// One stored check in a side panel: the answer, a way to ask again, and the member's history.
import { Alert, App, Button, Collapse, Drawer, Skeleton } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { recheck, useCheck, useEligibilityRefresh } from './data';
import { MemberTimeline } from './MemberTimeline';
import { ResultCard } from './ResultCard';
import { errorText } from './shared';

export function CheckDrawer({ checkId, onClose, onOpenCheck }: { checkId: string | null; onClose: () => void; onOpenCheck: (id: string) => void }) {
  const { message } = App.useApp();
  const refresh = useEligibilityRefresh();
  const { data, isLoading, error, refetch } = useCheck(checkId);
  const [busy, setBusy] = useState(false);

  const again = async () => {
    if (!checkId) return;
    setBusy(true);
    try {
      const result = await recheck(checkId);
      refresh();
      onOpenCheck(result.check.id);
    } catch (e) { message.error(errorText(e, 'Could not run the check.')); } finally { setBusy(false); }
  };

  const status = error instanceof ApiError ? error.status : 0;
  return (
    <Drawer open={Boolean(checkId)} onClose={onClose} size="large" title={data?.check.number ? `Eligibility check ${data.check.number}` : 'Eligibility check'} destroyOnHidden className="elig-drawer">
      {isLoading ? <Skeleton active paragraph={{ rows: 10 }} /> : error || !data ? (
        <Alert
          type={status === 403 ? 'warning' : 'error'} showIcon
          title={status === 403 ? 'Your role cannot see this check' : status === 404 ? 'This check was not found' : 'Could not load this check'}
          description={status === 404 ? 'It may have been deleted, or the link may be wrong.' : errorText(error, 'Please try again.')}
          action={status === 403 || status === 404 ? undefined : <Button size="small" onClick={() => void refetch()}>Try again</Button>}
        />
      ) : (
        <>
          <ResultCard data={data} onRecheck={() => void again()} rechecking={busy} onOpenCheck={onOpenCheck} />
          <Collapse
            className="ss-gap-top" size="small" defaultActiveKey={[]}
            items={[{ key: 'history', label: 'All checks for this member', children: <MemberTimeline memberId={data.check.member_id} currentId={data.check.id} onOpen={onOpenCheck} /> }]}
          />
        </>
      )}
    </Drawer>
  );
}
