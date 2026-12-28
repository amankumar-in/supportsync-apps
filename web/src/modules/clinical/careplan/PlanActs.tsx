// What can be done with a care plan as a whole: send it for approval, approve or return it, get the member's signature, record a review, start a new version, give it to the member,
// ask for flexible funds, look at it in other ways. The document (PlanView) and the member's Care plan place (PlanPlace) offer the same steps with the same windows.
import { App, Modal } from 'antd';
import { useState, type ReactNode } from 'react';
import { useMeta } from '../../../lib/meta';
import { UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useRefreshClinical, useToday } from '../api';
import { AskSignature, useMemberSignature } from '../MemberSignature';
import { NewReferralDrawer } from '../referrals/NewReferral';
import { useAsk } from '../shared';
import { CompareDrawer } from './Compare';
import type { GoalRow, PlanView } from './data';
import { ProgressModal, SignatureModal } from './Editors';
import { FundRequest, SummaryModal } from './PlanWork';
import { ThreadDrawer } from './ThreadPage';

export type Run = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;
/** What was just finished, for the page that says so. */
export interface PlanDone { what: 'sent' | 'approved' | 'returned'; tasks?: number }
export type PlanWindow = 'submit' | 'ask-signature' | 'record-signature' | 'summary' | 'funds' | 'compare' | 'thread';

/** What is still missing before this version can go for approval. */
export const missingOf = (view: PlanView): string[] => [...view.problems, ...(view.plan.member_participated === null || view.plan.member_participated === undefined ? ['Member participation is required.'] : [])];
/** The review is due within a month. */
export const reviewSoon = (view: PlanView, today: string) => view.plan.status === 'active' && Boolean(view.review.due) && !view.review.overdue && view.review.due! <= new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);

/** Runs a change on the records of a plan, for a page that holds no unsaved words of its own. */
export function usePlanRun(reload: () => void): Run {
  const { message } = App.useApp(); const refresh = useRefreshClinical();
  return async (work, done) => { try { await work(); if (done) void message.success(done); reload(); refresh(); return true; } catch (e) { void message.error(errorText(e)); return false; } };
}

export function usePlanActs({ view, run, reload, onOpenPlan, onDone, first = null }: { view: PlanView; run: Run; reload: () => void; onOpenPlan: (id: string) => void; onDone: (done: PlanDone) => void; /** Open from the start, by the address. */ first?: PlanWindow | null }) {
  const { plan } = view; const { can } = useMeta(); const { message } = App.useApp(); const ask = useAsk(); const refresh = useRefreshClinical(); const today = useToday(); const signature = useMemberSignature('care_plan', plan.id);
  const [open, setOpen] = useState<PlanWindow | null>(first); const [progress, setProgress] = useState<GoalRow | null>(null); const [refer, setRefer] = useState<GoalRow | null>(null); const [reviewer, setReviewer] = useState<string | null>(plan.reviewer_id ?? null); const [busy, setBusy] = useState(false); const shut = () => setOpen(null); const done = () => { reload(); refresh(); };

  const submit = async () => { setBusy(true); const ok = await run(() => cPost(`/care-plans/${plan.id}/submit`, { reviewerId: reviewer })); setBusy(false); if (ok) { shut(); onDone({ what: 'sent' }); } };
  const approve = async () => {
    const comment = await ask({ title: 'Approve care plan', label: 'Comment', okText: 'Approve', intro: <p>Approving locks this version. It is not the member’s signature.</p> }); if (comment === null) return; setBusy(true);
    try { const r = await cPost<PlanView>(`/care-plans/${plan.id}/review`, { decision: 'approved', comment: comment || null }); done(); onDone({ what: 'approved', tasks: r.tasksCreated ?? 0 }); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  const sendBack = async () => { const comment = await ask({ title: 'Return care plan', label: 'What needs to change', okText: 'Return', required: true }); if (comment && await run(() => cPost(`/care-plans/${plan.id}/review`, { decision: 'returned', comment }))) onDone({ what: 'returned' }); };
  const newVersion = async () => {
    const reason = await ask({ title: 'Create new version', label: 'Change reason', okText: 'Create version', required: true, rows: 3 }); if (!reason) return; setBusy(true);
    try { const next = await cPost<PlanView>(`/care-plans/${plan.id}/new-version`, { reason }); void message.success(`Version ${next.plan.version} created`); refresh(); onOpenPlan(next.plan.id); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  const recordReview = async () => { const note = await ask({ title: 'Record review', label: 'Note', okText: 'Record review', rows: 3 }); if (note !== null) await run(() => cPost(`/care-plans/${plan.id}/reviewed`, { note: note || null }), 'Review recorded'); };

  const next = view.versions.find((v) => ['draft', 'returned', 'in_review'].includes(v.status)) ?? null; const over = ['superseded', 'closed'].includes(plan.status);
  const may = {
    sign: !over && can('care_plan.edit') && !plan.member_signed_at && !plan.member_declined_signature && !signature.waiting, review: plan.status === 'active' && can('care_plan.edit'), /* One new version at a time. */ version: plan.status === 'active' && can('care_plan.create') && !next,
    give: !over && can('care_plan.edit'), summary: plan.status === 'active' && can('care_plan.edit'), funds: can('flex_fund.create') && !over, progress: plan.status === 'active' && can('care_plan_goal.edit'),
  };
  const windows: ReactNode = (
    <>
      <Modal open={open === 'submit'} onCancel={shut} title="Submit for approval" okText="Submit" okButtonProps={{ loading: busy }} onOk={() => void submit()} destroyOnHidden>
        <div className="l-flex l-col l-g8 l-min0">
          <label htmlFor="clp-reviewer" className="cl-ask-label">Reviewer (optional)</label>
          <UserInput reviewers={{ episode: plan.episode_id }} id="clp-reviewer" value={reviewer ?? undefined} onChange={(v) => setReviewer((v as string | null) ?? null)} />
          <span className="pl-none">{view.head.reviewer ? `If empty, ${view.head.reviewer} reviews it.` : 'This case has no supervisor. Without a reviewer, the plan waits in the review list until somebody takes it.'}</span>
        </div>
      </Modal>
      {open === 'ask-signature' && <AskSignature object="care_plan" recordId={plan.id} signers={signature.state?.signers ?? []} onClose={shut} />}
      <SignatureModal open={open === 'record-signature'} onClose={shut} onSaved={done} planId={plan.id} memberId={plan.member_id} member={view.head.member} />
      {open === 'summary' && <SummaryModal view={view} run={run} onClose={shut} />}
      {open === 'funds' && <FundRequest view={view} run={run} onClose={shut} />}
      <ThreadDrawer id={plan.id} open={open === 'thread'} onClose={shut} />
      <CompareDrawer open={open === 'compare'} onClose={shut} planId={plan.id} versions={view.versions} />
      <ProgressModal goal={progress} onClose={() => setProgress(null)} onSaved={done} />
      {refer && <NewReferralDrawer open onClose={() => setRefer(null)} member={{ id: String(plan.member_id), name: String(plan._labels?.member_id ?? '') }} from={{ goalId: refer.id, episodeId: String(plan.episode_id ?? '') || null, reason: [refer.problem, refer.goal].filter(Boolean).join('\n') }} />}
    </>
  );
  return { open: setOpen, /** The version that is being written or read while this one is in effect. */ next: plan.status === 'active' ? next : null, progress: setProgress, refer: setRefer, approve, sendBack, newVersion, recordReview, may, busy, signature, soon: reviewSoon(view, today), missing: missingOf(view), windows, /** Whichever way the member can sign from here. */ sign: () => setOpen(signature.mayAsk ? 'ask-signature' : 'record-signature') };
}
export type PlanActs = ReturnType<typeof usePlanActs>;
