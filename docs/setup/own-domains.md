# An agency's own domain

An agency adds its domain in Admin > Texting and email > Domains. The console shows an alert until SupportSync's part is done: Agency > Sending > Own domains.

## Emails
1. Add the domain at the email provider, in the same account that `ZEPTOMAIL_TOKEN` belongs to. The provider shows a DKIM record (TXT) and a bounce record (CNAME).
2. Enter both in the console and tick "Added at the email provider". The agency then sees them and adds them to its DNS.
3. When the agency's records are published, have the provider verify the domain. The provider refuses emails from a domain it has not verified, whatever our own check says.

SPF is entered only when the provider asks for it. DMARC is shown to the agency as a recommendation.

## Member website address
The page and the API answer under one address there, because the sign-in cookie belongs to that address alone.
1. On the server, add `https://<address>` as a domain of the web application, and `https://<address>/api` as a domain of the API application. Turn off the removal of the path prefix for the second one: the API expects `/api` in the address. The proxy gets the certificate after the agency's record points here.
2. In the console, enter the name the agency's record points to, and tick "Added to the web server".
3. A proxy in front of our servers must accept foreign host names (Cloudflare: "custom hostnames"). Without that, give the agency a name that leads to the server directly.

The API must receive the address in the `Host` header. Nothing has to be added to `WEB_ORIGINS`: an address counts only while it is proven and turned on, and only for requests to itself.
