import { Link } from 'react-router';
import { BrandLogo } from '../shell/Brand';

/** Public page: SupportSync's security controls. Lists only controls that exist in the product today. */
export function SecurityPage() {
  return (
    <div className="ss-doc">
      <header className="ss-doc-head">
        <Link to="/sign-in" aria-label="SupportSync sign in"><BrandLogo tone="auto" className="ss-doc-logo" /></Link>
        <Link to="/sign-in">Sign in</Link>
      </header>
      <main className="ss-doc-body">
        <h1>Security</h1>
        <p className="ss-doc-lede">Technical safeguards SupportSync applies to protected health information (PHI).</p>

        <h2>Tenant isolation</h2>
        <p>Every record is scoped to a single organization. Search, list views, reports and exports return only records belonging to the organization the user is signed in to.</p>

        <h2>Role-based access control</h2>
        <p>Administrators assign each user a role. Roles set create, read, update and delete permissions per record type, and record-level visibility (all records, team records or owned records only). Fields marked sensitive are masked for roles without the corresponding permission.</p>

        <h2>Audit logging</h2>
        <p>Opening any record that contains PHI is logged with the user, timestamp, IP address and browser. Changes to records are logged with before and after values.</p>

        <h2>Session management</h2>
        <p>Automatic logoff after 30 minutes of inactivity, and an absolute session limit of 12 hours from sign-in (HIPAA Security Rule, 45 CFR 164.312(a)(2)(iii)).</p>

        <h2>Authentication and password policy</h2>
        <p>Accounts are provisioned by invitation from an organization administrator. Passwords must be at least 12 characters, and passwords found in public data breaches are refused. Repeated failed attempts lock the sign-in for at least 15 minutes. Administrators can limit the hours staff may sign in. Password resets use a single-use link that expires after 30 minutes, and a reset revokes all of the user’s active sessions.</p>

        <h2>Reporting a security incident</h2>
        <p>Report suspected unauthorized access or disclosure of PHI to your organization’s privacy or security officer immediately.</p>
      </main>
    </div>
  );
}
