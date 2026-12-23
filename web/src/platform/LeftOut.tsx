// Said on every screen that counts, dates or compares from the chart, to everyone whose access leaves something out: always the same words,
// also when there is nothing restricted, so that they give nothing away.
import { useMeta } from '../lib/meta';

export const LeftOut = ({ what = 'Restricted records are not counted here.' }: { what?: string }) => { const { can } = useMeta(); return can('phi.sensitive') ? null : <p className="ss-quiet">{what}</p>; };
/** Beside a text the AI prepared: it never reads restricted records, whoever asks. */
export const NotRead = () => <p className="ss-quiet">The AI does not read restricted records.</p>;
