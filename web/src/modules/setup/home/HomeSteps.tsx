// On the administrator's Home while the agency is being set up: the steps that are left, in order, the next one with the button.
// Precedents: the setup guides of Shopify and Gusto's Home: what is left stands first and goes away by itself when it is done.
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { Link } from 'react-router';
import { act } from '../../../lib/act';
import { Panel } from '../../../ui/Page';
import type { StepsAnswer } from './SetupSteps';

/** How many open steps Home names; all of them stand on Admin home. */
const SHOWN = 4;
export const useSetupSteps = (on: boolean) => useQuery({ queryKey: ['setup-steps'], queryFn: () => act<StepsAnswer>('show_setup_steps'), enabled: on, staleTime: 60_000 });

export function HomeSteps({ answer }: { answer: StepsAnswer }) {
  const open = answer.steps.filter((s) => !s.done);
  return (
    <Panel title="Set up your agency" flush extra={<span className="ov-date">{answer.done} of {answer.total} done</span>}>
      <ul className="ov-rows">
        {open.slice(0, SHOWN).map((s, i) => (
          <li key={s.key}>
            <span className="ov-what"><Link to={s.to}>{s.label}</Link><small>{s.words}</small></span>
            {i === 0 && <Link to={s.to}><Button type="primary">Open</Button></Link>}
          </li>
        ))}
      </ul>
      <p className="mw-all"><Link to="/admin">All {answer.total} steps</Link></p>
    </Panel>
  );
}
