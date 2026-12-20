import fs from 'node:fs/promises';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import type { AIProviderId } from '@shared/types/ai';
import { createLogger } from '../util/logger';

const log = createLogger('secrets');

export class SecretStore {
  private secrets = new Map<AIProviderId, string>();
  private loaded = false;

  private getFilePath(): string {
    return path.join(app.getPath('userData'), 'secrets.bin');
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const buf = await fs.readFile(this.getFilePath());
      const raw = safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(buf)
        : buf.toString('utf8');
      const obj = JSON.parse(raw) as Record<string, string>;
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string' && v.trim()) {
          this.secrets.set(k as AIProviderId, v);
        }
      }
    } catch {
      // No secrets saved yet or decryption unavailable on new machine
    }
  }

  get(providerId: AIProviderId): string | null {
    return this.secrets.get(providerId) ?? null;
  }

  has(providerId: AIProviderId): boolean {
    const v = this.secrets.get(providerId);
    return Boolean(v && v.trim().length > 0);
  }

  async set(providerId: AIProviderId, apiKey: string | null): Promise<void> {
    await this.load();
    if (!apiKey || !apiKey.trim()) {
      this.secrets.delete(providerId);
    } else {
      this.secrets.set(providerId, apiKey.trim());
    }
    const obj: Record<string, string> = {};
    for (const [k, v] of this.secrets.entries()) obj[k] = v;
    const json = JSON.stringify(obj);
    const out = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(json)
      : Buffer.from(json, 'utf8');
    if (!safeStorage.isEncryptionAvailable()) {
      log.warn('safeStorage encryption unavailable; falling back to plaintext secrets store');
    }
    const fp = this.getFilePath();
    await fs.mkdir(path.dirname(fp), { recursive: true });
    await fs.writeFile(fp, out);
  }
}
