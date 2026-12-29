# Demos from the console: putting it on a server

For the person who releases. A visitor books on the public website, an Operator runs the demo from **Console > Demos**.
The rules are `api/src/modules/platform-console/sales/demos.ts`; the website's forms are `website.ts` beside it.

SupportSync's own sales are part of the console, at `/console/sales`, and SupportSync is in no list of agencies. In the database they are kept
as a workspace of their own, which this page calls the sales workspace. Nobody signs in to it, and no agency address opens it:
`api/src/modules/platform-console/sales/door.ts` holds the only way in. What an agency may see of its own sale is listed in `bridge.ts` beside it.

## 1. Settings of the app's server

| Setting | Needed | What it does |
| --- | --- | --- |
| `ZEPTOMAIL_TOKEN`, `ZEPTOMAIL_API_URL`, `MAIL_FROM` | yes | Email is connected. Without them nothing is sent and a visitor cannot get the booking code. |
| `PUBLIC_WEB_URL` | yes | The address in every link of an email. |
| `MAIL_TEST_RECIPIENTS` | keep as it is | Every agency with test data still emails only these. |
| `SALES_EMAIL=on` | only when the server has `ENVIRONMENT` set to something other than `production` | Lets the email of our own sales workspace, and no other, reach real addresses. Without `ENVIRONMENT` it changes nothing. |

The sales workspace holds no members, so its email needs no vendor agreement on record. Texts, claims and every other way
out are as before. `api/test/platform-console/sales-email.db.test.ts` holds this.

## 2. Two-step sign-in on the test server

Keep `OPERATOR_TWO_STEP=off` on the test server, and do not set `ENVIRONMENT=production` there. The console and SupportSync's
own sales workspace then open with a password alone, so the owner is not stopped at an authenticator setup. The console says
on every page that the second step is off.

The setting is ignored as soon as one customer agency of kind production exists (the sales workspace does not count), and on a
server marked `ENVIRONMENT=production`. Then every Operator needs a second step. Nobody is locked out: an Operator who signs in
with the password sees one screen with the setup and **Continue to the console** (`console-two-step.db.test.ts`). Before the
first real customer, take `OPERATOR_TWO_STEP=off` out.

While it is off, anybody who has an Operator's password can open the console, including the names and addresses of the people who
asked for a demo.

## 3. Sales workspace, who gives demos, first hours

### From the server's settings, when nobody can sign in to the console

Set these, start the server once, read its log, then take them out again.

```
OPERATOR_GRANT=<email of the owner's account>=sales.work,sales.settings,tenants.manage,entitlements.edit,flags.change,readiness.manage,forms.map,forms.approve,golive.approve,production.switch,packs.manage,imports.manage,support.request,operations.manage,operators.manage,audit.view
DEMO_HOURS=<email>,<email>; America/Los_Angeles; mon-fri 09:00-12:00,13:00-17:00
```

- `OPERATOR_GRANT` adds that account as an Operator, or widens the one who is there, once. It only ever adds, and lifts an
  agency limit and an end date. The list above is every permission of the console. The log says `OPERATOR_GRANT: widened`
  (or `added`). It cannot make an administrator.
- `DEMO_HOURS` names who gives demos (Operators with `sales.work`), a time zone and weekly hours: a day or a span of days, then up
  to four times, parts separated by `;`. It makes the sales workspace when there is none, gives each person a place in it,
  and sets the hours. **Visitors can book from this moment.** The log says `DEMO_HOURS: set`. It does nothing when somebody
  has already set demo hours (`hours_exist`, `done_before`): change them on **Console > Demo hours**. A setting with any
  part wrong changes nothing (`not_valid`, `no_account`, `not_in_sales`).
- `OPERATOR_REMOVE=<email>` takes one Operator off, once, and never the last administrator. **It is not used for this release:**
  the owner's account keeps its console access.
- Each writes to the console's audit trail. `server-settings.db.test.ts` and `server-operator.db.test.ts` hold the rules.

### In the console

1. **Console > Sales > Set up Sales** (needs `sales.work` and `sales.settings`), when there is none yet.
   It makes the demo page with two kinds of visit, and working hours of Monday to Friday, 9 to 5, for whoever made it.
   **Visitors can book from this moment**, so go straight to step 3.
2. Who may run demos: an Operator of role administrator already may. Anybody else needs `sales.work` (run demos) and
   `sales.settings` (set hours) on the **Operators** page. If no Operator can sign in, `OPERATOR_GRANT` in the server's
   settings adds one or widens one, once. Each person opens **Console > Sales** once; that gives them their place in it,
   and from then on they can be chosen under **Who gives demos**.
3. **Console > Demo hours**: choose **Who gives demos**, each person's hours, the length, the notice and the days off, then save.
   Times are in the time zone of the sales workspace, which the page names. To stop bookings, turn off **Visitors can book**.

## 4. The website

The website's server needs the address of the app (`APP_API`) and `DEMO_TIMES=on` at build (the website's own settings).
Its contact and demo forms post to `/api/public/website/messages`; before the sales workspace exists the answer is 503
and the website's own email still goes.

## 5. Check after the release

Book a time on the website with your own address, see it in **Console > Demos**, move it there, open the link in the
email (it says **Your demo** and with whom), and cancel it.
