// Reports, the page itself: it shows the view that is asked for (`?view=`). The old addresses of the five pages lead here.
import { Head, Nothing, Page } from '../../ui/Page';
import { AskAdmin } from '../../platform/denied';
import { QualityPage } from '../quality/QualityPage';
import { useReportsView, type ReportsView } from './Frame';
import { MetricsPage } from './MetricsPage';
import { ReportsHomePage } from './ReportsHome';
import { RequiredReportsPage } from './Required';
import { SchedulesPage } from './Schedules';

const SHOW: Record<ReportsView, () => React.ReactNode> = { library: () => <ReportsHomePage />, required: () => <RequiredReportsPage />, schedules: () => <SchedulesPage />, quality: () => <QualityPage />, metrics: () => <MetricsPage /> };

export function ReportsPage() {
  const { view, closed } = useReportsView();
  return view ? SHOW[view]() : <Page open className="rp-page"><Head title="Reports" /><Nothing title={closed ? `Your role cannot open ${closed}` : 'Your role cannot open reports'}><AskAdmin /></Nothing></Page>;
}
