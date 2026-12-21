// Fresh case, part 1 continued: apply the file already received (with the screen's "layout not confirmed" tick) and find the new case.
import { open, state, save, base } from './_fresh_lib.mjs';
const { b, p, ok, shot, errs } = await open();
const applied = await ok('POST', `/api/exchange/files/${state.fileId}/apply`, { acknowledgeNotConfirmed: true });
console.log('applied', JSON.stringify(applied.appliedNow ?? applied.file?.status).slice(0, 400));
const members = await ok('POST', '/api/o/member/query', { pageSize: 5, filters: [{ field: 'cin', op: 'eq', value: state.cin }] });
const member = members.records[0]; if (!member) throw new Error('the member was not created');
const eps = await ok('POST', '/api/o/episode/query', { pageSize: 5, filters: [{ field: 'member_id', op: 'eq', value: member.id }] });
const refs = await ok('POST', '/api/o/referral/query', { pageSize: 5, filters: [{ field: 'member_id', op: 'eq', value: member.id }] });
state.memberId = member.id; state.memberName = member._name; state.episodeId = eps.records[0]?.id ?? null; state.referralId = refs.records[0]?.id ?? null; save();
const r = refs.records[0];
console.log('member', member.number, member._name, '| episode', eps.records[0]?.number, eps.records[0]?.stage, '| referral', r?.number, r?.status, '| source org', r?._labels?.source_organization_id ?? null, '| ack by', r?.acknowledge_by ?? null);
await p.goto(`${base}/exchange/files/${state.fileId}`); await shot('01-file-applied');
console.log('errors', errs.join(' | ') || 'none'); await b.close();
