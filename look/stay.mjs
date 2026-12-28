// Keeps the server and the database of the look check running between two checks, so that the next one starts at once. After an hour without a check it stops both by itself.
//   node look/stay.mjs <file that each check touches> <server's folder> <pg_ctl> <data folder>
import fs from 'node:fs'; import { spawn, spawnSync } from 'node:child_process';
const [used, folder, pgCtl, data] = process.argv.slice(2);
const server = spawn(process.execPath, ['dist/index.js'], { cwd: folder, stdio: 'inherit' }); let ending = false;
const end = () => { if (ending) return; ending = true; const bye = () => { spawnSync(pgCtl, ['-D', data, '-m', 'fast', '-w', 'stop'], { env: { ...process.env, LC_ALL: 'C' }, stdio: 'ignore' }); process.exit(0); }; if (server.exitCode !== null) return bye(); server.once('exit', bye); server.kill('SIGTERM'); setTimeout(() => server.kill('SIGKILL'), 15000).unref(); };
server.on('exit', end); for (const s of ['SIGTERM', 'SIGINT']) process.on(s, end);
setInterval(() => { if (!fs.existsSync(used) || Date.now() - fs.statSync(used).mtimeMs > 3600000) end(); }, 30000);
