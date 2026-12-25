# A copy of the app with a fictional agency

```
scripts/demo.sh
```

Needs Node 22 or newer and PostgreSQL 15 or newer (its programs installed; the script runs a database of its own). Then open
http://localhost:5183. The first start fills the agency, which takes about 10 minutes.

**Sign in** with `<name>@harbor.example.test` and the password `Harbor-demo-lamp-2026`. Names: `admin` (also the console),
`supervisor`, `care_manager`, `care_manager2`, `care_manager3`, `intake`, `clinician`, `nurse`, `prescriber`, `billing`, `privacy`,
`safety`, `director`, `grants`, `outreach`, `trainee`, `auditor`.

**What is in it:** Harbor Community Care, with 60 invented members at every stage (new referral to closed case), their consents,
authorizations, eligibility checks, visits, notes, assessments and care plans; appointments for last week and the next two,
with missed and canceled ones; claims drafted, waiting, sent, paid and denied, with the plan's payment files and charges on
hold; messages, tasks, outgoing referrals, partners and opportunities, grievances, incidents, disclosures, supervision and an
outside auditor. Every record is made by the app's own step for it (`api/src/scripts/demo/`), on a clock that walks from about
ten weeks ago to now. Nothing is sent anywhere. Care plans stay drafts: see `faults` in the project's shared folder.

A filled copy is saved in `DEMO_COPY` (in the project's shared folder, `one-app/copy`, when there is one) and restored from there
in about a minute, for a week, as long as the filling code is the same. Its dates are those of the day it was filled.

`--fresh` fills it again. `--fill` only fills. `DEMO_DATABASE_URL`, `API_PORT`, `WEB_PORT`, `PG_PORT` and `DEMO_DIR` change where it runs.
Never point it at a live site: it refuses a database that is not on this computer.
