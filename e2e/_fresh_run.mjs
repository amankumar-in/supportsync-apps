// Runs one small part of the fresh-case walk. Usage: node --env-file=../.env _fresh_run.mjs --live parts/NAME.mjs [--phone]
import { open, state, save, base, OUT, where } from './_fresh_lib.mjs';
import path from 'node:path';
const file = process.argv.find((a) => a.endsWith('.mjs') && !a.endsWith('_fresh_run.mjs'));
const h = await open({ phone: process.argv.includes('--phone'), role: process.argv.find((a) => a.startsWith('--as='))?.slice(5) ?? 'admin' });
const text = async (sel = '.ant-modal:visible, .ant-drawer:visible') => (await h.p.locator(sel).last().innerText().catch(() => '(none)')).replace(/\n+/g, ' | ');
const said = async () => (await h.p.locator('.ant-message-notice, .ant-notification-notice, .ant-alert, .ant-form-item-explain-error').allInnerTexts()).join(' | ').slice(0, 700);
try { await (await import(path.resolve(file))).default({ ...h, state, save, base, OUT, text, said }); }
catch (e) { console.log('STOPPED:', String(e).slice(0, 700)); await h.shot('zz-stopped'); console.log('on screen:', (await said())); }
if (state.episodeId) await where(h.ok).catch((e) => console.log('workflow not read:', String(e).slice(0, 200)));
console.log('errors', [...new Set(h.errs)].join(' | ') || 'none'); await h.b.close();
