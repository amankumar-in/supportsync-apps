// node-forge ships no types. Only what the seal reads from a certificate file is described here.
declare module 'node-forge' {
  interface Big { equals(other: Big): boolean }
  interface Key { n: Big }
  interface Certificate { publicKey: Key }
  interface Bag { key?: Key; cert?: Certificate }
  const forge: {
    asn1: { fromDer(bytes: string): unknown; toDer(node: unknown): { getBytes(): string } };
    pkcs12: { pkcs12FromAsn1(node: unknown, strict: boolean, password: string): { getBags(filter: { bagType: string }): Record<string, Bag[] | undefined> } };
    pki: { oids: { pkcs8ShroudedKeyBag: string; keyBag: string; certBag: string }; certificateToAsn1(cert: Certificate): unknown; privateKeyToPem(key: Key): string };
  };
  export type { Certificate, Key };
  export default forge;
}
