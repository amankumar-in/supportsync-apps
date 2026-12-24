// Who printed a page, for which agency and when, at the foot of every printed sheet. Pages with a footer of their own keep that one.
// It stands in the margin of each sheet, so it never covers a line; browsers that cannot write there show it once, after the last line.
import { useEffect, useState } from 'react';
import { formatDateTime } from '../lib/format';
import { useMeta } from '../lib/meta';

const INMARGIN = 'CSSMarginRule' in window;

export function PrintedBy() {
  const { meta } = useMeta(); const [at, setAt] = useState(() => new Date().toISOString());
  useEffect(() => { const now = () => setAt(new Date().toISOString()); window.addEventListener('beforeprint', now); return () => window.removeEventListener('beforeprint', now); }, []);
  const words = `Printed by ${meta.user.name}, ${meta.agency.name}, ${formatDateTime(at)}`;
  return <><style>{`@page { @bottom-left { content: ${JSON.stringify(words).replace(/</g, '\\3c ')}; font: 8pt sans-serif; } @bottom-right { content: 'Page ' counter(page) ' of ' counter(pages); font: 8pt sans-serif; } }`}</style>{!INMARGIN && <div className="ss-printed-by" aria-hidden>{words}</div>}</>;
}
