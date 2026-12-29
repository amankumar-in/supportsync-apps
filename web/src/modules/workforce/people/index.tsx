// Staff: people records (directory, profiles), credentialing, training, supervision, time off and onboarding.
import { later, lazy } from '../../../lib/ahead';
import { ToView } from '../../../platform/Views';
import { registerModule, registerRecordExtras } from '../../registry';
import { AssignCareManager } from './AssignDialog';

const CourseVersions = later(() => import('./CourseVersions'), 'CourseVersions');
const ContactLog = later(() => import('./Enrollment'), 'ContactLog');

const page = <T extends string>(load: () => Promise<Record<T, React.ComponentType>>, name: T) => lazy(() => load().then((m) => ({ default: m[name] })));

// A case is assigned from the list of people who can take it, with their caseload and capacity.
registerRecordExtras('episode', (record) => ({ actions: <AssignCareManager episode={record} /> }));

// Calls and messages with the payer stand on the enrollment.
registerRecordExtras('payer_enrollment', (record) => ({ tabs: [{ key: 'contacts', label: 'Contact log', children: <ContactLog enrollment={record} /> }] }));

registerRecordExtras('training_course', (record) => ({ tabs: [{ key: 'versions', label: 'Versions', children: <CourseVersions course={record} /> }] }));

registerModule({
  routes: [
    { path: '/workforce', element: page(() => import('./HomePage'), 'StaffHomePage') },
    { path: '/workforce/staff', element: page(() => import('./PeoplePage'), 'PeoplePage') },
    { path: '/workforce/staff/:userId', element: page(() => import('./StaffPage'), 'StaffPage') },
    { path: '/workforce/my-file', element: page(() => import('../file/MyFilePage'), 'MyFilePage') },
    { path: '/workforce/credentials', element: page(() => import('./CredentialsPage'), 'CredentialsPage') },
    { path: '/workforce/training', element: page(() => import('./TrainingPage'), 'TrainingPage') },
    { path: '/workforce/supervision', element: page(() => import('../../clinical/supervision/SupervisionPage'), 'OldSupervision') },
    { path: '/workforce/onboarding', element: () => <ToView base="/workforce/staff" first="directory" view="onboarding" /> },
    { path: '/workforce/productivity', element: () => <ToView base="/workforce/staff" first="directory" view="productivity" /> },
    { path: '/workforce/settings', element: page(() => import('./SettingsPage'), 'SettingsPage') },
  ],
});
