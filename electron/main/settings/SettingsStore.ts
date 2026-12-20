import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { AIProviderId } from '@shared/types/ai';
import type { AppSettings, ProviderConfig } from '@shared/types/settings';
import type { SecretStore } from './secrets';

function defaultProviders(): Record<AIProviderId, Omit<ProviderConfig, 'hasApiKey'>> {
  return {
    ollama: {
      id: 'ollama',
      enabled: true,
      baseUrl: 'http://127.0.0.1:11434',
      chatModel: 'llama3.1:8b',
      embedModel: 'nomic-embed-text',
    },
    'openai-compatible': {
      id: 'openai-compatible',
      enabled: false,
      baseUrl: 'https://api.openai.com/v1',
      chatModel: 'gpt-4.1-mini',
      embedModel: 'text-embedding-3-small',
    },
    gemini: {
      id: 'gemini',
      enabled: false,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      chatModel: 'gemini-2.5-flash',
      embedModel: 'text-embedding-004',
    },
    anthropic: {
      id: 'anthropic',
      enabled: false,
      baseUrl: 'https://api.anthropic.com/v1',
      chatModel: 'claude-sonnet-4-20250514',
      embedModel: null,
    },
  };
}

interface StoredSettings {
  version: 1;
  activeChatProvider: AIProviderId | null;
  activeEmbedProvider: Exclude<AIProviderId, 'anthropic'> | null;
  providers: Record<AIProviderId, Omit<ProviderConfig, 'hasApiKey'>>;
  privacy: AppSettings['privacy'];
  appearance: AppSettings['appearance'];
  features: AppSettings['features'];
  shortcuts: Record<string, string>;
  recentVaults: AppSettings['recentVaults'];
}

export class SettingsStore {
  private state: StoredSettings;

  constructor(private readonly secrets: SecretStore) {
    this.state = {
      version: 1,
      activeChatProvider: null,
      activeEmbedProvider: null,
      providers: defaultProviders(),
      privacy: {
        restrictToLocalScope: true,
        privateFolders: ['Private'],
      },
      appearance: {
        theme: 'crisp-light',
        fontSizePx: 15,
        readingWidthPx: 720,
      },
      features: {
        graphSemanticLinks: true,
        dailyAutoBriefing: false,
      },
      shortcuts: {},
      recentVaults: [],
    };
  }

  private getFilePath(): string {
    return path.join(app.getPath('userData'), 'settings.json');
  }

  async load(): Promise<void> {
    await this.secrets.load();
    try {
      const raw = await fs.readFile(this.getFilePath(), 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredSettings>;
      const baseProviders = defaultProviders();
      for (const key of Object.keys(baseProviders) as AIProviderId[]) {
        if (parsed.providers?.[key]) {
          baseProviders[key] = { ...baseProviders[key], ...parsed.providers[key], id: key };
        }
      }
      this.state = {
        version: 1,
        activeChatProvider: parsed.activeChatProvider ?? null,
        activeEmbedProvider: parsed.activeEmbedProvider ?? null,
        providers: baseProviders,
        privacy: { ...this.state.privacy, ...(parsed.privacy ?? {}) },
        appearance: { ...this.state.appearance, ...(parsed.appearance ?? {}), theme: 'crisp-light' },
        features: { ...this.state.features, ...(parsed.features ?? {}) },
        shortcuts: parsed.shortcuts ?? {},
        recentVaults: Array.isArray(parsed.recentVaults) ? parsed.recentVaults.slice(0, 10) : [],
      };
    } catch {
      // First run defaults
    }
  }

  get(): AppSettings {
    const providers = {} as AppSettings['providers'];
    for (const id of Object.keys(this.state.providers) as AIProviderId[]) {
      providers[id] = {
        ...this.state.providers[id],
        hasApiKey: this.secrets.has(id),
      };
    }
    return {
      activeChatProvider: this.state.activeChatProvider,
      activeEmbedProvider: this.state.activeEmbedProvider,
      providers,
      privacy: { ...this.state.privacy, privateFolders: [...this.state.privacy.privateFolders] },
      appearance: { ...this.state.appearance },
      features: { ...this.state.features },
      shortcuts: { ...this.state.shortcuts },
      recentVaults: [...this.state.recentVaults],
      secrets: this.secrets.getStatus(),
    };
  }

  async update(
    patch: Partial<Omit<AppSettings, 'providers' | 'recentVaults' | 'secrets'>>,
  ): Promise<AppSettings> {
    if (patch.activeChatProvider !== undefined) this.state.activeChatProvider = patch.activeChatProvider;
    if (patch.activeEmbedProvider !== undefined) this.state.activeEmbedProvider = patch.activeEmbedProvider;
    if (patch.privacy) this.state.privacy = { ...this.state.privacy, ...patch.privacy };
    if (patch.appearance) this.state.appearance = { ...this.state.appearance, ...patch.appearance, theme: 'crisp-light' };
    if (patch.features) this.state.features = { ...this.state.features, ...patch.features };
    if (patch.shortcuts) this.state.shortcuts = { ...this.state.shortcuts, ...patch.shortcuts };
    await this.persist();
    return this.get();
  }

  async updateProvider(
    id: AIProviderId,
    config: Partial<Omit<ProviderConfig, 'id' | 'hasApiKey'>>,
    apiKey?: string | null,
  ): Promise<AppSettings> {
    this.state.providers[id] = { ...this.state.providers[id], ...config, id };
    if (apiKey !== undefined) {
      await this.secrets.set(id, apiKey);
    }
    await this.persist();
    return this.get();
  }

  async recordRecentVault(rootPath: string, name: string): Promise<void> {
    const filtered = this.state.recentVaults.filter(
      (v) => v.rootPath.toLowerCase() !== rootPath.toLowerCase(),
    );
    this.state.recentVaults = [{ rootPath, name, lastOpenedAt: Date.now() }, ...filtered].slice(0, 8);
    await this.persist();
  }

  private async persist(): Promise<void> {
    const fp = this.getFilePath();
    await fs.mkdir(path.dirname(fp), { recursive: true });
    await fs.writeFile(fp, JSON.stringify(this.state, null, 2), 'utf8');
  }
}
