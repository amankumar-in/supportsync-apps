// The approvals that belong to one coverage: the same member with the same payer (MEMB-039; precedent: Salesforce Health Cloud, coverage benefits).
import type { RecordRow } from '../../lib/types';
import { ObjectListPage } from '../../platform/ObjectListPage';

export function CoverageAuthorizations({ coverage }: { coverage: RecordRow }) {
  const own = { member_id: String(coverage.member_id), payer_id: String(coverage.payer_id) };
  return <ObjectListPage object="authorization" embedded openCreated fixedFilters={Object.entries(own).map(([field, value]) => ({ field, op: 'eq' as const, value }))} defaults={{ ...own, coverage_id: coverage.id }} />;
}
