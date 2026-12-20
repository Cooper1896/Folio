import type { AIProviderId } from '@shared/types/ai';
import type { FolioErrorCode } from '@shared/types/result';

export type AIProviderErrorCode = Extract<
  FolioErrorCode,
  'AI_OFFLINE' | 'AI_AUTH_ERROR' | 'AI_RATE_LIMITED' | 'AI_PROVIDER_ERROR'
>;

export class AIProviderError extends Error {
  readonly code: AIProviderErrorCode;
  readonly retryable: boolean;
  readonly statusCode?: number;
  readonly retryAfterSec?: number;

  constructor(
    code: AIProviderErrorCode,
    message: string,
    opts?: { retryable?: boolean; statusCode?: number; retryAfterSec?: number; cause?: unknown },
  ) {
    super(message, opts?.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'AIProviderError';
    this.code = code;
    this.retryable = opts?.retryable ?? (code === 'AI_RATE_LIMITED' || code === 'AI_OFFLINE' || code === 'AI_PROVIDER_ERROR');
    this.statusCode = opts?.statusCode;
    this.retryAfterSec = opts?.retryAfterSec;
  }
}

export interface ChatMessageInput {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface StreamChatParams {
  model: string;
  baseUrl: string;
  apiKey: string | null;
  messages: ChatMessageInput[];
  temperature?: number;
  maxTokens?: number;
  signal: AbortSignal;
  onDelta: (text: string) => void;
}

export interface EmbedParams {
  model: string;
  baseUrl: string;
  apiKey: string | null;
  texts: string[];
  signal?: AbortSignal;
}

export interface ProbeParams {
  baseUrl: string;
  apiKey: string | null;
  signal?: AbortSignal;
}

export interface AIProviderAdapter {
  id: AIProviderId;
  supportsEmbeddings: boolean;
  streamChat(params: StreamChatParams): Promise<string>;
  embed?(params: EmbedParams): Promise<number[][]>;
  listModels(params: ProbeParams): Promise<string[]>;
}
