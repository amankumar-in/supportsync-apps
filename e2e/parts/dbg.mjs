export default async ({ ok, state }) => {
  const f = await ok('GET', `/api/o/plan_form/${state.formId}`); const r = f.record ?? f;
  console.log('finalized_at', r.finalized_at, '| browser now', new Date().toISOString(), '| status', r.status);
  const res = await ok('GET', '/api/meta').catch(() => null); console.log('agency tz', res?.agency?.timezone, '| server now', res?.now ?? res?.serverTime ?? '(not given)');
};
