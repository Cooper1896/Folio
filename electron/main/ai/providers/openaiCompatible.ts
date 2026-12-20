import { AIProviderError, type AIProviderAdapter, type EmbedParams, type ProbeParams, type StreamChatParams } from './types';
import { classifyHttpError, fetchConnectWithTimeout, fetchWithTimeout, readSSEStream } from './http';

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export const openAICompatibleAdapter: AIProviderAdapter = {
  id: 'openai-compatible',
  supportsEmbeddings: true,

  async streamChat(params: StreamChatParams): Promise<string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.apiKey) headers.Authorization = `Bearer ${params.apiKey}`;

    const res = await fetchConnectWithTimeout(`${trimSlash(params.baseUrl)}/chat/completions`, {
      method: 'POST',
      headers,
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        messages: params.messages,
        stream: true,
        temperature: params.temperature ?? 0.3,
        max_tokens: params.maxTokens,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body, res.headers.get('retry-after'));
    }

    let full = '';
    await readSSEStream(
      res,
      (data) => {
        if (data === '[DONE]') return;
        try {
          const json = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const delta = json.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            full += delta;
            params.onDelta(delta);
          }
        } catch {
          // ignore malformed SSE data
        }
      },
      params.signal,
    );
    return full;
  },

  async embed(params: EmbedParams): Promise<number[][]> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.apiKey) headers.Authorization = `Bearer ${params.apiKey}`;
    const res = await fetchWithTimeout(`${trimSlash(params.baseUrl)}/embeddings`, {
      method: 'POST',
      headers,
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
    const json = (await res.json()) as {
      data?: Array<{ embedding: number[]; index: number }>;
    };
    if (!Array.isArray(json.data)) {
      throw new AIProviderError('AI_PROVIDER_ERROR', 'Malformed embeddings response');
    }
    const items = json.data.sort((a, b) => a.index - b.index);
    return items.map((d) => d.embedding);
  },

  async listModels(params: ProbeParams): Promise<string[]> {
    const headers: Record<string, string> = {};
    if (params.apiKey) headers.Authorization = `Bearer ${params.apiKey}`;
    const res = await fetchWithTimeout(
      `${trimSlash(params.baseUrl)}/models`,
      { headers, signal: params.signal },
      6000,
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body, res.headers.get('retry-after'));
    }
    const json = (await res.json()) as { data?: Array<{ id: string }> };
    return (json.data ?? []).map((m) => m.id).slice(0, 60);
  },
};
