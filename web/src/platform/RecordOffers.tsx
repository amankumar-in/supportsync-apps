// What an agency sets up for a record type, its own buttons and asking for approval, stands on whatever page people really open for it: in the
// head's menu, with the notice while an approval waits. The general record page draws the same two through the registry (modules/workflow).
import type { ComponentProps, ReactNode } from 'react';
import { useMeta } from '../lib/meta';
import { useRecord } from '../lib/records';
import { RecordApprovalBanner, SubmitForApprovalButton, useProcesses } from '../modules/workflow/approvals/RecordApproval';
import { RuleButtons, useRuleButtons } from '../modules/workflow/automation/RuleButtons';
import { Head, MenuExtras } from '../ui/Page';

/** For a page without `Head`: `menu` goes into its menu (`MoreActions` under `MenuExtras`, or beside its buttons), `banner` above its content. */
export function useRecordOffers(object: string, id: string | null | undefined): { menu: ReactNode; banner: ReactNode } {
  const { can, object: objectOf } = useMeta(); const known = Boolean(id && objectOf(object) && can(`${object}.view`));
  const buttons = useRuleButtons(object, known).data?.length; const approvals = useProcesses(object, known).data?.length;
  // The record is read only where the agency set something up for its type.
  const record = useRecord(object, known && (buttons || approvals) ? id! : undefined).data;
  if (!record || (!buttons && !approvals)) return { menu: null, banner: null };
  return {
    menu: <><SubmitForApprovalButton object={object} record={record} /><RuleButtons object={object} recordId={record.id} /></>,
    banner: approvals ? <div className="rc-notices"><RecordApprovalBanner object={object} record={record} /></div> : null,
  };
}

/** The head of a record's own page. `of` and `id` say which record the page is about. */
export function OwnHead({ of, id, ...head }: { of: string; id: string | null | undefined } & ComponentProps<typeof Head>) {
  const offers = useRecordOffers(of, id);
  return <><MenuExtras.Provider value={offers.menu}><Head {...head} /></MenuExtras.Provider>{offers.banner}</>;
}
