import fs from 'node:fs/promises';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import type { AIProviderId } from '@shared/types/ai';
import { createLogger } from '../util/logger';

const log = createLogger('secrets');

export class SecretsEncryptionUnavailableError extends Error {
  constructor() {
    super(
      'SECRETS_ENCRYPTION_UNAVAILABLE: this operating system has no usable keyring, so API keys cannot be stored securely',
    );
    this.name = 'SecretsEncryptionUnavailableError';
  }
}

function parseJsonObject(text: string): Record<string, string> | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // not JSON
  }
  return null;
}

export class SecretStore {
  private secrets = new Map<AIProviderId, string>();
  private loaded = false;
  private plaintextStoreDetected = false;

  private getFilePath(): string {
    return path.join(app.getPath('userData'), 'secrets.bin');
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    let buf: Buffer;
    try {
      buf = await fs.readFile(this.getFilePath());
    } catch {
      // No secrets saved yet
      return;
    }

    const encryptionAvailable = safeStorage.isEncryptionAvailable();
    let raw: string | null = null;
    if (encryptionAvailable) {
      try {
        raw = safeStorage.decryptString(buf);
      } catch {
        raw = null;
      }
    }
    if (raw === null) {
      // Either the OS keyring is unavailable or the file was written without encryption.
      const asText = buf.toString('utf8');
      if (parseJsonObject(asText)) {
        raw = asText;
        this.plaintextStoreDetected = true;
        log.warn(
          'secrets.bin is not encrypted with the OS keyring (stored keys are plaintext) - please re-enter your API keys',
        );
      }
    }
    if (raw === null) {
      if (!encryptionAvailable) {
        log.warn('safeStorage encryption unavailable and secrets.bin could not be read');
      }
      return;
    }

    const obj = parseJsonObject(raw) ?? {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string' && v.trim()) {
        this.secrets.set(k as AIProviderId, v);
      }
    }
  }

  getStatus(): { encryptionAvailable: boolean; plaintextStoreDetected: boolean } {
    return {
      encryptionAvailable: safeStorage.isEncryptionAvailable(),
      plaintextStoreDetected: this.plaintextStoreDetected,
    };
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

    if (!safeStorage.isEncryptionAvailable()) {
      if (Object.keys(obj).length === 0) {
        // Nothing sensitive left - remove the plaintext file instead of rewriting it.
        await fs.unlink(this.getFilePath()).catch(() => undefined);
        this.plaintextStoreDetected = false;
        return;
      }
      // Never write API keys to disk unencrypted.
      log.error('safeStorage encryption unavailable; refusing to store the API key in plaintext');
      throw new SecretsEncryptionUnavailableError();
    }

    const json = JSON.stringify(obj);
    const out = safeStorage.encryptString(json);
    const fp = this.getFilePath();
    await fs.mkdir(path.dirname(fp), { recursive: true });
    await fs.writeFile(fp, out);
    this.plaintextStoreDetected = false;
  }
}
