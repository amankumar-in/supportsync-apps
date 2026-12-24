// A changed value stands on the screen before the server has answered, and goes back when it is refused (web/src/lib/at-once.ts, web/src/lib/api.ts). NFR-146.
import { QueryClient } from '../../web/node_modules/@tanstack/react-query/build/modern/index.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { showAtOnce, showChangesAtOnce } from '../../web/src/lib/at-once.js';

const A = '11111111-1111-4111-8111-111111111111'; const B = '22222222-2222-4222-8222-222222222222'; const path = `/api/o/task/${A}`;
describe('a change on the screen', () => {
  let client: InstanceType<typeof QueryClient>; const list = ['records', 'task', {}]; const page = ['record', 'task', A];
  beforeEach(() => { client = new QueryClient(); showChangesAtOnce(client); client.setQueryData(list, { rows: [{ id: A, status: 'open', owner_id: 'x', _labels: { owner_id: 'ZZTEST Ana' } }, { id: B, status: 'open' }], total: 2 }); client.setQueryData(page, { id: A, status: 'open', subject: 'Call' }); });
  const rows = () => (client.getQueryData(list) as { rows: Array<Record<string, unknown>> }).rows;
  it('stands in every list and on the page at once, for that record only', () => { const other = rows()[1]; showAtOnce(path, 'PATCH', { status: 'done' }); expect(rows()[0]!.status).toBe('done'); expect(rows()[1]).toBe(other); expect(client.getQueryData(page)).toMatchObject({ status: 'done', subject: 'Call' }); });
  it('goes back when the server refuses it', () => { const back = showAtOnce(path, 'PATCH', { status: 'done' }); back(); expect(rows()[0]!.status).toBe('open'); expect(client.getQueryData(page)).toMatchObject({ status: 'open' }); });
  it('leaves a newer answer of the server alone', () => { const back = showAtOnce(path, 'PATCH', { status: 'done' }); client.setQueryData(page, { id: A, status: 'waiting' }); back(); expect(client.getQueryData(page)).toMatchObject({ status: 'waiting' }); });
  it('never shows a linked person under the earlier name, and nothing for other requests', () => { showAtOnce(path, 'PATCH', { owner_id: 'y' }); expect(rows()[0]!.owner_id).toBe('x'); showAtOnce(path, 'DELETE', { status: 'done' }); showAtOnce(`/api/tasks/${A}/x`, 'PATCH', { status: 'done' }); expect(rows()[0]!.status).toBe('open'); });
});
