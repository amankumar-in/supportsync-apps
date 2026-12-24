// An identity provider made of plain code, for OpenID Connect and for SAML 2.0, so that a test can sign in through one like a browser does. Everything in it is made up.
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { inflateRawSync } from 'node:zlib';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { SignedXml } from 'xml-crypto';

const forge = createRequire(import.meta.url)('node-forge');

export interface Said { sub: string; email?: string; name?: string; amr?: string[]; authAt?: Date; email_verified?: boolean; nonce?: string; audience?: string; inResponseTo?: string | null; signed?: boolean }
export class SoftOidc {
  readonly issuer = 'https://id.zztest.example'; readonly client = 'zztest-client'; private codes = new Map<string, { said: Said; nonce: string }>(); private keys = generateKeyPair('RS256');
  /** What stands in for the network. */
  answer = async (url: string, init: RequestInit): Promise<Response> => {
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } }); const { publicKey, privateKey } = await this.keys;
    if (url.endsWith('/.well-known/openid-configuration')) return json({ issuer: this.issuer, authorization_endpoint: `${this.issuer}/authorize`, token_endpoint: `${this.issuer}/token`, jwks_uri: `${this.issuer}/keys`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'] });
    if (url.endsWith('/keys')) return json({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }] });
    if (url.endsWith('/token')) {
      const kept = this.codes.get(new URLSearchParams(String(init.body)).get('code') ?? ''); if (!kept) return json({ error: 'invalid_grant' }, 400); const s = kept.said;
      const t = await new SignJWT({ nonce: s.nonce ?? kept.nonce, email: s.email, email_verified: s.email_verified, name: s.name, amr: s.amr, auth_time: Math.floor((s.authAt ?? new Date()).getTime() / 1000) }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(this.issuer).setAudience(s.audience ?? this.client).setSubject(s.sub).setIssuedAt().setExpirationTime('5m').sign(privateKey);
      return json({ access_token: 'zztest', token_type: 'Bearer', expires_in: 300, id_token: t });
    }
    return json({}, 404);
  };
  /** The person signs in at the provider: gives the address the browser is sent back to. */
  signIn(url: string, said: Said): string { const u = new URL(url); const code = randomUUID(); this.codes.set(code, { said, nonce: u.searchParams.get('nonce')! }); return `${new URL(u.searchParams.get('redirect_uri')!).pathname}?code=${code}&state=${encodeURIComponent(u.searchParams.get('state')!)}`; }
}

export class SoftSaml {
  readonly entity = 'https://saml.zztest.example/idp'; readonly url = 'https://saml.zztest.example/sso'; private key: string; private cert: string;
  constructor() {
    const pair = forge.pki.rsa.generateKeyPair(2048); const c = forge.pki.createCertificate(); c.publicKey = pair.publicKey; c.serialNumber = '01'; c.validity.notBefore = new Date(Date.now() - 86_400_000); c.validity.notAfter = new Date(Date.now() + 400 * 86_400_000);
    const name = [{ name: 'commonName', value: 'ZZTEST provider' }]; c.setSubject(name); c.setIssuer(name); c.sign(pair.privateKey, forge.md.sha256.create()); this.key = forge.pki.privateKeyToPem(pair.privateKey); this.cert = forge.pki.certificateToPem(c);
  }
  get metadata() { return `<?xml version="1.0"?><md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${this.entity}"><md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:KeyDescriptor use="signing"><ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:X509Data><ds:X509Certificate>${this.cert.replace(/-----[A-Z ]+-----|\s/g, '')}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${this.url}"/></md:IDPSSODescriptor></md:EntityDescriptor>`; }
  /** The form the browser posts back. */
  signIn(url: string, said: Said): { SAMLResponse: string; RelayState: string } {
    const u = new URL(url); const asked = inflateRawSync(Buffer.from(u.searchParams.get('SAMLRequest')!, 'base64')).toString(); const read = (n: string) => new RegExp(`${n}="([^"]+)"`).exec(asked)![1]!; const issuer = /<saml:Issuer[^>]*>([^<]+)</.exec(asked)![1]!;
    const at = (ms: number) => new Date(Date.now() + ms).toISOString(); const id = `_${randomUUID()}`; const to = said.inResponseTo === null ? '' : ` InResponseTo="${said.inResponseTo ?? read('ID')}"`; const acs = read('AssertionConsumerServiceURL');
    const assertion = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${id}" Version="2.0" IssueInstant="${at(0)}"><saml:Issuer>${this.entity}</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">${said.sub}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${at(300_000)}" Recipient="${acs}"${to}/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${at(-60_000)}" NotOnOrAfter="${at(300_000)}"><saml:AudienceRestriction><saml:Audience>${said.audience ?? issuer}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${(said.authAt ?? new Date()).toISOString()}"><saml:AuthnContext><saml:AuthnContextClassRef>${said.amr?.includes('mfa') ? 'https://refeds.org/profile/mfa' : 'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport'}</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${said.email ?? ''}</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion>`;
    const whole = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_${randomUUID()}" Version="2.0" IssueInstant="${at(0)}" Destination="${acs}"${to}><saml:Issuer>${this.entity}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>${assertion}</samlp:Response>`;
    let xml = whole;
    if (said.signed !== false) {
      const s = new SignedXml({ privateKey: this.key, publicCert: this.cert, signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256', canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#' });
      s.addReference({ xpath: `//*[@ID='${id}']`, transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'], digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256' });
      s.computeSignature(whole, { location: { reference: `//*[@ID='${id}']/*[local-name()='Issuer']`, action: 'after' } }); xml = s.getSignedXml();
    }
    return { SAMLResponse: Buffer.from(xml).toString('base64'), RelayState: u.searchParams.get('RelayState')! };
  }
}
