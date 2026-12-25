// Pages that share one entry of the menu (`under` in shell/nav.tsx): the switch between them, for the line under the title of each.
// It shows only the pages this person may open, and nothing when that is one.
import { useLocation, useNavigate } from 'react-router';
import { useMeta } from '../lib/meta';
import { Choose } from '../ui/Choose';
import { switchOf } from './nav';

export function PageSwitch({ path }: { path?: string }) {
  const { meta, can } = useMeta(); const navigate = useNavigate(); const { pathname } = useLocation(); const here = path ?? pathname;
  const pages = switchOf(here, meta.objects, can);
  if (pages.length < 2) return null;
  return <Choose label="Show" value={here} onChange={(v) => navigate(v)} options={pages.map((p) => ({ value: p.path, label: p.label }))} />;
}
