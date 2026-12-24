# Messaging: handover (module 10, COMM)

State on 2026-12-24, branch `area/member-website`, `main` merged up to the shared program name. Real sending is off; everything uses the simulator.
Every COMM row carries its verdict and reason in `docs/requirements/tracker.csv`.

## Done
- Email as in a shared inbox: formatting, Cc and Bcc, From by team inbox, signatures, automatic reply, reminder when unanswered, secure email with expiry and withdrawal.
- Rules on new, every and unanswered messages with automatic replies; reply targets; access to a team inbox by role.
- One list of mailboxes, fax lines and phone lines (`messaging/mailboxes.ts`), intake included; saved email, fax PDF or voicemail added by hand.
- Vendor agreements on the agency's record must exist before anything real goes to a person (`vendorMissing`).
- Secure summary to an outside care team member after the may-share check (`messaging/outside-summary.ts`).
- Member details beside a conversation; sends and assignments in the audit log.
- Away note for colleagues, hourly email summary, Spanish detail safeguards, language help notice field, AI wording help on templates, locked sensitive conversations, messages and their files in records packets.
- To send one test email to the address in `MAIL_TEST_RECIPIENTS`, from the built api: `node dist/scripts/send-test-email.js <short name of a demo or practice agency>`.

## Open
- Needs an outside service: connecting Google, Microsoft or IMAP (014), the Reconnect banner (275), calling with the agency number (225), fax sending (230), transcripts (227).
- Needs approved wording from a named translator: language help notice (131), Spanish of fixed wording (258, 261).
- Comes with the forms area: asking for a form or signature from a thread (106).
- A picture placed inside an email body (038) needs attachments sent with a content ID; files go as attachments only.
- Record types of conversations (001, 002), WCAG pass (277) and the other partial rows: each row in the tracker says what is missing.
- The assistant's main messaging tasks were not tried: no AI provider is set up on the build computer.
- To confirm: staff-typed texts can be switched on by an administrator (110); no extra identity check to read messages (097).
- Smaller parts still partial: see the tracker (retention and attachments in records packets 012, WCAG review 277, and others).

## Known faults and risks
- Real texting works only when `NODE_ENV=production`; elsewhere the simulator always answers.
- `inbox.db.test.ts` "answers once while the office is closed" can fail in a long run when other files left mail in the queue; it passes alone.
- Two team inboxes may have the same name.
- No full test run was made; only the tests of what was touched (447 of 447 for messaging, member website, sign-in and scheduling).
- `test/compliance/packet.db.test.ts` fails: the records packet has no place or reason for `resource_share` (added with referrals out).

## Decisions and why
- A person is answered from the number they last wrote to, so a conversation keeps one number.
- Limits without a written agreement are fixed in code, because an agency setting must not loosen a federal limit.
- Names of other people on a number are shown only when the user may open their record; the rest are counted.
- A received fax or voicemail is a conversation with a note, never a text or an email, so nothing can answer it by mistake.
