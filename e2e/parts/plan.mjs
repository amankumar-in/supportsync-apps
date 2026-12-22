// Phase 7: the care plan, written on the member's care plan tab.
export default async ({ p, shot, state, base, text, said }) => {
  await p.goto(`${base}/o/member/${state.memberId}?group=care&tab=chart-care-plan`); await p.waitForTimeout(4500);
  const d = () => p.locator('.ant-modal:visible, .ant-drawer:visible').last();
  const area = (name) => p.locator('.clp-domain, .clp-area, li, .ant-list-item, tr, div').filter({ hasText: new RegExp(`^${name}`) }).filter({ has: p.getByRole('button', { name: 'No need' }) }).last();
  const mode = process.env.DO ?? 'look';
  if (mode === 'look') {
    await area('Physical and developmental health').getByRole('button', { name: 'Add goal' }).click(); await p.waitForTimeout(1500); console.log('[add goal]', (await text()).slice(0, 2000)); await shot('16-plan-add-goal');
    await p.keyboard.press('Escape'); await p.waitForTimeout(800);
    await area('Mental health').getByRole('button', { name: 'No need' }).click(); await p.waitForTimeout(1500); console.log('[no need]', (await text()).slice(0, 900)); await shot('16-plan-no-need');
  }
  if (mode === 'goals') {
    const goals = [
      ['Physical and developmental health', 'Diabetes visits are missed and blood sugar is not checked regularly.', 'Ms. Quintero attends her diabetes visits and checks her blood sugar as her clinic asked.', 'Quiero llegar a mis citas y no sentirme tan cansada.'],
      ['Housing', 'Housing paperwork for her apartment recertification is unfinished.', 'Ms. Quintero turns in her complete housing recertification packet before it is due.', 'No quiero perder mi apartamento.'],
    ];
    for (const [name, need, goal, words] of goals) {
      await area(name).getByRole('button', { name: 'Add goal' }).click(); await p.waitForTimeout(1200);
      await d().getByLabel(/Need or problem/).fill(need); await d().getByLabel(/^Goal/).fill(goal); await d().getByLabel(/In the member’s own words/).fill(words);
      await d().getByRole('button', { name: 'Add goal' }).click(); await p.waitForTimeout(2500); console.log(`[goal: ${name}]`, await said());
    }
    for (const name of ['Mental health', 'Dementia', 'Substance use disorder', 'Long-term services and supports', 'Oral health', 'Palliative care', 'Community-based and social services']) {
      await area(name).getByRole('button', { name: 'No need' }).click(); await p.waitForTimeout(1500);
      if (await p.locator('.ant-modal:visible, .ant-popover:visible, .ant-popconfirm:visible').count()) { const pop = p.locator('.ant-modal:visible, .ant-popover:visible').last(); console.log('[no need asks]', (await pop.innerText()).replace(/\n+/g, ' | ').slice(0, 300)); const input = pop.locator('textarea, input[type=text]').first(); if (await input.count()) await input.fill('Asked in the assessment; no need identified.'); await pop.locator('.ant-btn-primary').last().click(); await p.waitForTimeout(1200); }
    }
    await shot('16-plan-areas'); console.log('[top]', (await p.locator('.ss-page').first().innerText()).replace(/\n+/g, ' | ').slice(560, 1500));
  }
  if (mode === 'rest') {
    const mh = area('Mental health'); if (await mh.count()) { await mh.getByRole('button', { name: 'No need' }).click(); await p.waitForTimeout(1500); }
    console.log('[goals section]', (await p.locator('.ss-page').first().innerText()).replace(/\n+/g, ' | ').match(/GOALS AND ACTIONS.*?CARE TEAM/)?.[0].slice(0, 1200));
    await p.getByRole('button', { name: /Add an action|Add action/ }).first().click(); await p.waitForTimeout(1300); console.log('[action dialog]', (await text()).slice(0, 1200)); await shot('16-plan-action');
  }
  if (mode === 'actions') {
    const acts = ['Call the clinic with her to book the next diabetes visit and arrange a ride.', 'Go through the recertification packet with her and list what is missing.'];
    for (const [i, what] of acts.entries()) {
      await p.getByRole('button', { name: 'Add an action' }).first().click(); await p.waitForTimeout(1200);
      await d().getByLabel(/What will be done/).fill(what); await d().getByRole('button', { name: 'Add action' }).click(); await p.waitForTimeout(2500); console.log(`[action ${i + 1}]`, (await said()).slice(0, 200));
    }
    console.log('[still needed]', (await p.locator('.ss-page').first().innerText()).replace(/\n+/g, ' | ').match(/Before this plan can be sent for approval.*?goals,/)?.[0]);
    await p.locator('section, .ant-card, div').filter({ hasText: /^TAKING PART IN THE PLAN/ }).last().getByRole('button', { name: 'Record' }).click().catch(async () => { await p.getByRole('button', { name: 'Record', exact: true }).first().click(); });
    await p.waitForTimeout(1300); console.log('[participation dialog]', (await text()).slice(0, 1200)); await shot('16-plan-participation');
  }
  if (mode === 'finish') {
    if (!process.env.SKIPACTION) { await p.getByRole('button', { name: 'Add an action' }).last().click(); await p.waitForTimeout(1200);
      await d().getByLabel(/What will be done/).fill('Go through the recertification packet with her and list what is missing.'); await d().getByRole('button', { name: 'Add action' }).click(); await p.waitForTimeout(2500); }
    console.log('[buttons]', (await p.locator('.ss-page button:visible').allInnerTexts()).filter(Boolean).slice(-16).join(' | '));
    await p.locator('button:visible').filter({ hasText: /^Record$/ }).first().click(); await p.waitForTimeout(1300); console.log('[participation dialog]', (await text()).slice(0, 1200)); await shot('16-plan-participation');
  }
  if (mode === 'send') {
    await p.locator('button:visible').filter({ hasText: /^Record$/ }).first().click(); await p.waitForTimeout(1300);
    await d().getByText('Yes', { exact: true }).click(); await d().getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(2500);
    console.log('[still needed]', (await p.locator('.ss-page').first().innerText()).replace(/\n+/g, ' | ').match(/Before this plan can be sent for approval.*?goals,/)?.[0] ?? 'nothing');
    await p.getByRole('button', { name: 'Submit for approval' }).click(); await p.waitForTimeout(1500); console.log('[send dialog]', (await text()).slice(0, 900)); await shot('16-plan-send');
    if (await p.locator('.ant-modal:visible').count()) { await d().locator('.ant-btn-primary').last().click(); await p.waitForTimeout(3500); }
    console.log('[after send]', await said(), '|', (await p.locator('.ss-page').first().innerText()).replace(/\n+/g, ' | ').match(/Care plan CP-.{0,300}/)?.[0]);
  }
};
