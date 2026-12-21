// Completes one open step from the case's workflow tab. STEP=part of the title, OUTCOME=choice, YESNO=Yes|No, FILL="Label=value;Label=value"
export default async ({ p, shot, state, base, text, said }) => {
  await p.goto(`${base}/o/episode/${state.episodeId}?tab=workflow`); await p.waitForTimeout(3500);
  const card = p.locator('.wf-step, .wf-step-card, .wf-decision, .ant-card').filter({ hasText: process.env.STEP }).last();
  const direct = process.env.OUTCOME ? card.getByRole('button', { name: process.env.OUTCOME, exact: true }) : null;
  if (direct && await direct.count()) await direct.first().click(); else await card.getByRole('button', { name: /Complete$|Decide$|Record$/ }).first().click();
  await p.waitForTimeout(1500);
  const dialog = p.locator('.ant-modal:visible').last();
  if (await dialog.count()) {
    console.log('dialog:', (await text()).slice(0, 700));
    if (process.env.OUTCOME && await dialog.getByText(process.env.OUTCOME, { exact: true }).count()) await dialog.getByText(process.env.OUTCOME, { exact: true }).first().click();
    if (process.env.YESNO) await dialog.getByText(process.env.YESNO, { exact: true }).first().click();
    for (const pair of (process.env.FILL ?? '').split(';').filter(Boolean)) { const [label, value] = pair.split('='); await dialog.getByLabel(new RegExp(label)).first().fill(value); }
    if (process.env.SHOT) await shot(process.env.SHOT);
    await dialog.locator('.ant-btn-primary').last().click(); await p.waitForTimeout(3000);
  }
  console.log('said:', await said());
};
