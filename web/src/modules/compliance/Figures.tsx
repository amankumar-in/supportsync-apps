// A report's figures on a phone: each counted thing with its name over it, label at the left and value at the right.
import { Fragment, type ReactNode } from 'react';

export function Figures({ heads, rows }: { heads: string[]; rows: ReactNode[][] }) {
  // The total is what is asked first, and a figure that counted nothing is left out.
  const last = rows.at(-1); const counted = (cells: ReactNode[]) => cells.slice(1).some((v) => ![0, '0', '—', 'None due', '', null, undefined].includes(v as string));
  const order = last?.[0] === 'Total' ? [last, ...rows.slice(0, -1).filter(counted)] : rows;
  return (
    <div className="cp-figures">
      {order.map((cells, n) => (
        <Fragment key={n}>
          <h3>{cells[0]}</h3>
          <dl>{heads.slice(1).map((head, i) => ['—', 'None due', '', null, undefined].includes(cells[i + 1] as string) ? null : <Fragment key={head}><dt>{head}</dt><dd>{cells[i + 1]}</dd></Fragment>)}</dl>
        </Fragment>
      ))}
    </div>
  );
}
