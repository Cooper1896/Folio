import type { AIProviderAdapter, EmbedParams, ProbeParams, StreamChatParams } from './types';
import { classifyHttpError, fetchConnectWithTimeout, fetchWithTimeout, readNDJSONStream } from './http';

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export const ollamaAdapter: AIProviderAdapter = {
  id: 'ollama',
  supportsEmbeddings: true,

  async streamChat(params: StreamChatParams): Promise<string> {
    const res = await fetchConnectWithTimeout(`${trimSlash(params.baseUrl)}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        messages: params.messages,
        stream: true,
        options: { temperature: params.temperature ?? 0.3 },
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body, res.headers.get('retry-after'));
    }

    let full = '';
    await readNDJSONStream(
      res,
      (json) => {
        const msg = json.message as { content?: string } | undefined;
        if (typeof msg?.content === 'string' && msg.content.length > 0) {
          full += msg.content;
          params.onDelta(msg.content);
        }
      },
      params.signal,
    );
    return full;
  },

  async embed(params: EmbedParams): Promise<number[][]> {
    const res = await fetchWithTimeout(`${trimSlash(params.baseUrl)}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        input: params.texts,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body, res.headers.get('retry-after'));
    }
    const json = (await res.json()) as { embeddings?: number[][] };
    return json.embeddings ?? [];
  },

  async listModels(params: ProbeParams): Promise<string[]> {
    const res = await fetchWithTimeout(
      `${trimSlash(params.baseUrl)}/api/tags`,
      { signal: params.signal },
      1200,
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body, res.headers.get('retry-after'));
    }
    const json = (await res.json()) as { models?: Array<{ name: string }> };
    return (json.models ?? []).map((m) => m.name);
  },
};

export async function probeOllamaQuick(baseUrl = 'http://127.0.0.1:11434'): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(`${trimSlash(baseUrl)}/api/tags`, {}, 350);
    return res.ok;
  } catch {
    return false;
  }
}
