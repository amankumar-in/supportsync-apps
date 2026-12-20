# Plan: live payer connections for billing

Status: plan, 20 December 2026. Nothing here is signed or set up yet. Claims, acknowledgments, status inquiries and authorization requests currently run against simulators or by download and upload. Prices and terms below come from public pages read in December 2026. Confirm them before signing anything.

## What exists today

| Transaction | What the product does now | What is missing for live use |
|---|---|---|
| 837P claims | Builds and validates 005010X222A1 files; sends by **download and upload**, or by the **Stedi** raw X12 adapter when `STEDI_API_KEY` is set on the server | A signed clearinghouse agreement with a BAA, payer enrollment, and production keys. Or CenCal direct SFTP. |
| 999 / 277CA | Imports files from the Batches screen and applies them to claims | An automatic pickup from the clearinghouse or the SFTP mailbox |
| 835 remittance | Imports, matches, posts and reconciles to bank deposits | Automatic pickup, plus ERA enrollment with the payer (and EFT enrollment, so the bank passes the TRN trace) |
| 276 / 277 claim status | Builds a 005010X212 276 and stores the 277; answers come from a **payer simulator** | A real-time or batch connection (clearinghouse, or CenCal direct) |
| 278 authorization request | Builds a 005010X217 278 and stores the answer; answers come from a **plan simulator** | Confirmation that the plan accepts 278 at all (see below), then a connection |
| 270 / 271 eligibility | Real-time path is built: simulator, Stedi, or a CAQH CORE client for a payer direct | Credentials and certification testing |
| Bank deposits | CSV bank file import, automatic match by trace number, then by unique amount | Optional: a bank feed (BAI2 or a bank API) instead of a CSV export |

## What CenCal Health publishes

From CenCal's X12-5010 EDI Companion Guide (version 2.4, re-posted January 2025): https://www.cencalhealth.org/wp-content/uploads/2025/01/cencal5010guide-20200119-tagged.pdf

- Transactions: 270/271, 276/277, 837P, 837I, 999 and 835 with EFT. **The guide lists no 277CA and no 278.** The product therefore treats a 277CA from CenCal as unconfirmed. It does not count on one arriving, and the claim page shows that step only if a 277CA actually comes back. For ECM, CenCal sends authorizations in its member file, so a 278 to CenCal is not expected. The 278 screen stays for plans that do accept one.
- Connection: direct, or through a clearinghouse the provider authorizes in advance. Batch by SFTP, FTP with PGP, FTPES or HTTPS upload. Real-time 270/271 through CAQH CORE (SOAP or MIME, rule version 2.2.0).
- Onboarding: ask edi@cencalhealth.org for the Trading Partner Agreement, then fill in the Appendix A questionnaire (sender ID, qualifiers, 999 preference, protocol, PGP key). CenCal then assigns a trading partner ID and login. Certification testing follows, transaction by transaction, and then production.
- Clearinghouse payer ID 95386, on Stedi's payer network page: https://www.stedi.com/healthcare/network/XOJAD
- Timely filing (CenCal billing page): within six months after the month of service. Months 7–9 pay 75% and months 10–12 pay 50%. https://www.cencalhealth.org/providers/claims/billing-information/

## Recommended route

1. **Clearinghouse first, for claims, acknowledgments, ERA and claim status.** One agreement covers CenCal and the next plans without a separate certification for each payer. The product already speaks raw X12 to Stedi, so 837P works once production keys exist. Stedi lists pay-as-you-go pricing with no monthly minimum and a signed BAA. Check its current price list before signing. The adapter interface (`api/src/modules/billing/transports.ts`) keeps the clearinghouse replaceable: the agency stays the submitter of record and original files are stored unchanged.
2. **CenCal direct SFTP as the second route.** It has no fee and gives batch 837P, 999 and 835. It needs the trading partner agreement, PGP keys and certification testing. Build it as a second transport behind the same interface: an SFTP client, a PGP encrypt and decrypt step, and a mailbox poll for 999 and 835 files.
3. **Claim status (276/277)** through the clearinghouse's real-time claim status endpoint, or through CenCal's batch 276 by SFTP. The 276 builder and the 277 reader are done; only the transport call in `status-inquiry.ts` changes. Then switch on the scheduled inquiry for claims with no answer after the agency's follow-up days. That screen and that function already exist.
4. **278** only for a plan that confirms in writing that it accepts electronic authorization requests. Each one needs its own companion-guide review.

## What the owner needs to provide

These are the only accounts, documents and keys needed to go live. Each key goes into the server environment (Coolify, on the API app). None go in the database, the repository or a chat. The names below are the setting names the code reads.

### A. Clearinghouse (recommended first; Stedi assumed, because the product already speaks to it)

| # | What | Who gets it | Where it goes |
|---|---|---|---|
| A1 | Decision: Stedi or another clearinghouse | Owner | Tell the build team |
| A2 | Production Stedi account, with Stedi's BAA accepted and a payment method on file | Owner signs up (the account belongs to the business) | Stays with the owner |
| A3 | Production API key with access to claims (837P), claim status (276/277), eligibility (270/271) and ERA (835) | Owner creates it in the Stedi portal | `STEDI_API_KEY` |
| A4 | A test API key, so test files can go through before production | Owner, Stedi portal | `STEDI_API_KEY` on a test server only |
| A5 | Transaction enrollment for CenCal (payer ID 95386): 837P claims, 835 ERA and 276/277 claim status. Stedi submits these, but each agency's details go on them | Owner starts it in Stedi; the agency signs whatever CenCal requires for ERA | Stedi portal |
| A6 | For each agency on the enrollment: legal name, billing NPI, tax ID, taxonomy, billing address with ZIP+4, billing contact name, phone and email | The agency | Billing setup, Billing providers (also on the enrollment) |
| A7 | EFT enrollment with CenCal, and the agency's bank set to pass the ACH trace (TRN) in the deposit description | The agency | CenCal's EFT form; bank |

### B. CenCal direct (second route: batch SFTP for 837P, 999, 835 and 276/277; real-time 270/271 by CAQH CORE)

| # | What | Who gets it | Where it goes |
|---|---|---|---|
| B1 | Signed Trading Partner Agreement and the Appendix A questionnaire, requested from edi@cencalhealth.org | Owner (or each agency, if CenCal wants the provider to sign) | Kept on file |
| B2 | Trading partner ID (our ISA sender ID) and the qualifier CenCal assigns | CenCal | Billing setup, Connections (sender ID); `ELIGIBILITY_SENDER_ID` |
| B3 | SFTP host, port, user name, and a password or SSH key, separately for test and production | CenCal | `EXCHANGE_SFTP_CENCAL_EDI_HOST`, `..._PORT`, `..._USER`, `..._PASSWORD` or `..._KEY` (names to confirm when the transport is built) |
| B4 | CenCal's folder names for sending files in and picking files up (837 in; 999, 277 and 835 out) | CenCal | Billing setup, Connections |
| B5 | CenCal's PGP public key, if CenCal wants PGP; our own PGP key pair, generated by us (the public half goes to CenCal) | CenCal and us | `EXCHANGE_SFTP_CENCAL_PGP_PUBLIC`, `EXCHANGE_SFTP_CENCAL_PGP_PRIVATE`, `..._PGP_PASSPHRASE` |
| B6 | Real-time eligibility (CAQH CORE): endpoint URL, user name and password | CenCal | `ELIGIBILITY_CAQH_URL`, `ELIGIBILITY_CAQH_CENCAL_USERNAME`, `ELIGIBILITY_CAQH_PASSWORD` |
| B7 | Certification testing slots for each transaction | CenCal schedules them | — |

### C. Nothing else is needed for the rest

- **Bank deposits:** no keys. Someone downloads the bank statement as a CSV file and imports it. A direct bank feed is optional later, and would need the bank's own API agreement.
- **278 authorization requests:** nothing, until a plan confirms in writing that it takes them. CenCal's guide does not list the 278.
- **Medicare (later):** a clearinghouse enrollment for the Medicare contractor, using the same Stedi account.

## Work to do, in order

| Step | Owner | Needs |
|---|---|---|
| Choose the clearinghouse; sign the agreement and BAA | Agency and SupportSync | Legal review |
| Enroll the agency (NPI, tax ID) with the clearinghouse for 837P, 835 and 276/277 to CenCal (95386) | Agency | Clearinghouse enrollment forms, ERA enrollment |
| Ask the bank to pass the TRN reassociation trace on the ACH credit, and enroll in EFT | Agency | Bank and payer forms |
| Put production keys in the server environment, never in the database | SupportSync | Coolify environment settings |
| Turn the test indicator to production (`usageIndicator: P`) after the payer approves test files | Agency administrator, in Billing setup | Payer's sign-off |
| Add automatic pickup of 999, 277CA and 835 from the clearinghouse (poll or webhook), applied through the existing importer | SupportSync | Clearinghouse API |
| Replace the simulator call in `status-inquiry.ts` with the clearinghouse claim status call; switch on the scheduled inquiry | SupportSync | Clearinghouse API |
| Optional: CenCal direct SFTP transport with PGP | SupportSync | Trading partner agreement, certification |
| Optional: bank feed (BAI2 file or bank API) in place of the CSV export | SupportSync and agency | Bank's file format |

## Rules that stay in force on every route

- No file is sent twice. The batch keeps its fingerprint, the claim keeps its submission history, and a send-once key goes to the clearinghouse.
- A test file can never become a production submission.
- An acknowledgment or remittance with an unknown control number changes nothing. It goes to the exceptions list.
- Sign-in details live only in the server environment and never appear in logs.
