// Phase 8: a visit booked from the case's Appointments tab; VIDEO=1 makes it a video visit.
export default async ({ p, shot, state, save, base, text, said }) => {
  await p.goto(`${base}/o/episode/${state.episodeId}?tab=appointments`); await p.waitForTimeout(4000);
  await p.locator('button:visible').filter({ hasText: /New appointment|Book|Add appointment|Schedule/ }).first().click(); await p.waitForTimeout(2500);
  console.log('[dialog]', (await text()).slice(0, Number(process.env.CHARS ?? 2000))); await shot('19-visit-dialog');
};
