export default async ({ p, shot, state, base }) => {
  await p.goto(`${base}/o/episode/${state.episodeId}?tab=workflow`); await p.waitForTimeout(3500); await shot('05-workflow');
  console.log((await p.locator('.wf-now, .wf-current, .ss-record').first().innerText()).replace(/\n+/g, ' | ').slice(0, 1800));
};
