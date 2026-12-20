import type { AIProviderId } from './ai';

export interface ProviderConfig {
  id: AIProviderId;
  enabled: boolean;
  baseUrl: string;
  chatModel: string;
  embedModel: string | null;
  hasApiKey: boolean;
}

export interface AppSettings {
  activeChatProvider: AIProviderId | null;
  activeEmbedProvider: Exclude<AIProviderId, 'anthropic'> | null;
  providers: Record<AIProviderId, ProviderConfig>;
  privacy: {
    restrictToLocalScope: boolean;
    privateFolders: string[];
  };
  appearance: {
    theme: 'crisp-light';
    fontSizePx: 14 | 15 | 16;
    readingWidthPx: 680 | 720 | 780;
  };
  features: {
    graphSemanticLinks: boolean;
    dailyAutoBriefing: boolean;
  };
  shortcuts: Record<string, string>;
  recentVaults: Array<{ rootPath: string; name: string; lastOpenedAt: number }>;
  secrets: {
    encryptionAvailable: boolean;
    plaintextStoreDetected: boolean;
  };
}

export interface ProviderTestResult {
  reachable: boolean;
  latencyMs: number;
  availableModels: string[];
  error?: string;
}
