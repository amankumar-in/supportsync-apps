// The supervisor co-signs the note from the note itself.
export default async ({ p, shot, state, base, text, said }) => {
  await p.goto(`${base}/notes/${state.noteId}`); await p.waitForTimeout(4000); await shot('13-cosign-note');
  console.log('buttons:', (await p.locator('.ss-page button:visible, main button:visible').allInnerTexts()).filter(Boolean).join(' | ').slice(0, 500));
  if (process.env.LOOK) return;
  await p.getByRole('button', { name: /co-sign/i }).first().click(); await p.waitForTimeout(1500); console.log('dialog:', (await text()).slice(0, 700));
  const d = p.locator('.ant-modal:visible').last(); for (const c of await d.locator('.ant-checkbox-wrapper:visible').all()) await c.click();
  await d.locator('.ant-btn-primary').last().click(); await p.waitForTimeout(4000); console.log('said:', await said());
};
