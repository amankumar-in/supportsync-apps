// Making batches from approved claims, the same way from the list of claims and the list of batches.
import { withQuery } from '../../platform/Views';
import { App } from 'antd';
import { useNavigate } from 'react-router';
import { billingPost, listAll } from './data';
import { count, paths } from './shared';
import type { Batch, Claim } from './types';

/** Goes into a batch: approved for an electronic file and in no batch yet. */
export const electronic = (r: Claim) => r.form !== 'invoice' && !r.batch_id && !['portal', 'paper', 'invoice'].includes(String(r.approved_way ?? r.send_by ?? ''));
/** One batch for each payer and billing type. */
const groupOf = (c: Claim) => `${c.payer_id}|${c.form === '837i' ? '837i' : '837p'}`;

export function useMakeBatches(work: (key: string, run: () => Promise<unknown>) => Promise<void>, done?: () => void) {
  const { message, modal } = App.useApp(); const navigate = useNavigate();
  const makeBatches = (claims: Claim[]) => work('batch', async () => {
    const made: Batch[] = []; const groups = [...new Set(claims.map(groupOf))];
    for (const g of groups) made.push((await billingPost<{ batch: Batch }>('/batches', { claimIds: claims.filter((c) => groupOf(c) === g).map((c) => c.id) })).batch);
    done?.(); message.success(`${count(made.length, 'batch', 'batches')} created`); navigate(made.length === 1 ? paths.batch(made[0]!.id) : withQuery(paths.batches, 'tab=ready'));
  });
  /** All approved claims that go electronically and are in no batch yet. Claims for a website, paper or an invoice stay where they are. */
  const batchAll = () => work('batch', async () => {
    const all = (await listAll<Claim>('claim', { filters: [{ field: 'status', op: 'eq', value: 'approved' }] }, 5000)).filter(electronic);
    if (!all.length) { message.info('Every approved claim is in a batch or sent manually.'); return; }
    const groups = new Set(all.map(groupOf)).size;
    modal.confirm({ title: `Create ${count(groups, 'batch', 'batches')} from ${count(all.length, 'approved claim')}?`, okText: groups === 1 ? 'Create batch' : 'Create batches', content: 'One for each payer and billing type. Nothing is sent yet.', onOk: () => makeBatches(all) });
  });
  return { groupOf, makeBatches, batchAll };
}
