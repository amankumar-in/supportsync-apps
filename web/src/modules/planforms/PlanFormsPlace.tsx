// The forms of the health plan on a member's Authorization place: what is on hold first, then every form with its state and its next step.
import { FormHoldsCard } from './FormHoldsCard';
import { PlanFormsCard } from './PlanFormsCard';
export function PlanFormsPlace({ memberId, episodeId }: { memberId: string; episodeId: string }) { return <div className="mm-stack plc-stack"><FormHoldsCard episodeId={episodeId} /><PlanFormsCard subject={{ memberId, episodeId }} /></div>; }
