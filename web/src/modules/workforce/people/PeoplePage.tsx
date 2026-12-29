// Staff, the page itself: it shows the view that is asked for (`?view=`). The old addresses of Onboarding and Productivity lead here.
import { useViews } from '../../../platform/Views';
import { Head, Nothing, Page } from '../../../ui/Page';
import { Directory } from './DirectoryPage';
import { Files } from '../file/FilesView';
import { Onboarding } from './OnboardingPage';
import { Productivity } from './ProductivityPage';
import { PEOPLE_VIEWS } from './shared';

export function PeoplePage() {
  const { view, closed } = useViews(PEOPLE_VIEWS);
  return view === 'files' ? <Files /> : view === 'onboarding' ? <Onboarding /> : view === 'productivity' ? <Productivity /> : view ? <Directory /> : <Page><Head title="Staff" /><Nothing title={`Your role cannot open ${closed ?? 'staff'}`} /></Page>;
}
