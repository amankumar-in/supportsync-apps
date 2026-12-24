import { Button, Result } from 'antd';
import { Link, Navigate, Route, Routes } from 'react-router';
import { useMeta } from '../../lib/meta';
import { AgencySetup } from './AgencySetup';
import { AuditTrail } from './AuditTrail';
import { DefaultsPage } from './DefaultsPage';
import { FeaturesPage } from './FeaturesPage';
import { HistoryPage } from './HistoryPage';
import { ListSetup, ListsSetup } from './ListsSetup';
import { LanguagesPage } from './LanguagesPage';
import { NamesSetup } from './NamesSetup';
import { ObjectSetup, ObjectsSetup } from './ObjectsSetup';
import { ProtectedRulesPage } from './ProtectedRulesPage';
import { RolesSetup } from './RolesSetup';
import { StarterPackagePage, StarterPackagesPage } from './StarterPackagesPage';
import { TeamsSetup } from './TeamsSetup';

function Guard({ permission, children }: { permission: string; children: React.ReactNode }) {
  const { can } = useMeta();
  if (!can(permission)) return <Result status="403" title="Access denied" subTitle="You don't have permission to open this page. Ask your administrator for access." extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;
  return <>{children}</>;
}

export function SetupPage() {
  const { can } = useMeta();
  const first = can('setup.agency') ? 'agency' : can('setup.users') ? 'teams' : can('setup.roles') ? 'roles' : can('setup.customize') ? 'objects' : 'audit';
  return (
    <Routes>
      <Route index element={<Navigate to={first} replace />} />
      <Route path="agency" element={<Guard permission="setup.agency"><AgencySetup /></Guard>} />
      <Route path="users" element={<Navigate to="/workforce/staff" replace />} />
      <Route path="teams" element={<Guard permission="setup.users"><TeamsSetup /></Guard>} />
      <Route path="roles/*" element={<Guard permission="setup.roles"><RolesSetup /></Guard>} />
      <Route path="names" element={<Guard permission="setup.customize"><NamesSetup /></Guard>} />
      <Route path="languages" element={<Guard permission="setup.customize"><LanguagesPage /></Guard>} />
      <Route path="objects" element={<Guard permission="setup.customize"><ObjectsSetup /></Guard>} />
      <Route path="objects/:object" element={<Guard permission="setup.customize"><ObjectSetup /></Guard>} />
      <Route path="lists" element={<Guard permission="setup.customize"><ListsSetup /></Guard>} />
      <Route path="lists/:key" element={<Guard permission="setup.customize"><ListSetup /></Guard>} />
      <Route path="defaults" element={<DefaultsPage />} />
      <Route path="features" element={<Guard permission="setup.customize"><FeaturesPage /></Guard>} />
      <Route path="packages" element={<Guard permission="setup.customize"><StarterPackagesPage /></Guard>} />
      <Route path="packages/:id" element={<Guard permission="setup.customize"><StarterPackagePage /></Guard>} />
      <Route path="protected-rules" element={<ProtectedRulesPage />} />
      <Route path="history" element={<HistoryPage />} />
      <Route path="audit" element={<Guard permission="audit.view"><AuditTrail /></Guard>} />
      <Route path="*" element={<Navigate to="/setup" replace />} />
    </Routes>
  );
}
