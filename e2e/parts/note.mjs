// The first ECM service: the step's link opens a new note for the member and case; the note is written and signed.
export default async ({ p, shot, state, save, base, text, said }) => {
  const dump = async (label, chars = 2200) => console.log(`[${label}] at`, new URL(p.url()).pathname.replace(/[0-9a-f-]{36}/, 'ID'), '|', (await p.locator('.ss-page, main').first().innerText()).replace(/\n+/g, ' | ').slice(0, Number(process.env.CHARS ?? chars)));
  if (!state.noteId || process.env.NEW) {
    await p.goto(`${base}/notes/new?member=${state.memberId}&episode=${state.episodeId}`); await p.waitForTimeout(3500);
    console.log('date of service prefilled:', await p.getByLabel('Date of service').inputValue().catch(() => '?'));
    await p.getByLabel('Type of note').click(); await p.waitForTimeout(600);
    console.log('types:', (await p.locator('.ant-select-dropdown:visible .ant-select-item-option').allInnerTexts()).join(', '));
    await p.keyboard.type(process.env.TYPE ?? 'Home visit'); await p.waitForTimeout(500); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
    console.log('type chosen:', await p.locator('.ant-form-item').filter({ hasText: 'Type of note' }).locator('.ant-select-selection-item, .ant-select-content').first().innerText().catch(() => '?'));
    if (!(await p.getByLabel('Date of service').inputValue())) { await p.getByLabel('Date of service').click(); await p.locator('.ant-picker-dropdown:visible .ant-picker-today-btn, .ant-picker-dropdown:visible .ant-picker-now-btn').first().click(); }
    await p.locator('label, .ant-radio-wrapper, [role=radio]').filter({ hasText: 'Progress note' }).first().click(); await shot('12-note-new');
    await p.getByRole('button', { name: 'Start writing' }).click(); await p.waitForURL(/notes\/[0-9a-f-]{36}/); await p.waitForTimeout(3000);
    state.noteId = new URL(p.url()).pathname.match(/notes\/([0-9a-f-]{36})/)[1]; save();
  } else { await p.goto(`${base}/notes/${state.noteId}`); await p.waitForTimeout(3500); }
  if (process.env.LOOK) { await shot('12-note-editor'); await dump('editor', 3000); return; }
  if (!process.env.FILLED) {
  const choose = async (id, value) => { await p.locator(`#${id}`).click(); await p.waitForTimeout(400); await p.keyboard.type(value); await p.waitForTimeout(600); await p.keyboard.press('Enter'); await p.waitForTimeout(400); };
  await p.locator('#cln-minutes').fill('45');
  await choose('cln-method', 'In person'); await choose('cln-place', '12'); await p.keyboard.press('Escape');
  await choose('cln-core', 'Comprehensive'); await p.keyboard.press('Escape');
  const area = async (label, value) => { await p.getByLabel(new RegExp(label)).first().fill(value); };
  await area('Purpose of the contact', 'First ECM visit after she agreed to take part: explain the program, learn what she wants help with.');
  await area('What happened', 'Met Ms. Quintero at home. Went over what ECM is, who her lead care manager is and how to reach us. She wants help keeping her diabetes appointments and finishing her housing paperwork. Reviewed her medicines list with her.');
  await area('Next steps', 'Schedule the comprehensive assessment this week. Call her clinic to confirm the next diabetes visit.');
  }
  await p.waitForTimeout(3500); await shot('12-note-filled'); console.log('save state:', await p.locator('.cln-save').first().innerText().catch(() => '?'));
  await dump('filled', 3200);
  if (process.env.NOSIGN) return;
  await p.getByRole('button', { name: 'Review and sign' }).click(); await p.waitForTimeout(2500); await shot('12-note-sign-dialog'); console.log('[sign dialog]', (await text()).slice(0, 1800));
  const d = p.locator('.ant-modal:visible').last();
  const box = await d.getByRole('button', { name: /Sign and lock|Sign and send/ }).boundingBox(); console.log('sign button in view:', box ? box.y + box.height <= 1000 : false, JSON.stringify(box));
  for (const c of await d.locator('.ant-checkbox-wrapper:visible').all()) await c.click();
  await d.getByRole('button', { name: /Sign and lock|Sign and send/ }).click(); await p.waitForTimeout(5000); console.log('said:', await said()); await shot('12-note-signed');
};
