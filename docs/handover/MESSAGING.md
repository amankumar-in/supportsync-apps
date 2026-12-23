# Messaging: handover (module 10, COMM)

State on 2026-12-23. Branch `claude/project-thread-hekuhj`. The latest `main` is not merged in. Real sending is off; everything uses the simulator.

## Done
- Email as a full channel, organizing the inbox, broadcasts, templates with approval and versions, office hours, assignment rules, message Setup.
- Staff notices outside the app name no member and quote nothing.
- Texting safety, server side: numbers of the agency (`messaging/numbers.ts`), incoming texts and pictures (`text-in.ts`), opt-out with its method, one call task for a message that did not arrive, "do not call me" kept on the number, "No reply" on appointments, no billing words in appointment templates, who else has a number.

## Incomplete: texting safety
1. **Screens nobody has looked at in a browser.** They pass types and lint only: Setup > Numbers, `Permissions.tsx` (agreements, opt-out, details by text), the new side panel (`Details.tsx`), the Messages tab of a record (`RecordMessages.tsx`), "Also on ..." under a number (`AddressNote.tsx`), "Create call task" on a message. Check them at 1440 and 390 pixels, light and dark.
2. **Rules written without a test of their own:** the limits of 1 text a day and 3 a week for a number without a written agreement (COMM-198, 199); the block when a text may cost the member (205); simulator outside production (211); the call task when an urgent text meets the limit (203); "1" or "2" from a phone with reminders for two people (195); texts only to the safe number for the most sensitive members (173); the notice to the conversation's owner (220).
3. No help article for Numbers and no line in CLAUDE.md about them.

## Left, in order
1. The three points above, then mark the tracker.
2. Bring in `main`. Conflicts in `guide.json` or `route-inputs.json`: take main's, then `npm run assistant:inputs`.
3. Old look: `Dialogs.tsx` (snooze, merge, link, task) and the warnings in `Conversation.tsx`.
4. Open COMM rows against the code. Many are built and not marked. Probably missing: 057, 060, 067, 069, 071, 111, 115, 124, 128, 130.
5. `mayDiscussCare` (`portal/access.ts`), once on main: ask it before care details go to a helper or relative. Write no second rule.
6. Help for templates, Setup, broadcasts, discreet notices and staff-assisted members; figures for the messaging reports.

## Known faults and risks
- Real texting works only when `NODE_ENV=production`; elsewhere the simulator always answers.
- The old single number moves to the new table in the start-up step `text_numbers`. It was not tried on a copy of a used database.
- An incoming text that cannot be filed now answers the provider with an error. Before, it was lost silently.
- No full test run was made; only the tests of what was touched.

## Decisions and why
- A person is answered from the number they last wrote to, so a conversation keeps one number.
- Limits without a written agreement are fixed in code, because an agency setting must not loosen a federal limit.
- "1" and "2" are matched by phone number and only to a reminder that really left. With two people on one phone nothing changes and staff see it.
- "No reply" never means absent.
- Names of other people on a number are shown only when the user may open their record; the rest are counted.
