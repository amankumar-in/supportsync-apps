// Reads a zip archive: the counterpart of documents/zip.ts. It never writes a path from the archive to disk, stops at a
// total size so that a small file cannot unpack into a huge one, and says which entries it could not open.
import { crc32, inflateRawSync } from 'node:zlib';
import { badRequest } from '../../lib/errors.js';
const MAX_ENTRIES = 50_000;
const MAX_TOTAL = 4 * 1024 ** 3;
const MAX_ONE = 200 * 1024 ** 2;
export const looksLikeZip = (d) => d.length > 4 && d[0] === 0x50 && d[1] === 0x4b && (d[2] === 3 || d[2] === 5);
export function* readZip(z) {
    let end = -1;
    for (let i = z.length - 22; i >= Math.max(0, z.length - 65_557); i--)
        if (z.readUInt32LE(i) === 0x06054b50) {
            end = i;
            break;
        }
    if (end < 0)
        throw badRequest('This zip file is damaged and could not be opened.');
    const total = z.readUInt16LE(end + 10);
    let at = z.readUInt32LE(end + 16);
    if (total === 0xffff || at === 0xffffffff)
        throw badRequest('This zip file is larger than 4 GB. Split it into smaller files.');
    if (total > MAX_ENTRIES)
        throw badRequest(`This zip file holds more than ${MAX_ENTRIES.toLocaleString('en-US')} files. Split it.`);
    let sum = 0;
    for (let k = 0; k < total; k++) {
        if (at + 46 > z.length || z.readUInt32LE(at) !== 0x02014b50)
            throw badRequest('This zip file is damaged and could not be opened.');
        const flags = z.readUInt16LE(at + 8);
        const method = z.readUInt16LE(at + 10);
        const crc = z.readUInt32LE(at + 16);
        const packed = z.readUInt32LE(at + 20);
        const size = z.readUInt32LE(at + 24);
        const n = z.readUInt16LE(at + 28);
        const x = z.readUInt16LE(at + 30);
        const c = z.readUInt16LE(at + 32);
        const local = z.readUInt32LE(at + 42);
        const raw = z.subarray(at + 46, at + 46 + n);
        const path = (flags & 0x800 ? raw.toString('utf8') : raw.toString('latin1')).replace(/\\/g, '/').split('/').filter((p) => p && p !== '.' && p !== '..').join('/');
        at += 46 + n + x + c;
        if (!path || raw.at(-1) === 0x2f || /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)/.test(path))
            continue;
        const fail = (problem) => ({ path, data: null, problem });
        if (flags & 1) {
            yield fail('The file is password protected.');
            continue;
        }
        if (size > MAX_ONE) {
            yield fail('The file is larger than 200 MB.');
            continue;
        }
        sum += size;
        if (sum > MAX_TOTAL)
            throw badRequest('This zip file unpacks to more than 4 GB. Split it into smaller files.');
        try {
            if (z.readUInt32LE(local) !== 0x04034b50)
                throw new Error('local');
            const start = local + 30 + z.readUInt16LE(local + 26) + z.readUInt16LE(local + 28);
            const body = z.subarray(start, start + packed);
            const data = method === 0 ? Buffer.from(body) : method === 8 ? inflateRawSync(body, { maxOutputLength: Math.max(size, 1) }) : null;
            if (!data) {
                yield fail('The file is packed in a way that cannot be read.');
                continue;
            }
            yield data.length === size && crc32(data) >>> 0 === crc ? { path, data, problem: null } : fail('The file is damaged.');
        }
        catch {
            yield fail('The file is damaged.');
        }
    }
}
