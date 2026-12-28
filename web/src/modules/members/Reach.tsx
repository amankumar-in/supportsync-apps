// How to reach a member, first on their "Details and family": the numbers and what is allowed on each, the language, the home, and how it is safe. A press on a value changes it.
import { Button } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { REACH_FIRST, REACH_GROUPS } from '../../lib/member-reach';
import type { FieldDef, RecordRow } from '../../lib/types';
import { FieldGroups, sectionsOf } from '../../platform/RecordDetails';
import { RecordForm } from '../../platform/RecordForm';
import { Panel } from '../../ui/Page';
import { ConfidentialAddressActions } from './ConfidentialAddress';

export function Reach({ member }: { member: RecordRow }) {
  const { object, can } = useMeta(); const def = object('member'); const [all, setAll] = useState(false); if (!def) return null; const mayEdit = can('member.edit');
  const seen = new Map(sectionsOf(def, member, can).flatMap((s) => s.fields).map((f) => [f.key, f] as const)); const of = (keys: string[]) => keys.map((k) => seen.get(k)).filter((f): f is FieldDef => Boolean(f));
  const called = String(member.preferred_name || member.first_name || 'this member');
  return (
    <Panel title={`How to reach ${called}`} extra={mayEdit && <Button type="link" onClick={() => setAll(true)}>Edit all</Button>}>
      <FieldGroups def={def} record={member} canEdit={mayEdit} onOwner={() => undefined} always={REACH_FIRST} groups={[
        { key: 'phones', label: 'Phone and messages', fields: of(REACH_GROUPS.phones) }, { key: 'language', label: 'Language', fields: of(REACH_GROUPS.language) },
        { key: 'home', label: 'Home', fields: of(REACH_GROUPS.home), extra: member.confidential_address === true ? <span className="mpp-acts"><ConfidentialAddressActions member={member} /></span> : undefined },
        { key: 'safe', label: 'What keeps this person safe', fields: of(REACH_GROUPS.safe) },
      ]} />
      <RecordForm object="member" open={all} record={member} focus="phone" onClose={() => setAll(false)} />
    </Panel>
  );
}
