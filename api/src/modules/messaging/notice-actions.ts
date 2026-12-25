// The person's own number for notifications, and which notifications the agency calls urgent.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { badRequest } from '../../lib/errors.js';
import { askNoticePhone, confirmNoticePhone, notificationEvents, removeNoticePhone } from './notify.js';
import { messagingSettings, saveMessagingSettings } from './settings.js';

defineAction({ name: 'send_notice_code', title: 'Send code to my mobile number', effect: 'change', permission: [], description: 'Texts a code to the mobile number on which the person wants to get notifications.', input: z.object({ number: z.string().min(7).max(30).describe('The person’s own mobile number') }), run: (ctx, i) => askNoticePhone(ctx, i.number) });
defineAction({ name: 'confirm_notice_code', title: 'Confirm my mobile number', effect: 'change', permission: [], description: 'Confirms the mobile number for notifications with the code that was texted to it.', input: z.object({ code: z.string().min(4).max(10).describe('The code from the text') }), run: (ctx, i) => confirmNoticePhone(ctx, i.code) });
defineAction({ name: 'remove_notice_phone', title: 'Remove my mobile number', effect: 'change', permission: [], description: 'Removes the mobile number for notifications, so that no more are texted.', input: z.object({}), run: (ctx) => removeNoticePhone(ctx) });

defineAction({
  name: 'get_urgent_notifications', title: 'Urgent notifications', effect: 'read', permission: ['setup.agency'], description: 'Which notifications to staff come through quiet hours at this agency.', input: z.object({}),
  run: async (ctx) => { const own = messagingSettings(ctx.agency).urgentEvents; return { events: notificationEvents().filter((e) => !e.always).map((e) => ({ key: e.key, label: e.label, group: e.group, urgent: own[e.key] ?? e.urgent ?? false, standard: e.urgent ?? false })) }; },
});
defineAction({
  name: 'set_urgent_notifications', title: 'Change urgent notifications', effect: 'change', permission: ['setup.agency'], description: 'Sets which notifications to staff come through quiet hours.',
  input: z.object({ events: z.record(z.string().max(60), z.boolean()).describe('By kind of notification: true comes through quiet hours') }),
  run: async (ctx, i) => {
    const known = new Set(notificationEvents().filter((e) => !e.always).map((e) => e.key)); if (Object.keys(i.events).some((k) => !known.has(k))) throw badRequest('This kind of notification does not exist.');
    await saveMessagingSettings(ctx, { urgentEvents: { ...messagingSettings(ctx.agency).urgentEvents, ...i.events } }); return { ok: true };
  },
});
