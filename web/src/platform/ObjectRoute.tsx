import { Button, Result } from 'antd';
import { Link, useParams } from 'react-router';
import { useMeta } from '../lib/meta';
import { ObjectListPage } from './ObjectListPage';

export function ObjectRoute() {
  const { object } = useParams();
  const { object: getObject, can } = useMeta();
  const def = object ? getObject(object) : undefined;
  if (!def) return <Result status="404" title="This list does not exist" extra={<Link to="/"><Button type="primary">Go home</Button></Link>} />;
  if (!can(`${def.key}.view`)) return <Result status="403" title={`Your role cannot see ${def.plural.toLowerCase()}`} subTitle="Ask your agency administrator if you need access." extra={<Link to="/"><Button type="primary">Go home</Button></Link>} />;
  return <ObjectListPage key={def.key} object={def.key} />;
}
