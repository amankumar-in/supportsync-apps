import type { ReportResult } from './api';

/** A chart with nothing to draw says so in one line, without an illustration (dashboards show many at once). */
export const NoData = ({ result }: { result: ReportResult }) => <p className="ss-chart-empty">{(result.hidden?.cells ?? 0) > 0 ? 'The numbers are too small to chart' : `No ${result.objectPlural.toLowerCase()} for these filters`}</p>;
