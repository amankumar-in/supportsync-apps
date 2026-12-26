// Where each billing work queue opens: Billing home and a biller's Home both go there.
import { withQuery } from '../../platform/Views';
import { paths } from './shared';

export const QUEUE_LINKS: Record<string, string> = {
  held: `${paths.charges}?tab=held`, eligibility: '/eligibility', deadline: `${paths.charges}?tab=deadline`, ready: `${paths.charges}?tab=ready`, draft: `${paths.claims}?tab=draft&checks=passed`, draft_errors: `${paths.claims}?tab=draft&checks=errors`, approved: `${paths.claims}?tab=approved`, batches: withQuery(paths.batches, 'tab=ready'), batch_problems: withQuery(paths.batches, 'tab=problems'),
  waiting999: withQuery(paths.batches, 'tab=waiting&unanswered=1'), rejected: `${paths.claims}?tab=rejected`, no_answer: `${paths.claims}?tab=no_response`, to_post: paths.remittances, unmatched: `${paths.remittances}?tab=unmatched`, deposits: `${paths.remittances}?tab=deposit`,
  denials: `${paths.followUp}?tab=denial`, underpaid: `${paths.followUp}?tab=underpayment`, appeals: `${paths.followUp}?tab=appealed`, balance: `${paths.claims}?tab=balance`, write_offs: withQuery(paths.balances, 'tab=approve'), overpayments: paths.overpayments,
};
