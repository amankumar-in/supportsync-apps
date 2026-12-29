// What is in the way on a member's Authorization and Coverage places. On a computer it is the shared notice. On a phone every line stands open and close together,
// with a gray button that looks like something to press (design/member-pages, authorization and coverage on a phone).
import { Icon } from '../../ui/Icon';
import { Notice, type Situation } from '../../ui/Page';
import { useSize } from '../../ui/size';
import '../../styles/member-money.css';

const WEIGHT: Record<string, number> = { bad: 0, warn: 1 };

export function Warnings({ of }: { of: Array<Situation | false> }) {
  const phone = useSize() === 'phone';
  if (!phone) return <Notice of={of} />;
  const all = of.filter((x): x is Situation => Boolean(x)).sort((a, b) => (WEIGHT[a.tone] ?? 2) - (WEIGHT[b.tone] ?? 2));
  if (!all.length) return null;
  return (
    <section className="pg-panel mm-warn" role={all[0]!.tone === 'bad' ? 'alert' : 'status'}>
      <ul>{all.map((x, i) => <li key={i} className={`is-${x.tone}`}><Icon name={x.tone === 'info' ? 'info' : 'warning'} size={20} /><span><b>{x.title}</b>{x.why && <small>{x.why}</small>}</span>{x.action}</li>)}</ul>
    </section>
  );
}
