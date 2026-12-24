// A rating in stars. An empty star is an outline and a full one is filled, so that the two differ by shape and not by color alone (WCAG 1.4.1, 1.4.11).
import { StarFilled, StarOutlined } from '@ant-design/icons';
import { Rate, type RateProps } from 'antd';

export function Stars(props: RateProps) {
  return <Rate {...props} character={({ index = 0, value = 0 }) => <>{index < value ? <StarFilled /> : <StarOutlined />}<span className="ss-sr-only">{index + 1}</span></>} />;
}
