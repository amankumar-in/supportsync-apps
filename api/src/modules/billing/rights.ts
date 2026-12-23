// Billing rights that became their own (BILL-273). Whoever could do the work before keeps the right, once per agency; after that the agency decides.
import { registerDdl } from '../../platform/ddl.js';

const SPLIT: Array<{ right: string; from: string[] }> = [
  { right: 'billing.correct', from: ['billing.submit'] }, { right: 'billing.request_write_off', from: ['billing.post'] }, { right: 'billing.approve_setup', from: ['setup.agency', 'billing.write_off'] },
];
export const SPLIT_RIGHTS = `with todo as (insert into startup_step (key, agency_id) select 'billing_split_rights', id from agency where created_at < '2026-12-26' on conflict do nothing returning agency_id)
   update role r set permissions = r.permissions || add.rights from (select r2.id, array_agg(s.right_key) as rights from role r2 join (values ${SPLIT.map((s) => `('${s.right}', array[${s.from.map((f) => `'${f}'`).join(', ')}])`).join(', ')}) as s(right_key, had)
     on r2.permissions && s.had and not s.right_key = any(r2.permissions) where r2.agency_id in (select agency_id from todo) group by r2.id) add where r.id = add.id`;
registerDdl(SPLIT_RIGHTS);
