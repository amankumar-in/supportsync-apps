// How a result is said in words, everywhere it stands: "Hemoglobin A1c 8.9 %, high (normal 4.0 to 5.6)", and the state that goes with it.
import { useMeta } from '../../lib/meta';
import { Panel, Status } from '../../ui/Page';
import { Quiet } from '../clinical/chart/kit';

type Said = Record<string, unknown>;
const FLAG: Record<string, string> = { critical: 'critical', high: 'high', low: 'low', abnormal: 'not normal', normal: 'normal' };
/** The values of one order, those outside the range first. More than three are counted. */
export function resultWords(rows: object[]): string {
  const all = rows as Said[]; const rank = (x: Said) => ['critical', 'abnormal', 'high', 'low'].indexOf(String(x.flag)) + 1 || 9; const sorted = [...all].sort((a, b) => rank(a) - rank(b)); const rest = sorted.length - 3;
  return sorted.slice(0, 3).map((x) => `${String(x.test_name ?? '')} ${[x.value, x.unit].filter(Boolean).map(String).join(' ')}${FLAG[String(x.flag)] ? `, ${FLAG[String(x.flag)]}` : ''}${x.reference_range && x.flag !== 'normal' ? ` (normal ${String(x.reference_range)})` : ''}`).join('. ') + (rest > 0 ? `. And ${rest} more` : '');
}
/** High, Low, Critical or Abnormal as a state. What is normal or not said has none. */
export function ResultFlag({ flag }: { flag: unknown }) { const { option } = useMeta(); return flag && !['normal', 'unknown'].includes(String(flag)) ? <Status tone={flag === 'critical' ? 'bad' : 'warn'}>{option('lab_flag', flag)?.label ?? String(flag)}</Status> : null; }
/** The card of results while there is none. */
export const EmptyResults = ({ onAdd }: { onAdd?: () => void }) => <Panel title="Results" extra={onAdd && <Quiet onClick={onAdd}>Add outside result</Quiet>}><p className="mhl-none">No results yet</p></Panel>;
