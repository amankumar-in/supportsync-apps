import { Button, Result } from 'antd';
import { useAskAdmin } from './denied';
import { Link, useParams } from 'react-router';
import { useMeta } from '../lib/meta';
import { ObjectListPage } from './ObjectListPage';

export function ObjectRoute() {
  const askAdmin = useAskAdmin();
  const { object } = useParams();
  const { object: getObject, can } = useMeta();
  const def = object ? getObject(object) : undefined;
  if (!def) return <Result status="404" title="List not found" extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;
  if (!can(`${def.key}.view`)) return <Result status="403" title={`No access to ${def.plural.toLowerCase()}`} subTitle={askAdmin} extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;
  return <ObjectListPage key={def.key} object={def.key} />;
}
