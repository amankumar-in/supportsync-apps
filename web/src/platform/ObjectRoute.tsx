import { Stopped } from './Stopped';
import { useParams } from 'react-router';
import { useMeta } from '../lib/meta';
import { ObjectListPage } from './ObjectListPage';

export function ObjectRoute() {
  const { object } = useParams();
  const { object: getObject, can } = useMeta();
  const def = object ? getObject(object) : undefined;
  if (!def) return <Stopped kind="missing" why="The address may be wrong." />;
  if (!can(`${def.key}.view`)) return <Stopped kind="refused" title={`You do not have access to ${def.plural.toLowerCase()}`} />;
  return <ObjectListPage key={def.key} object={def.key} />;
}
