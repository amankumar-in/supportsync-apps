// A small ZIP writer (deflate, UTF-8 names) for "download as zip". No outside dependency.
import { crc32, deflateRawSync } from 'node:zlib';
/** File names inside the archive are made unique: "a.pdf", "a (2).pdf". */
export function uniqueNames(names) {
    const seen = new Map();
    return names.map((name) => {
        const key = name.toLowerCase();
        const count = (seen.get(key) ?? 0) + 1;
        seen.set(key, count);
        if (count === 1)
            return name;
        const dot = name.lastIndexOf('.');
        return dot > 0 ? `${name.slice(0, dot)} (${count})${name.slice(dot)}` : `${name} (${count})`;
    });
}
function dosTime(date) {
    return {
        time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
        day: (Math.max(1980, date.getFullYear()) - 1980) << 9 | ((date.getMonth() + 1) << 5) | date.getDate(),
    };
}
export function buildZip(entries, at) {
    const parts = [];
    const central = [];
    let offset = 0;
    const { time, day } = dosTime(at);
    for (const entry of entries) {
        const name = Buffer.from(entry.name.replace(/^[/\\]+/, '').replace(/\.\.[/\\]/g, ''), 'utf8');
        const compressed = deflateRawSync(entry.data);
        const crc = crc32(entry.data) >>> 0;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(8, 8);
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(day, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(compressed.length, 18);
        local.writeUInt32LE(entry.data.length, 22);
        local.writeUInt16LE(name.length, 26);
        parts.push(local, name, compressed);
        const header = Buffer.alloc(46);
        header.writeUInt32LE(0x02014b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(20, 6);
        header.writeUInt16LE(0x0800, 8);
        header.writeUInt16LE(8, 10);
        header.writeUInt16LE(time, 12);
        header.writeUInt16LE(day, 14);
        header.writeUInt32LE(crc, 16);
        header.writeUInt32LE(compressed.length, 20);
        header.writeUInt32LE(entry.data.length, 24);
        header.writeUInt16LE(name.length, 28);
        header.writeUInt32LE(offset, 42);
        central.push(header, name);
        offset += local.length + name.length + compressed.length;
    }
    const centralSize = central.reduce((sum, b) => sum + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, ...central, end]);
}
