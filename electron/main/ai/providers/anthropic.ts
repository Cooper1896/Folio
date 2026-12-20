import { AIProviderError, type AIProviderAdapter, type ProbeParams, type StreamChatParams } from './types';
import { classifyHttpError, fetchConnectWithTimeout, fetchWithTimeout, readSSEStream } from './http';

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export const anthropicAdapter: AIProviderAdapter = {
  id: 'anthropic',
  supportsEmbeddings: false,

  async streamChat(params: StreamChatParams): Promise<string> {
    if (!params.apiKey) throw new AIProviderError('AI_AUTH_ERROR', 'Anthropic API key missing', { retryable: false });
    const systemMsg = params.messages.find((m) => m.role === 'system')?.content;
    const messages = params.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }));

    const res = await fetchConnectWithTimeout(`${trimSlash(params.baseUrl)}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': params.apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        system: systemMsg,
        messages,
        max_tokens: params.maxTokens ?? 2048,
        temperature: params.temperature ?? 0.3,
        stream: true,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body, res.headers.get('retry-after'));
    }

    let full = '';
    await readSSEStream(
      res,
      (data, evName) => {
        if (evName && evName !== 'content_block_delta') return;
        try {
          const json = JSON.parse(data) as {
            type?: string;
            delta?: { type?: string; text?: string };
          };
          if (json.type === 'content_block_delta' && typeof json.delta?.text === 'string') {
            full += json.delta.text;
            params.onDelta(json.delta.text);
          }
        } catch {
          // ignore
        }
      },
      params.signal,
    );
    return full;
  },

  async listModels(params: ProbeParams): Promise<string[]> {
    if (!params.apiKey) throw new AIProviderError('AI_AUTH_ERROR', 'Anthropic API key missing', { retryable: false });
    const res = await fetchWithTimeout(
      `${trimSlash(params.baseUrl)}/models`,
      {
        headers: {
          'x-api-key': params.apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: params.signal,
      },
      6000,
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body, res.headers.get('retry-after'));
    }
    const json = (await res.json()) as { data?: Array<{ id: string }> };
    return (json.data ?? []).map((m) => m.id).slice(0, 40);
  },
};
