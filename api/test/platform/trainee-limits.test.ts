// Somebody in training reads on the screen and takes nothing away: no print, download or export, under any address and through any action (WORK-133).
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

Object.assign(process.env, { DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test' });
const { assertTraineeAction, assertTraineeStays, takesAway } = await import('../../src/platform/trainee-limits.js');

const ME = 'user-trainee';
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : e.name.endsWith('.ts') ? [`${dir}/${e.name}`] : []));

describe('what a trainee may take away', () => {
  it('refuses paper and files, and leaves reading alone', () => {
    for (const url of ['/api/documents/1/content?download=1', '/api/documents/1/content?reason=x&print=1', '/api/documents/zip', '/api/clinical/responses/1/pdf', '/api/clinical/responses/1/print', '/api/orders/1/requisition', '/api/meds/record/1/pdf?month=2026-12',
      '/api/health-exchange/records/1/original', '/api/calendar/calendars/1/export.ics', '/api/plan-forms/1/copy-sheet', '/api/reports/1/export', '/api/workforce/training/compliance.csv', '/api/workforce/training/transcript/somebody-else', '/api/workforce/supervision/hours/somebody-else/file',
      '/api/actions/record_print', '/api/actions/export_calendar', '/api/actions/record_chart_print']) expect(takesAway(url, ME), url).toBe(true);
    for (const url of ['/api/documents/1/content', '/api/documents/1/content?reason=print', '/api/o/member/1', '/api/actions/create_task', '/api/actions/list_data', '/api/visits/1/live-transcript', '/api/workforce/supervision/hours/somebody-else', '/api/reports', '/api/forms/packets',
      `/api/workforce/training/transcript/${ME}?format=pdf`, `/api/workforce/supervision/hours/${ME}/file`]) expect(takesAway(url, ME), url).toBe(false);
  });
  it('follows the role, also a copy of it under another name', () => {
    expect(() => assertTraineeStays({ key: 'trainee' }, '/api/documents/zip', ME)).toThrow(/supervisor/);
    expect(() => assertTraineeStays({ key: 'msw_intern', based_on: 'trainee' }, '/api/documents/zip', ME)).toThrow(/supervisor/);
    expect(() => assertTraineeStays({ key: 'case_manager' }, '/api/documents/zip', ME)).not.toThrow();
    expect(() => assertTraineeAction({ role: { key: 'trainee' } }, 'export_calendar')).toThrow(/supervisor/);
    expect(() => assertTraineeAction({ role: { key: 'trainee' } }, 'create_task')).not.toThrow();
  });
  it('covers every PDF, spreadsheet and print address of the staff app', () => {
    const routes = [...files('src/routes'), ...files('src/modules')].flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/(?:app\.(?:get|post)(?:<[^(]*>)?|\bfile)\('(\/api\/[^']+)'/g)].map((m) => m[1]!));
    expect(routes.length).toBeGreaterThan(300);
    const paper = routes.filter((r) => /\/(pdf|print|zip|export|copy-sheet|requisition|labels)$|\.(csv|xlsx|ics)$/.test(r) && !/^\/api\/(public|portal|console)\//.test(r));
    expect(paper.length).toBeGreaterThan(15);
    expect(paper.filter((r) => !takesAway(r, ME))).toEqual([]);
  });
});

describe('a role the agency copied', () => {
  it('is judged by the role it is a copy of, everywhere', () => {
    // `role.key === 'trainee'` is false for a copy, so each limit asks isTraineeRole, or coalesce(r.based_on, r.key) in SQL.
    const slips = [...files('src/modules'), ...files('src/routes'), ...files('src/platform'), ...files('src/lib')].flatMap((f) => (/(role\.key|\br\.key|role_key) ?(===?|!==|<>) ?'trainee'/.test(readFileSync(f, 'utf8').replaceAll(/coalesce\(r\.based_on, r\.key\)/g, '')) ? [f] : []));
    expect(slips.filter((f) => !f.endsWith('billing/store.ts'))).toEqual([]);
  });
});
