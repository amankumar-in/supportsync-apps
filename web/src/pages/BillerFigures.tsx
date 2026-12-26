// The biller's Home under the waiting list: four figures of the money, each opening its list. The charts stand on the billing dashboard, one link away.
// Precedent: the balance row of Mercury's and Stripe's Home.
import { Link } from 'react-router';
import { count, formatMoney } from '../lib/format';
import { useQueue } from '../modules/billing/data';
import { Figures, Panel } from '../ui/Page';

const WITH_PAYER = ['submitted', 'accepted'];
export function BillerFigures() {
  const q = useQueue(); const d = q.data; if (!d) return null;
  const out = d.claims.filter((c) => WITH_PAYER.includes(c.status)); const sum = out.reduce((n, c) => n + Number(c.amount), 0); const claims = out.reduce((n, c) => n + c.count, 0);
  return (
    <Panel title="Money" extra={<Link to="/billing">Billing</Link>}>
      <Figures label="Money" items={[
        { key: 'ready', label: 'Ready to bill', value: formatMoney(d.charges.ready_amount), note: count(d.charges.ready, 'charge'), to: '/billing/charges?show=ready' },
        { key: 'held', label: 'On hold', value: formatMoney(d.charges.held_amount), note: `${count(d.charges.held, 'charge')}, whole agency`, to: '/billing/charges?show=held' },
        { key: 'deadline', label: 'Filing deadline near', value: d.charges.deadline_risk, late: d.charges.deadline_risk > 0, note: 'Charges not on a claim', to: '/billing/charges?show=deadline' },
        { key: 'payer', label: 'With payers', value: formatMoney(sum), note: count(claims, 'claim'), to: '/billing/claims' },
      ]} />
    </Panel>
  );
}
