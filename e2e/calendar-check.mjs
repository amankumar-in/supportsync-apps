import { chromium } from 'playwright';
const S = 'shots';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = []; p.on('pageerror', (e) => errs.push(String(e.stack).slice(0, 600))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
await p.goto('http://localhost:5183/sign-in');
await p.getByLabel('Email', { exact: true }).fill(process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto('http://localhost:5183/calendar/week/2026-12-21'); await p.waitForLoadState('networkidle');
// click an empty slot Wednesday 2pm
const col = p.locator('[data-col="3"]'); const box = await col.boundingBox();
await p.locator('.cal-tg-scroll').evaluate((el) => { el.scrollTop = 8 * 48; });
const b2 = await col.boundingBox();
await p.mouse.click(b2.x + 40, b2.y + 14 * 48 + 5);
await p.waitForTimeout(600); await p.screenshot({ path: `${S}/i1_quick.png` });
await p.keyboard.type('ZZTEST planning huddle');
await p.locator('.cal-quick-kinds').getByText('Event', { exact: true }).click();
await p.waitForTimeout(300);
await p.locator('.cal-quick').getByRole('button', { name: 'Save' }).click();
await p.waitForTimeout(1500); await p.screenshot({ path: `${S}/i2_saved.png` });
// open the existing appointment
await p.getByText('Care management visit').first().click(); await p.waitForTimeout(1200);
await p.screenshot({ path: `${S}/i3_details.png` });
await p.getByRole('button', { name: 'Edit' }).click(); await p.waitForTimeout(1500);
await p.screenshot({ path: `${S}/i4_editor.png` });
await p.getByRole('tab', { name: 'Find a time' }).click(); await p.waitForTimeout(1500);
await p.screenshot({ path: `${S}/i5_find.png` });
console.log(errs.join('\n---\n'));
await b.close();
