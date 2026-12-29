// A report's figures on a phone: each counted thing with its name over it, label at the left and value at the right.
import { Fragment, type ReactNode } from 'react';

export function Figures({ heads, rows }: { heads: string[]; rows: ReactNode[][] }) {
  // The total is what is asked first, and a figure that counted nothing is left out.
  const last = rows.at(-1); const counted = (cells: ReactNode[]) => cells.slice(1).some((v) => ![0, '0', '—', 'None due', '', null, undefined].includes(v as string));
  const order = last?.[0] === 'Total' ? [last, ...rows.slice(0, -1).filter(counted)] : rows;
  // Three figures or fewer are read side by side: one line a group, the names of the figures once over them.
  const shown = heads.map((_, i) => i).filter((i) => i > 0 && order.some((cells) => !['—', 'None due', '', null, undefined].includes(cells[i] as string)));
  if (shown.length && shown.length <= 3) return (
    <table className="cp-figures">
      <thead><tr><th scope="col">{heads[0]}</th>{shown.map((i) => <th key={i} scope="col">{heads[i]}</th>)}</tr></thead>
      <tbody>{order.map((cells, n) => <tr key={n}><th scope="row">{cells[0]}</th>{shown.map((i) => <td key={i}>{cells[i] ?? '—'}</td>)}</tr>)}</tbody>
    </table>
  );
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
