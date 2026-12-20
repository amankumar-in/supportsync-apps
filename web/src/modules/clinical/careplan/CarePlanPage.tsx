import { useNavigate, useParams } from 'react-router';
import { CarePlanView } from './PlanView';

/** One care plan version on its own page (/care-plans/:id). */
export function CarePlanPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  return <div className="ss-page"><CarePlanView key={id} planId={id!} onOpenPlan={(next) => navigate(next ? `/care-plans/${next}` : '/o/care_plan')} /></div>;
}
