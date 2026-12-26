// CRM settings, the page itself: it shows the view that is asked for (`?view=`). The old addresses of the four pages lead here.
import { ConversionPage } from './ConversionPage';
import { CrmSettingsPage } from './CrmSettingsPage';
import { LeadFormsPage } from './LeadFormsPage';
import { AskAdmin } from '../../platform/denied';
import { Head, Nothing, Page } from '../../ui/Page';
import { useCrmView } from './Frame';
import { PipelinesPage } from './PipelinesPage';
import { ScoringPage } from './ScoringPage';

export function CrmSetupPage() {
  const { view, closed } = useCrmView();
  if (!view) return <Page><Head title="CRM settings" /><Nothing title={closed ? `Your role cannot open ${closed}` : 'You cannot open CRM settings'}><AskAdmin /></Nothing></Page>;
  return view === 'forms' ? <LeadFormsPage /> : view === 'pipelines' ? <PipelinesPage /> : view === 'scoring' ? <ScoringPage /> : view === 'conversion' ? <ConversionPage /> : <CrmSettingsPage />;
}
