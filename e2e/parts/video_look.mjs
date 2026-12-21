export default async ({ p, ok, shot, state, save, base, text }) => {
  const r = await ok('POST', '/api/o/calendar_event/query', { pageSize: 10, filters: [{ field: 'member_id', op: 'eq', value: state.memberId }], sort: [{ field: 'created_at', dir: 'desc' }] });
  for (const e of r.records) console.log(e.title, '|', e.location_type, '|', e.status, '|', e.start_at, '| type', e._labels?.appointment_type_id, '| auth', e._labels?.authorization_id ?? null, '| program', e._labels?.program_id ?? null, '| episode', e._labels?.episode_id ?? null);
  const v = r.records.find((e) => e.location_type === 'telehealth'); if (v) { state.videoEventId = v.id; save(); }
  const h = r.records.find((e) => e.location_type === 'member_home'); if (h) { state.homeEventId = h.id; save(); }
  await p.goto(`${base}/o/episode/${state.episodeId}?tab=appointments`); await p.waitForTimeout(3500); await shot('19-appointments-tab');
  console.log('[tab]', (await p.locator('.cal-member-tab').innerText()).replace(/\n+/g, ' | ').slice(0, 700));
};
