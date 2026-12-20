// Admin home: every configuration area for the agency, grouped like Salesforce Setup or Google Workspace Admin,
// with a search across all admin pages and a few figures an administrator checks first.
import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Card, Col, Empty, Input, Result, Row, Statistic, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { listRecords } from '../../lib/records';
import { useMeta } from '../../lib/meta';
import { buildAdmin, isAdmin } from '../../shell/nav';

const zoneLabel = (tz: string | undefined) => { if (!tz) return '—'; try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? tz; } catch { return tz; } };

export function AdminHomePage() {
  const { meta, can } = useMeta();
  const groups = useMemo(() => buildAdmin(meta.objects, can), [meta.objects, can]);
  const [find, setFind] = useState('');
  const users = useQuery({ queryKey: ['admin', 'people'], queryFn: () => Promise.resolve(meta.people.filter((p) => p.status === 'active').length) });
  const programs = useQuery({ queryKey: ['admin', 'programs'], queryFn: () => listRecords('program', { pageSize: 1 }), enabled: can('program.view') });
  const payers = useQuery({ queryKey: ['admin', 'payers'], queryFn: () => listRecords('payer', { pageSize: 1 }), enabled: can('payer.view') });
  if (!isAdmin(can)) return <div className="ss-page"><Result status="403" title="Admin is for administrators" subTitle="Your own preferences are in Settings." extra={<Link to="/settings/profile">Open Settings</Link>} /></div>;
  const q = find.trim().toLowerCase();
  const shown = groups.map((g) => ({ ...g, pages: g.pages.filter((p) => !q || p.label.toLowerCase().includes(q) || g.label.toLowerCase().includes(q) || g.description.toLowerCase().includes(q)) })).filter((g) => g.pages.length);
  return (
    <div className="ss-page ss-admin-home">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Admin</Typography.Title>
          <Typography.Text type="secondary">Configuration for {meta.agency.name}: organization, scheduling, clinical, billing, communication, automation, data and security.</Typography.Text>
        </div>
      </header>
      <Row gutter={[16, 16]} className="ss-gap-bottom">
        <Col xs={12} md={6}><Card size="small"><Statistic title="Active users" value={users.data ?? '—'} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Programs" value={programs.data?.total ?? '—'} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Payers" value={payers.data?.total ?? '—'} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Agency time zone" value={zoneLabel(meta.agency.timezone)} /></Card></Col>
      </Row>
      <Input size="large" allowClear prefix={<SearchOutlined />} placeholder="Find a setting, for example payers or appointment types" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find an admin page" className="ss-gap-bottom" />
      {shown.length === 0 ? <Empty description="No admin page matches." /> : (
        <Row gutter={[16, 16]}>
          {shown.map((g) => (
            <Col key={g.key} xs={24} md={12} xl={8}>
              <Card className="ss-admin-card" title={<span className="ss-admin-card-title">{g.icon}<span>{g.label}</span></span>}>
                <Typography.Paragraph type="secondary">{g.description}</Typography.Paragraph>
                <ul className="ss-admin-links">{g.pages.map((p) => <li key={p.key}><Link to={p.path}>{p.label}</Link></li>)}</ul>
              </Card>
            </Col>
          ))}
        </Row>
      )}
    </div>
  );
}
