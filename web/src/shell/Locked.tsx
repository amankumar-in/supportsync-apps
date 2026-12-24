// The page of a feature the agency's package does not hold (CONS-196). Precedents: Salesforce and HubSpot locked-feature pages.
import { Button, Spin } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { Nothing, Page } from '../ui/Page';

interface Locked { name: string; description: string; administrators: string[] }

export function LockedPage({ module }: { module: string }) {
  const [feature, setFeature] = useState<Locked | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { void api<Locked>('/api/actions/show_locked_feature', { json: { module } }).then(setFeature).catch(() => setFailed(true)); }, [module]);
  if (!feature && !failed) return <div className="ss-center-block"><Spin /></div>;
  const ask = feature?.administrators.length ? `Ask ${feature.administrators.join(' or ')}.` : 'Ask your agency administrator.';
  return (
    <Page>
      <Nothing title={feature ? `${feature.name} is not part of your agency’s package` : 'This feature is not part of your agency’s package'} action={<Link to="/"><Button>Go to Home</Button></Link>}>
        {feature ? `${feature.description} ` : ''}{ask}
      </Nothing>
    </Page>
  );
}
