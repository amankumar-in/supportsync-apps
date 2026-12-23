// The digital seal on a finished copy (FORM-228): a PDF signature (PAdES) made with the certificate in the server's own settings,
// named as a seal applied by SupportSync and not as any person's signature. Without a certificate nothing is added and the copy
// says nothing about a seal. A certificate from a trust service is what an agency's counsel may ask for; it plugs in here.
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { P12Signer } from '@signpdf/signer-p12';
import { SignPdf } from '@signpdf/signpdf';

export const SEAL_LABEL = 'Seal applied by SupportSync';
/** SEAL_CERT_P12 is the path of the .p12 file, or its contents in base64; SEAL_CERT_PASSWORD opens it. */
const certificate = (): { p12: Buffer; passphrase: string } | null => {
  const at = process.env.SEAL_CERT_P12?.trim();
  if (!at) return null;
  return { p12: at.length > 500 ? Buffer.from(at, 'base64') : readFileSync(at), passphrase: process.env.SEAL_CERT_PASSWORD ?? '' };
};
export const sealOn = () => Boolean(process.env.SEAL_CERT_P12?.trim());

/** The sealed bytes, or the same bytes when no certificate is set. A certificate that cannot be used stops the sealing: a copy is never passed off as sealed. */
export async function seal(pdf: Uint8Array): Promise<Uint8Array> {
  const cert = certificate();
  if (!cert) return pdf;
  const doc = await PDFDocument.load(pdf);
  pdflibAddPlaceholder({ pdfDoc: doc, reason: SEAL_LABEL, name: 'SupportSync', location: 'SupportSync', contactInfo: '', signatureLength: 16_000, subFilter: 'ETSI.CAdES.detached' });
  return new SignPdf().sign(Buffer.from(await doc.save({ useObjectStreams: false })), new P12Signer(cert.p12, { passphrase: cert.passphrase }));
}
