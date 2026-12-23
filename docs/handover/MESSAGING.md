# Messaging: handover (module 10, COMM)

State on 2026-12-23. Branch `claude/project-thread-hekuhj`. The latest `main` is not merged in. Real sending is off; everything uses the simulator.

## Done
- Email as a full channel, organizing the inbox, broadcasts, templates with approval and versions, office hours, assignment rules, message Setup.
- Staff notices outside the app name no member and quote nothing.
- Texting safety, server side: numbers of the agency (`messaging/numbers.ts`), incoming texts and pictures (`text-in.ts`), opt-out with its method, one call task for a message that did not arrive, "do not call me" kept on the number, "No reply" on appointments, no billing words in appointment templates, who else has a number.

## Texting safety: finished on 2026-12-23 (branch `area/member-website`)
The screens were looked at (computer, phone, dark), every rule has a test, and Numbers has a help article and a line in CLAUDE.md.

## Left, in order
1. Old look: `Dialogs.tsx` (snooze, merge, link, task) and the warnings in `Conversation.tsx`.
2. Open COMM rows against the code: 057, 060, 067, 069, 071, 111, 115, 124, 128, 130.
3. `mayDiscussCare` (`portal/access.ts`): ask it before care details go to a helper or relative. Write no second rule.
4. Help for templates, Setup, broadcasts, discreet notices and staff-assisted members; figures for the messaging reports.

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
