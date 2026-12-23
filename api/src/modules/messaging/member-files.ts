// A file a member or helper sent is "Member reported - not verified" until a named staff member says they checked it (COMM-103).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { addEvent, threadFor } from './service.js';

defineAction({
  name: 'verify_message_file', title: 'Mark a member file as checked', effect: 'change', permission: ['conversation.edit'],
  description: 'Records that a staff member checked a file the member or a helper sent.',
  input: z.object({ message_id: z.string().uuid().describe('The message.'), file_id: z.string().uuid().describe('The file in it.') }),
  run: async (ctx, input) => {
    const [m] = await openTags('messages', () => query<{ thread_id: string; direction: string; attachments: Array<{ id: string; name: string }> }>(`select thread_id, direction, attachments from msg_message where id = $1 and agency_id = $2 and deleted_at is null`, [input.message_id, ctx.agency.id]));
    if (!m) throw notFound('Message');
    await threadFor(ctx, m.thread_id, 'edit');
    const file = m.attachments.find((f) => f.id === input.file_id);
    if (!file || m.direction !== 'in') throw badRequest('Only a file that came in can be marked as checked.');
    await query(`update msg_message set meta = jsonb_set(meta, '{verified}', coalesce(meta->'verified', '{}'::jsonb) || jsonb_build_object($3::text, jsonb_build_object('name', $4::text, 'at', $5::timestamptz))) where id = $1 and agency_id = $2`,
      [input.message_id, ctx.agency.id, input.file_id, ctx.user.name, now()]);
    await addEvent(ctx.agency.id, m.thread_id, `${ctx.user.name} checked the file ${file.name}.`, { id: ctx.user.id, name: ctx.user.name });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'conversation', recordId: m.thread_id, summary: 'Checked a file the member sent', ip: ctx.ip });
    return { ok: true };
  },
});
