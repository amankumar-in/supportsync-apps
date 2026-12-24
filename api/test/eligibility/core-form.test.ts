import { describe, expect, it } from 'vitest';
import { buildCoreForm, readCoreForm } from '../../src/modules/eligibility/transports.js';

describe('the HTTP MIME multipart form of the direct connection', () => {
  const x12 = 'ISA*00*          *00*~\r\nGS*HS~';
  const body = buildCoreForm({ x12, payloadId: 'zz-1', at: new Date('2026-12-24T10:00:00.000Z'), username: 'zztest', password: 'zz\r\npass', senderId: 'ZZS', receiverId: 'ZZR' }, 'ZZBOUND');

  it('writes each field as a part and keeps the message unchanged', () => {
    expect(body).toContain('Content-Disposition: form-data; name="UserName"\r\n\r\nzztest\r\n');
    expect(body).toContain('name="TimeStamp"\r\n\r\n2026-12-24T10:00:00Z\r\n');
    // A field of one line cannot start a new part.
    expect(body).toContain('name="Password"\r\n\r\nzz pass\r\n');
    expect(body.endsWith('--ZZBOUND--\r\n')).toBe(true);
    expect(readCoreForm(body)).toMatchObject({ payload: x12, payloadId: 'zz-1' });
  });
});
