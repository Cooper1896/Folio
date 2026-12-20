import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_ATTACHMENTS_FOLDER, DEFAULT_DAILY_FOLDER } from '@shared/constants';
import { atomicWriteFile } from './atomicWrite';

export interface VaultConfig {
  dailyFolder: string;
  attachmentsFolder: string;
  privateFolders: string[];
  propertyTypes: Record<string, string>;
}

const DEFAULT_CONFIG: VaultConfig = {
  dailyFolder: DEFAULT_DAILY_FOLDER,
  attachmentsFolder: DEFAULT_ATTACHMENTS_FOLDER,
  privateFolders: [],
  propertyTypes: {
    status: 'select',
    priority: 'select',
    progress: 'progress',
    pinned: 'checkbox',
    due: 'date',
    relations: 'relation',
    tags: 'tags',
    ai_summary: 'text',
  },
};

export async function loadVaultConfig(vaultRoot: string): Promise<VaultConfig> {
  const cfgPath = path.join(vaultRoot, '.folio', 'config.json');
  try {
    const raw = await fs.readFile(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<VaultConfig>;
    return {
      dailyFolder: parsed.dailyFolder ?? DEFAULT_CONFIG.dailyFolder,
      attachmentsFolder: parsed.attachmentsFolder ?? DEFAULT_CONFIG.attachmentsFolder,
      privateFolders: Array.isArray(parsed.privateFolders) ? parsed.privateFolders : [],
      propertyTypes: { ...DEFAULT_CONFIG.propertyTypes, ...(parsed.propertyTypes ?? {}) },
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export async function saveVaultConfig(vaultRoot: string, config: VaultConfig): Promise<void> {
  const cfgPath = path.join(vaultRoot, '.folio', 'config.json');
  await atomicWriteFile(vaultRoot, cfgPath, Buffer.from(JSON.stringify(config, null, 2), 'utf8'), 'vault:config');
}

export async function ensureFolioDir(vaultRoot: string): Promise<void> {
  const folioDir = path.join(vaultRoot, '.folio');
  await fs.mkdir(path.join(folioDir, 'tmp'), { recursive: true });
  await fs.mkdir(path.join(folioDir, 'templates'), { recursive: true });
  const gitignorePath = path.join(folioDir, '.gitignore');
  try {
    await fs.access(gitignorePath);
  } catch {
    await fs.writeFile(gitignorePath, 'tmp/\nindex.db\nindex.db-wal\nindex.db-shm\n*.corrupt*\n', 'utf8');
  }
}
