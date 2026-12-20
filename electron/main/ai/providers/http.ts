import { createParser } from 'eventsource-parser';
import { AIProviderError } from './types';

function parseRetryAfter(header: string | null | undefined): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(1, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return undefined;
}

export function classifyHttpError(
  status: number,
  body: string,
  retryAfterHeader?: string | null,
): AIProviderError {
  const snippet = body.slice(0, 240);
  if (status === 401 || status === 403) {
    return new AIProviderError('AI_AUTH_ERROR', `Authentication failed (HTTP ${status}): ${snippet}`, {
      retryable: false,
      statusCode: status,
    });
  }
  if (status === 429) {
    const retryAfterSec = parseRetryAfter(retryAfterHeader);
    return new AIProviderError('AI_RATE_LIMITED', `Rate limited (HTTP 429): ${snippet}`, {
      retryable: true,
      statusCode: status,
      retryAfterSec,
    });
  }
  return new AIProviderError('AI_PROVIDER_ERROR', `HTTP ${status}: ${snippet}`, {
    retryable: status >= 500,
    statusCode: status,
  });
}

function isNetworkFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
  if (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'EAI_AGAIN' ||
    code === 'UND_ERR_CONNECT_TIMEOUT'
  ) {
    return true;
  }
  return msg.includes('fetch failed') || msg.includes('network') || msg.includes('econnrefused');
}

export async function readSSEStream(
  response: Response,
  onEvent: (data: string, eventName?: string) => void,
  signal: AbortSignal,
): Promise<void> {
  if (!response.body) {
    throw new AIProviderError('AI_PROVIDER_ERROR', 'Response body is empty');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = createParser({
    onEvent(ev) {
      onEvent(ev.data, ev.event);
    },
  });

  try {
    while (true) {
      if (signal.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
  } finally {
    reader.releaseLock();
  }
}

export async function readNDJSONStream(
  response: Response,
  onJson: (obj: Record<string, unknown>) => void,
  signal: AbortSignal,
): Promise<void> {
  if (!response.body) throw new AIProviderError('AI_PROVIDER_ERROR', 'Response body is empty');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      if (signal.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          onJson(JSON.parse(trimmed) as Record<string, unknown>);
        } catch {
          // Skip malformed partial lines
        }
      }
    }
    if (buffer.trim()) {
      try {
        onJson(JSON.parse(buffer.trim()) as Record<string, unknown>);
      } catch {
        // ignore trailing partial
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 30_000,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (init.signal) {
    if (init.signal.aborted) controller.abort();
    else init.signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (init.signal?.aborted) throw err;
    if (timedOut || isNetworkFailure(err)) {
      throw new AIProviderError(
        'AI_OFFLINE',
        timedOut ? `Request timed out after ${timeoutMs}ms` : err instanceof Error ? err.message : 'Network error',
        { retryable: true, cause: err },
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Applies a connection/headers timeout while allowing the streaming response body
 * to continue reading until the parent AbortSignal or server EOF.
 */
export async function fetchConnectWithTimeout(
  url: string,
  init: RequestInit & { signal: AbortSignal },
  connectTimeoutMs = 15_000,
): Promise<Response> {
  const connectController = new AbortController();
  let timedOut = false;
  const onParentAbort = () => connectController.abort();
  if (init.signal.aborted) connectController.abort();
  else init.signal.addEventListener('abort', onParentAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    connectController.abort();
  }, connectTimeoutMs);

  try {
    return await fetch(url, { ...init, signal: connectController.signal });
  } catch (err) {
    if (init.signal.aborted) throw err;
    if (timedOut || isNetworkFailure(err)) {
      throw new AIProviderError(
        'AI_OFFLINE',
        timedOut ? `Connection timed out after ${connectTimeoutMs}ms` : err instanceof Error ? err.message : 'Provider unreachable',
        { retryable: true, cause: err },
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    init.signal.removeEventListener('abort', onParentAbort);
  }
}
