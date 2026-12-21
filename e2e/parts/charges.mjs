export default async ({ ok, state }) => {
  const r = await ok('POST', '/api/o/service_line/query', { pageSize: 20, filters: [{ field: 'member_id', op: 'eq', value: state.memberId }] });
  for (const l of r.records) console.log(l.number, l.service_code, [l.modifier_1, l.modifier_2].filter(Boolean).join(' '), '| charge', l.charge, 'expected', l.expected, '|', l.status, '| check', l.check_status, '| non-billable why:', l.non_billable_reason, '| holds:', JSON.stringify(l.hold_reasons), '| claim', l._labels?.claim_id ?? null, '\n   findings:', JSON.stringify(l.check_results).slice(0, 900));
};
