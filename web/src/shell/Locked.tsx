// The page of a feature the agency's package does not hold (CONS-196). Precedents: Salesforce and HubSpot locked-feature pages.
import { Button, Spin } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { formatDate } from '../lib/format';
import { Nothing, Page } from '../ui/Page';

interface Locked { name: string; description: string; starts_on: string | null; may_ask: boolean; administrators: string[] }

export function LockedPage({ module }: { module: string }) {
  const [feature, setFeature] = useState<Locked | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { void api<Locked>('/api/actions/show_locked_feature', { json: { module } }).then(setFeature).catch(() => setFailed(true)); }, [module]);
  if (!feature && !failed) return <div className="ss-center-block"><Spin /></div>;
  const title = !feature ? 'This feature is not part of your agency’s package' : feature.starts_on ? `${feature.name} starts on ${formatDate(feature.starts_on)}` : `${feature.name} is not part of your agency’s package`;
  const ask = feature?.may_ask ? '' : feature?.administrators.length ? `Ask ${feature.administrators.join(' or ')}.` : 'Ask your agency administrator.';
  return (
    <Page>
      <Nothing title={title} action={feature?.may_ask ? <Link to="/setup/package?ask=1"><Button type="primary">Ask SupportSync</Button></Link> : <Link to="/"><Button>Go to Home</Button></Link>}>
        {feature ? `${feature.description} ` : ''}{ask}
      </Nothing>
    </Page>
  );
}
