// Why somebody went on past a warning, shown where the medication is read and before a dose: what the warning said, the reason, who gave it,
// at which step and when. Precedent: the override history Epic keeps on the order and shows to the verifying pharmacist and the nurse.
import { formatDateTime } from '../../lib/format';

export interface Reason { step: string; by: string; at: string; reason: string; warnings: string[] }
export function Reasons({ of }: { of: Reason[] }) {
  return (
    <ul className="ss-reasons">{of.map((r) => (
      <li key={`${r.step}:${r.at}:${r.by}`}>
        {r.warnings.map((w) => <b key={w}>{w}</b>)}
        <span>Reason for continuing: {r.reason}</span>
        <small>{[r.by, r.step, formatDateTime(r.at)].filter(Boolean).join(', ')}</small>
      </li>
    ))}</ul>
  );
}
