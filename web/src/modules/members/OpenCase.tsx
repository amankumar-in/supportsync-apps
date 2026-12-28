// A member without a case: the button that opens one here, with the program, the plan and the manager asked in one form. Whoever may not open a case is sent to the referrals, where one opens.
import { useQueryClient } from '@tanstack/react-query';
import { Button } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';

export function OpenCase({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const [open, setOpen] = useState(false); const client = useQueryClient();
  return (
    <>
      {can('referral.view') && <Link to="/referrals"><Button>Referral inbox</Button></Link>}
      {can('episode.create') && <Button type="primary" onClick={() => setOpen(true)}>Open a case</Button>}
      {open && <RecordForm object="episode" title="Open a case" open defaults={{ member_id: member.id, ...(member.care_manager_id ? { care_manager_id: member.care_manager_id } : {}) }} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); void client.invalidateQueries(); }} />}
    </>
  );
}
