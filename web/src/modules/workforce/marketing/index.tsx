// Marketing: community outreach posts, the content library, approved public facts and consents to use a story or photo.
import { lazy } from 'react';
import { registerModule } from '../../registry';
import '../../../styles/workforce.css';

const page = <T extends string>(load: () => Promise<Record<T, React.ComponentType>>, name: T) => lazy(() => load().then((m) => ({ default: m[name] })));

registerModule({
  routes: [
    { path: '/marketing', element: page(() => import('./PostsPage'), 'PostsPage') },
    { path: '/marketing/posts/:id', element: page(() => import('./PostEditorPage'), 'PostEditorPage') },
    { path: '/marketing/library', element: page(() => import('./LibraryPage'), 'LibraryPage') },
    { path: '/marketing/facts', element: page(() => import('./FactsPage'), 'FactsPage') },
    { path: '/marketing/consents', element: page(() => import('./ConsentsPage'), 'ConsentsPage') },
  ],
  nav: [{ key: 'marketing', label: 'Marketing', path: '/marketing', group: 'crm', permission: 'marketing_post.view', order: 20 }],
});
