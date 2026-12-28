// A report's figures on a phone: each counted thing with its name over it, label at the left and value at the right.
import { Fragment, type ReactNode } from 'react';

export function Figures({ heads, rows }: { heads: string[]; rows: ReactNode[][] }) {
  return (
    <div className="cp-figures">
      {rows.map((cells, n) => (
        <Fragment key={n}>
          <h3>{cells[0]}</h3>
          <dl>{heads.slice(1).map((head, i) => <Fragment key={head}><dt>{head}</dt><dd>{cells[i + 1] ?? '—'}</dd></Fragment>)}</dl>
        </Fragment>
      ))}
    </div>
  );
}
