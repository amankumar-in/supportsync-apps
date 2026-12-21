// Phase 5: the authorization card on the member's page, reached from the step's link.
export default async ({ p, shot, state, base, text, said }) => {
  await p.goto(`${base}/o/member/${state.memberId}#authorization`); await p.waitForTimeout(4500);
  const card = p.locator('#authorization'); await card.scrollIntoViewIfNeeded(); await shot('14-auth-card');
  console.log('[card]', (await card.innerText()).replace(/\n+/g, ' | ').slice(0, 1500));
  for (const step of (process.env.CLICKS ?? '').split(';').filter(Boolean)) {
    const d = p.locator('.ant-modal:visible').last();
    if (step.startsWith('fill:')) { const [label, value] = step.slice(5).split('='); await d.getByLabel(new RegExp(label)).first().fill(value); }
    else if (step.startsWith('pick:')) { const [label, value] = step.slice(5).split('='); await d.getByLabel(new RegExp(label)).first().click(); await p.waitForTimeout(300); await p.keyboard.type(value); await p.waitForTimeout(500); await p.keyboard.press('Enter'); }
    else if (step.startsWith('text:')) await d.getByText(step.slice(5), { exact: true }).first().click();
    else if (step.startsWith('range:')) { const [from, to] = step.slice(6).split('~'); const inputs = d.locator('.ant-picker-range input'); await inputs.nth(0).click(); await inputs.nth(0).fill(from); await inputs.nth(1).click(); await inputs.nth(1).fill(to); await p.keyboard.press('Enter'); await p.waitForTimeout(400); await d.locator('.ant-modal-title').click(); }
    else if (step.startsWith('date:')) { const [label, value] = step.slice(5).split('='); const f = d.getByLabel(new RegExp(label)).first(); await f.click(); await f.fill(value); await p.keyboard.press('Enter'); }
    else if (step === 'ok') await d.locator('.ant-btn-primary').last().click();
    else await card.getByRole('button', { name: step }).first().click();
    await p.waitForTimeout(2500); console.log(`[${step.slice(0, 24)}]`, (await text()).slice(0, 1500), '| said:', await said());
  }
  await shot('14-auth-after'); console.log('[card after]', (await card.innerText()).replace(/\n+/g, ' | ').slice(0, 1300));
};
