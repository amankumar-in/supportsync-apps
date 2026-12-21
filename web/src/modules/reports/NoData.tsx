import { Typography } from 'antd';
import type { ReportResult } from './api';

/** A chart with nothing to draw says so in one line, without an illustration (dashboards show many at once). */
export function NoData({ result }: { result: ReportResult }) {
  return <div className="ss-chart-empty"><Typography.Text type="secondary">No {result.objectPlural.toLowerCase()} for these filters.</Typography.Text></div>;
}
