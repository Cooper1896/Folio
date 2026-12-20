import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { materializeDateTemplates } from '@shared/dates';
import { indexNoteInDb } from '@main/index/noteIndexer';

export const schemaSql = fs.readFileSync(
  path.resolve('electron/main/index/migrations/001_init.sql'),
  'utf8',
);

export function copySampleVault(target: string): void {
  const srcRoot = path.resolve('sample-vault');
  const walk = (src: string, dst: string) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const matName = materializeDateTemplates(e.name);
      const sFull = path.join(src, e.name);
      const dFull = path.join(dst, matName);
      if (e.isDirectory()) walk(sFull, dFull);
      else fs.writeFileSync(dFull, materializeDateTemplates(fs.readFileSync(sFull, 'utf8')), 'utf8');
    }
  };
  walk(srcRoot, target);
}

/** Index every markdown file of sample-vault into an open write database. */
export function indexSampleVaultInto(db: Database.Database): void {
  const sampleDir = path.resolve('sample-vault');
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === '.folio') continue;
        walk(full);
      } else if (e.name.endsWith('.md')) {
        const rel = path.relative(sampleDir, full).replace(/\\/g, '/');
        const matRel = materializeDateTemplates(rel);
        const matText = materializeDateTemplates(fs.readFileSync(full, 'utf8'));
        const buf = Buffer.from(matText, 'utf8');
        indexNoteInDb(db, {
          relPath: matRel,
          buffer: buf,
          sizeBytes: buf.length,
          mtimeMs: Date.now(),
        });
      }
    }
  };
  walk(sampleDir);
}

export async function waitFor<T>(fn: () => T | undefined | null, timeoutMs = 4000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = fn();
    if (val !== undefined && val !== null) return val;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}
