# Journey test: one fact, one source

Two tests in `api/test/journey/` show whether the joined product keeps each fact in one place. All data in them is made up.

## How to run

You need an empty Postgres database for the tests, and a second empty one for reports.

    cd api
    export TEST_DATABASE_URL=postgres://postgres@localhost:5432/journey
    export TEST_REPORTS_DATABASE_URL=postgres://postgres@localhost:5432/journey_reports
    npx vitest run test/journey --disable-console-intercept

Run both after every joining round, on the joined main. They take under a minute.

## What each test covers

`single-source.db.test.ts` is finished. It reads the code, not records, and fails when:

- a second area writes a fact that another area owns (the 30 facts and their owners are in `owners.ts`);
- one table is made in two files (`outbox_message` is the known exception), one web address opens two pages, or two record types or two actions have the same name.

`OPEN_WRITERS` and `OPEN_DOUBLES` in `owners.ts` hold the known faults. The test also fails when one of them is repaired, so take its line out then. A write is found only where the code names its columns: in a call, in a patch built up in the same function, or in SQL. A column named only while the program runs is not seen.

`journey.db.test.ts` is a draft. It signs five people in, takes one member through the routes the screens use, and prints each answer. It has almost no checks yet, so a pass only means that it ran to the end: read what it prints. The agency's own setup (contract, rates, claim route, staff certificate) is written directly; the member's way is not.

## What it found, on main b62d1ff7 (December 23, 2026)

The way works from the referral to the sent claim: new member, eligibility, consent, authorization and decision, appointment, visit, signed note, enrollment, charge, claim, batch.

| Fault | Where | Owner |
| --- | --- | --- |
| An address on a referral such as "200 Sample Ave, Santa Maria, CA 93454" loses state and ZIP on the member. It must be typed again before the claim passes its check. | `modules/intake/inbox.ts`, line 231 | Members |
| The decision on an authorization is also written outside the authorization code. | `billing/auth-request.ts`, `planforms/hand.ts`, `exchange/inbound.ts` | Eligibility |
| Empty coverage dates are filled in a second place. | `casework/engine.ts` | Eligibility |
| The decision date of a referral is also written by the case. | `casework/engine.ts` | Members |
| A corrected note voids its charge itself. | `clinical/note-corrections.ts` | Billing |
| The member website confirms and checks in an appointment itself. | `portal/wired.ts` | Calendar |
| Comments on care plans and notes, and comments on files, are two stores with two sets of actions. | `documents/words.ts`, `documents/library.ts` | Forms |

## What is missing

1. Assessment and care plan: give the optional questions as "not asked" in the `unanswered` list of the complete route. Then propose, start, submit and approve the plan.
2. Payment, return file and closing: the steps are written but have never run, because the second change of day leaves everyone signed out. Find out why the new sign-in is refused.
3. The member website, reports and the assistant.
4. The checks themselves: after each step, that the next area received the fact, and that these read the same everywhere: open balance, units used and left, coverage, due dates, overdue counts, caseloads, address, consent, care manager. Places: record page, lists, Home, reports, assistant, member website, plan file.
5. A plan with its own forms. The draft uses a plan without them; a CenCal member gets the plan's assessment form instead.
