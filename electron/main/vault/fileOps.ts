import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertInsideVaultReal, toPathKey } from './paths';

export async function renameVaultEntry(
  vaultRoot: string,
  oldRelPath: string,
  newRelPath: string,
): Promise<void> {
  const oldAbs = await assertInsideVaultReal(vaultRoot, oldRelPath);
  const newAbs = await assertInsideVaultReal(vaultRoot, newRelPath);
  await fs.mkdir(path.dirname(newAbs), { recursive: true });

  // Handle case-only rename safely on NTFS & APFS
  if (toPathKey(oldRelPath) === toPathKey(newRelPath) && oldRelPath !== newRelPath) {
    const tmpAbs = path.join(path.dirname(oldAbs), `.folio-rename-${randomUUID()}`);
    await fs.rename(oldAbs, tmpAbs);
    await fs.rename(tmpAbs, newAbs);
    return;
  }

  await fs.rename(oldAbs, newAbs);
}
