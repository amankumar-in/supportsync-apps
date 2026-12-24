// Who printed a page, for which agency and when, at the foot of every printed sheet. Pages with a footer of their own keep that one.
import { useEffect, useState } from 'react';
import { formatDateTime } from '../lib/format';
import { useMeta } from '../lib/meta';

export function PrintedBy() {
  const { meta } = useMeta(); const [at, setAt] = useState(() => new Date().toISOString());
  useEffect(() => { const now = () => setAt(new Date().toISOString()); window.addEventListener('beforeprint', now); return () => window.removeEventListener('beforeprint', now); }, []);
  return <div className="ss-printed-by" aria-hidden>Printed by {meta.user.name}, {meta.agency.name}, {formatDateTime(at)}</div>;
}
