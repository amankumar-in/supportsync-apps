import { Button, Result } from 'antd';
import { Link, Navigate, Route, Routes } from 'react-router';
import { useMeta } from '../../lib/meta';
import { AgencySetup } from './AgencySetup';
import { AuditTrail } from './AuditTrail';
import { ListsSetup } from './ListsSetup';
import { ObjectSetup, ObjectsSetup } from './ObjectsSetup';
import { RolesSetup } from './RolesSetup';
import { UsersSetup } from './UsersSetup';

function Guard({ permission, children }: { permission: string; children: React.ReactNode }) {
  const { can } = useMeta();
  if (!can(permission)) return <Result status="403" title="Your role cannot open this part of Setup" subTitle="Ask your agency administrator if you need access." extra={<Link to="/"><Button type="primary">Go home</Button></Link>} />;
  return <>{children}</>;
}

export function SetupPage() {
  const { can } = useMeta();
  const first = can('setup.agency') ? 'agency' : can('setup.users') ? 'users' : can('setup.roles') ? 'roles' : can('setup.customize') ? 'objects' : 'audit';
  return (
    <Routes>
      <Route index element={<Navigate to={first} replace />} />
      <Route path="agency" element={<Guard permission="setup.agency"><AgencySetup /></Guard>} />
      <Route path="users" element={<Guard permission="setup.users"><UsersSetup /></Guard>} />
      <Route path="roles" element={<Guard permission="setup.roles"><RolesSetup /></Guard>} />
      <Route path="objects" element={<Guard permission="setup.customize"><ObjectsSetup /></Guard>} />
      <Route path="objects/:object" element={<Guard permission="setup.customize"><ObjectSetup /></Guard>} />
      <Route path="lists" element={<Guard permission="setup.customize"><ListsSetup /></Guard>} />
      <Route path="audit" element={<Guard permission="audit.view"><AuditTrail /></Guard>} />
      <Route path="*" element={<Navigate to="/setup" replace />} />
    </Routes>
  );
}
