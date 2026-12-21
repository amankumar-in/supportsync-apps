// Phase 8: a visit booked from the case's Appointments tab; VIDEO=1 makes it a video visit.
export default async ({ p, shot, state, save, base, text, said }) => {
  await p.goto(`${base}/o/episode/${state.episodeId}?tab=appointments`); await p.waitForTimeout(4000);
  await p.getByRole('button', { name: /Book appointment/ }).first().click(); await p.waitForTimeout(2500);
  const d = p.locator('.ant-modal:visible, .ant-drawer:visible, .cal-editor').last();
  console.log('[when]', (await text()).match(/WHEN.{0,120}/)?.[0]);
  await p.locator('.ant-select:visible').filter({ hasText: 'Choose a type' }).first().click({ force: true }); await p.waitForTimeout(600);
  console.log('[types]', (await p.locator('.ant-select-dropdown:visible .ant-select-item-option').allInnerTexts()).join(' / ').slice(0, 400));
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: process.env.TYPE ?? (process.env.VIDEO ? 'ideo' : 'visit') }).first().click(); await p.waitForTimeout(800);
  await d.getByText(process.env.VIDEO ? 'Video visit' : 'Member’s home', { exact: true }).click(); await p.waitForTimeout(800);
  await shot(process.env.VIDEO ? '19-video-visit-editor' : '19-visit-editor'); console.log('[filled]', (await text()).slice(0, 900));
  await d.getByRole('button', { name: 'Save' }).first().click(); await p.waitForTimeout(3500);
  if (await p.locator('.ant-modal:visible').count()) { console.log('[asks]', (await p.locator('.ant-modal:visible').last().innerText()).replace(/\n+/g, ' | ').slice(0, 900)); await shot('19-visit-asks'); }
  console.log('said:', await said());
};
