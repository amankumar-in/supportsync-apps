// A passkey made of plain code, so that a test can add one and sign in with it like a browser does.
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';

const b64 = (b: Buffer) => b.toString('base64url'); const sha = (b: Buffer | string) => createHash('sha256').update(b).digest();
const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
const int = (n: number) => (n >= 0 ? head(0, n) : head(1, -n - 1)); const bytes = (b: Buffer) => Buffer.concat([head(2, b.length), b]); const text = (s: string) => Buffer.concat([head(3, s.length), Buffer.from(s)]);
const map = (pairs: Array<[Buffer, Buffer]>) => Buffer.concat([head(5, pairs.length), ...pairs.flat()]);

export class SoftPasskey {
  readonly id = randomBytes(16); private readonly key: KeyObject; private readonly cose: Buffer; private counter = 0;
  /** `synced`: copied to the person's other devices, unlike a security key. */
  constructor(private readonly site: string, private readonly origin: string, private readonly synced = false) {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' }); this.key = pair.privateKey; const j = pair.publicKey.export({ format: 'jwk' });
    this.cose = map([[int(1), int(2)], [int(3), int(-7)], [int(-1), int(1)], [int(-2), bytes(Buffer.from(j.x!, 'base64url'))], [int(-3), bytes(Buffer.from(j.y!, 'base64url'))]]);
  }
  private data(extra: Buffer, flag: number) { const n = Buffer.alloc(4); n.writeUInt32BE(++this.counter); return Buffer.concat([sha(this.site), Buffer.from([0x05 | flag | (this.synced ? 0x18 : 0)]), n, extra]); }
  private client(type: string, challenge: string) { return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false })); }
  register(options: { challenge: string }) {
    const client = this.client('webauthn.create', options.challenge); const size = Buffer.from([0, this.id.length]); const data = this.data(Buffer.concat([Buffer.alloc(16), size, this.id, this.cose]), 0x40);
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(client), attestationObject: b64(map([[text('fmt'), text('none')], [text('attStmt'), map([])], [text('authData'), bytes(data)]])), transports: ['internal'] } };
  }
  answer(options: { challenge: string }) {
    const client = this.client('webauthn.get', options.challenge); const data = this.data(Buffer.alloc(0), 0); const signature = createSign('sha256').update(Buffer.concat([data, sha(client)])).sign(this.key);
    return { id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(signature) } };
  }
}
