import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const script = `
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  const ver = db.prepare('SELECT sqlite_version() AS v').get().v;
  const parts = ver.split('.').map(Number);
  const okVer = parts[0] > 3 || (parts[0] === 3 && parts[1] >= 45);
  if (!okVer) throw new Error('SQLite version too old: ' + ver + ' (need >= 3.45)');
  db.exec("CREATE VIRTUAL TABLE t USING fts5(x, tokenize='trigram')");
  db.exec("INSERT INTO t VALUES ('本地优先知识图谱架构')");
  const cjkHit = db.prepare("SELECT count(*) AS c FROM t WHERE t MATCH '知识图谱'").get().c;
  if (cjkHit !== 1) throw new Error('FTS5 trigram check failed: ' + cjkHit);
  const jsonVal = db.prepare("SELECT json_extract('{\\"a\\":42}', '$.a') AS a").get().a;
  if (jsonVal !== 42) throw new Error('JSON1 check failed: ' + jsonVal);
  console.log(JSON.stringify({ ok: true, sqliteVersion: ver, nodeVersion: process.version, abi: process.versions.modules }));
`;

const res = spawnSync(electronPath, ['-e', script], {
  cwd: resolve('.'),
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  encoding: 'utf8',
});

if (res.status !== 0) {
  console.error('[verify-native] FAILED');
  console.error(res.stderr || res.stdout);
  console.error(
    '\nRemediation:\n' +
      '  - Windows: Install Visual Studio 2022 Build Tools (Desktop development with C++) and Python 3.11+.\n' +
      '  - macOS: Run `xcode-select --install`.\n' +
      '  - Then run `npx electron-builder install-app-deps`.\n',
  );
  process.exit(1);
}

console.log('[verify-native] OK', res.stdout.trim());
