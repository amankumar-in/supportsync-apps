import { Stopped } from './Stopped';
import { Navigate, useLocation, useParams } from 'react-router';
import { useMeta } from '../lib/meta';
import { ObjectListPage } from './ObjectListPage';

/** Record types whose own page is the whole list: files are added, filed and counted there, and the general list beside it showed a second New button without a place for the file and counts of its own. */
const OWN_LIST: Record<string, string> = { document: '/documents', document_template: '/documents/templates' };

export function ObjectRoute() {
  const { object } = useParams(); const { search } = useLocation();
  const { object: getObject, can } = useMeta();
  const def = object ? getObject(object) : undefined;
  if (!def) return <Stopped kind="missing" why="The address may be wrong." />;
  if (!can(`${def.key}.view`)) return <Stopped kind="refused" title={`You do not have access to ${def.plural.toLowerCase()}`} />;
  if (OWN_LIST[def.key]) return <Navigate to={`${OWN_LIST[def.key]}${search}`} replace />;
  return <ObjectListPage key={def.key} object={def.key} />;
}
