import { Link } from 'react-router';
import { BrandLogo } from '../shell/Brand';

/** Public page: how SupportSync protects member information. Only controls that exist in the product are listed here. */
export function SecurityPage() {
  return (
    <div className="ss-doc">
      <header className="ss-doc-head">
        <Link to="/sign-in" aria-label="SupportSync sign in"><BrandLogo tone="auto" className="ss-doc-logo" /></Link>
        <Link to="/sign-in">Sign in</Link>
      </header>
      <main className="ss-doc-body">
        <h1>Security</h1>
        <p className="ss-doc-lede">How SupportSync protects the member information your agency keeps in it.</p>

        <h2>Each agency’s records are kept apart</h2>
        <p>Every record belongs to one agency. Searches, lists, reports and exports only ever return records from the agency you are signed in to.</p>

        <h2>People see only what their role allows</h2>
        <p>Your administrator gives each person a role. The role decides which kinds of records they can open, change or delete, and whether they see all records, their team’s, or only their own. Sensitive details are hidden from anyone whose role doesn’t include them.</p>

        <h2>Opening a member’s record is logged</h2>
        <p>When someone opens a record that holds health information, SupportSync records who opened it, when, and from where. Changes to records are logged with the old and new values.</p>

        <h2>Sign-in</h2>
        <p>Accounts are created only by invitation from your agency’s administrator. Passwords must be at least 12 characters.</p>
        <p>For privacy, SupportSync signs you out after 30 minutes without activity, and every sign-in ends 12 hours after it started, however busy you are.</p>
        <p>If you forget your password, you can ask for a reset link from the sign-in page. The link works once, for 30 minutes. Changing your password signs you out everywhere else.</p>

        <h2>Report a concern</h2>
        <p>If you think someone has seen information they shouldn’t have, tell your agency’s administrator or privacy officer straight away.</p>
      </main>
    </div>
  );
}
