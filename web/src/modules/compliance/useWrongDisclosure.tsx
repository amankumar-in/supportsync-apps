// After information was logged as sent without a consent or other legal basis: the next step is a privacy incident, opened with what is already known.
import { App } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { ReportConcern, type ConcernFacts } from './ReportConcern';

export function useWrongDisclosure() {
  const { modal } = App.useApp(); const { can } = useMeta(); const [facts, setFacts] = useState<ConcernFacts | null>(null);
  const ask = (d: { number: string; memberId?: string | null; on?: string; why?: string; mistake?: boolean }, done?: () => void) => {
    modal.confirm({
      title: `${d.number} logged without a legal basis`, content: 'The privacy officer decides whether this is a breach.', okText: 'Report privacy incident', cancelText: 'Not now', onCancel: done,
      onOk: () => setFacts({ category: d.mistake ? 'sent_to_the_wrong_person' : 'shared_without_consent_or_other_legal_basis', occurred_on: d.on, phi_involved: 'yes', member_ids: d.memberId && can('member.view') ? [d.memberId] : undefined, what_happened: `Information was sent without a consent or other legal basis. Disclosure log entry: ${d.number}.${d.why ? ` ${d.why}` : ''}` }),
    });
  };
  return { ask, panel: facts && ((done?: () => void) => <ReportConcern facts={facts} onClose={() => { setFacts(null); done?.(); }} />) };
}
