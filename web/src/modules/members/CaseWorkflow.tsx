// The workflow of the member's case, on the member: the steps to do, the phases and the deadlines of the case chosen on the Case tab.
// The same part as on the case's own record, so a step is worked in one place.
import { useCase } from './case';
import { CaseChoice } from './CaseChoice';
import { Nothing } from '../../ui/Page';
import { WorkflowTab } from '../workflow/WorkflowTab';

export function CaseWorkflow({ memberId }: { memberId: string }) {
  const q = useCase(memberId); const ep = q.data?.episode;
  if (q.isLoading) return null;
  if (!ep) return <Nothing title="No open case" />;
  return <><CaseChoice cases={q.data!.cases} value={ep.id} /><WorkflowTab key={ep.id} object="episode" recordId={ep.id} /></>;
}
