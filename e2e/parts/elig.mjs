export default async ({ p, shot, state, base, said }) => {
  await p.goto(`${base}/eligibility?member=${state.memberId}`); await p.waitForTimeout(2500);
  await p.getByRole('button', { name: 'Check eligibility' }).click(); await p.waitForTimeout(5000); await shot('04-eligibility-result');
  console.log((await p.locator('.elig-result, .ss-page').first().innerText()).replace(/\n+/g, ' | ').slice(300, 1500)); console.log('said:', await said());
};
