import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { materializeDateTemplates } from '@shared/dates';

function getSampleSourceDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar', 'sample-vault');
  }
  return path.join(app.getAppPath(), 'sample-vault');
}

export async function copySampleVaultTo(targetDir: string): Promise<void> {
  const srcRoot = getSampleSourceDir();
  const now = new Date();

  async function copyDir(src: string, dst: string): Promise<void> {
    await fs.mkdir(dst, { recursive: true });
    const entries = await fs.readdir(src, { withFileTypes: true });
    for (const entry of entries) {
      const srcFull = path.join(src, entry.name);
      const materializedName = materializeDateTemplates(entry.name, now);
      const dstFull = path.join(dst, materializedName);
      if (entry.isDirectory()) {
        await copyDir(srcFull, dstFull);
      } else if (entry.isFile()) {
        const raw = await fs.readFile(srcFull, 'utf8');
        const out = materializeDateTemplates(raw, now);
        await fs.writeFile(dstFull, out, 'utf8');
      }
    }
  }

  await copyDir(srcRoot, targetDir);
}
