// Where a workflow step that says "prepare the plan's form" opens: the plan's forms for that referral, member or case.
import { ArrowLeftOutlined } from '@ant-design/icons';
import { Alert, Typography } from 'antd';
import { Link, useSearchParams } from 'react-router';
import '../../styles/planforms.css';
import { KIND } from './api';
import { PlanFormsCard } from './PlanFormsCard';

export function PlanFormsForPage() {
  const [params] = useSearchParams();
  const subject = { memberId: params.get('member'), referralId: params.get('referral'), episodeId: params.get('episode') };
  const kinds = (params.get('kind') ?? '').split(',').filter((k) => k in KIND);
  const back = subject.referralId ? { to: `/referrals/${subject.referralId}`, label: 'The referral' } : subject.memberId ? { to: `/o/member/${subject.memberId}`, label: 'The member' } : subject.episodeId ? { to: `/o/episode/${subject.episodeId}`, label: 'The case' } : null;
  return (
    <div className="ss-page pf-for">
      <header className="ss-page-head">
        <div>
          {back && <Link to={back.to} className="pf-back"><ArrowLeftOutlined /> {back.label}</Link>}
          <Typography.Title level={3} className="ss-page-title">Plan forms</Typography.Title>
          <Typography.Text type="secondary">The health plan’s and the state’s own forms for this case, completed on their PDF from verified records.</Typography.Text>
        </div>
      </header>
      {!subject.memberId && !subject.referralId && !subject.episodeId
        ? <Alert type="info" showIcon title="Open plan forms from a referral, a member or a case." />
        : <PlanFormsCard subject={subject} kinds={kinds.length ? kinds : undefined} />}
    </div>
  );
}
