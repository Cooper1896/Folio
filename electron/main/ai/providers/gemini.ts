import { AIProviderError, type AIProviderAdapter, type EmbedParams, type ProbeParams, type StreamChatParams } from './types';
import { classifyHttpError, fetchConnectWithTimeout, fetchWithTimeout, readSSEStream } from './http';

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export const geminiAdapter: AIProviderAdapter = {
  id: 'gemini',
  supportsEmbeddings: true,

  async streamChat(params: StreamChatParams): Promise<string> {
    if (!params.apiKey) throw new AIProviderError('AI_AUTH_ERROR', 'Gemini API key missing', { retryable: false });
    const systemMsg = params.messages.find((m) => m.role === 'system')?.content;
    const contents = params.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const modelPath = params.model.startsWith('models/') ? params.model : `models/${params.model}`;
    const url = `${trimSlash(params.baseUrl)}/${modelPath}:streamGenerateContent?alt=sse&key=${encodeURIComponent(params.apiKey)}`;
    const res = await fetchConnectWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        systemInstruction: systemMsg ? { parts: [{ text: systemMsg }] } : undefined,
        contents,
        generationConfig: {
          temperature: params.temperature ?? 0.3,
          maxOutputTokens: params.maxTokens,
        },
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
        try {
          const json = JSON.parse(data) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
          if (text) {
            full += text;
            params.onDelta(text);
          }
        } catch {
          // ignore
        }
      },
      params.signal,
    );
    return full;
  },

  async embed(params: EmbedParams): Promise<number[][]> {
    if (!params.apiKey) throw new AIProviderError('AI_AUTH_ERROR', 'Gemini API key missing', { retryable: false });
    const modelPath = params.model.startsWith('models/') ? params.model : `models/${params.model}`;
    const url = `${trimSlash(params.baseUrl)}/${modelPath}:batchEmbedContents?key=${encodeURIComponent(params.apiKey)}`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        requests: params.texts.map((t) => ({
          model: modelPath,
          content: { parts: [{ text: t }] },
        })),
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body, res.headers.get('retry-after'));
    }
    const json = (await res.json()) as { embeddings?: Array<{ values: number[] }> };
    return (json.embeddings ?? []).map((e) => e.values);
  },

  async listModels(params: ProbeParams): Promise<string[]> {
    if (!params.apiKey) throw new AIProviderError('AI_AUTH_ERROR', 'Gemini API key missing', { retryable: false });
    const url = `${trimSlash(params.baseUrl)}/models?key=${encodeURIComponent(params.apiKey)}`;
    const res = await fetchWithTimeout(url, { signal: params.signal }, 6000);
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw classifyHttpError(res.status, body, res.headers.get('retry-after'));
    }
    const json = (await res.json()) as { models?: Array<{ name: string }> };
    return (json.models ?? []).map((m) => m.name.replace(/^models\//, '')).slice(0, 60);
  },
};
