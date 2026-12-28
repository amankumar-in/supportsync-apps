// A list with nothing left: one whole card with a small pile of ticked tasks, not a word on the bare ground (Todoist and Things show an empty day this way).
import type { ReactNode } from 'react';
import { Icon } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';

export const Clear = ({ title, action }: { title: string; action?: ReactNode }) => (
  <div className="tk-clear">
    <span className="tk-pile" aria-hidden>{[0, 1, 2].map((n) => <span key={n}><i><Icon name="check" size={16} /></i><i /></span>)}</span>
    <Nothing title={title} action={action} />
  </div>
);
