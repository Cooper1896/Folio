import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeServerRequest {
  method: string;
  url: string;
  body?: unknown;
}

export interface FakeOpenAIServer {
  baseUrl: string;
  requests: FakeServerRequest[];
  close: () => Promise<void>;
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function writeSseChunks(res: http.ServerResponse, chunks: string[]): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  for (const delta of chunks) {
    const payload = JSON.stringify({
      id: 'chatcmpl-test',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { content: delta }, finish_reason: null }],
    });
    res.write(`data: ${payload}\n\n`);
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

export async function startFakeOpenAIServer(): Promise<FakeOpenAIServer> {
  const requests: FakeServerRequest[] = [];

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = req.url ?? '/';
    const body = method === 'POST' ? await readJsonBody(req).catch(() => undefined) : undefined;
    requests.push({ method, url, body });

    if (method === 'GET' && url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'gpt-4o-mini', object: 'model' },
            { id: 'text-embedding-3-small', object: 'model' },
          ],
        }),
      );
      return;
    }

    if (method === 'POST' && url.endsWith('/embeddings')) {
      const parsed = (body ?? {}) as { input?: string | string[] };
      const texts = Array.isArray(parsed.input) ? parsed.input : [String(parsed.input ?? '')];
      const data = texts.map((t, index) => {
        const len = Math.max(1, t.length);
        const raw = [
          Math.cos(len * 0.13),
          Math.sin(len * 0.27),
          Math.cos(index + 0.5),
          Math.sin(index + 1.1),
        ];
        const norm = Math.hypot(...raw) || 1;
        return {
          object: 'embedding',
          index,
          embedding: raw.map((v) => v / norm),
        };
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data }));
      return;
    }

    if (method === 'POST' && url.endsWith('/chat/completions')) {
      const parsed = (body ?? {}) as {
        stream?: boolean;
        messages?: Array<{ role: string; content: string }>;
      };
      const msgs = parsed.messages ?? [];
      const systemMsg = msgs.find((m) => m.role === 'system')?.content ?? '';
      const userMsg = msgs.filter((m) => m.role === 'user').pop()?.content ?? '';

      let replyChunks: string[];
      if (systemMsg.includes('Spotlight protocol:')) {
        const quoteMatch = /The user is currently discussing this exact sentence:\s*"([^"]+)"/.exec(systemMsg);
        const blockMatch = /\[b:([A-Za-z0-9_-]+)\]/.exec(systemMsg);
        const quoteText = quoteMatch?.[1] ?? 'Tombstone compaction must wait for vector clocks.';
        const blockId = blockMatch?.[1] ?? 'b_spotlight_1';
        const spotlightJson = JSON.stringify({
          blockId,
          quoteText,
          prefix: '',
          suffix: '',
          rationale: 'Highlights the causal ordering constraint in [[CRDT Merge Notes]].',
          suggestedReplacement: `${quoteText} (Verified with [[CRDT Merge Notes]].)`,
        });
        replyChunks = [
          '<folio-spotlight>',
          spotlightJson,
          '</folio-spotlight>\n\n',
          'This sentence establishes the causal invariant linked to [[CRDT Merge Notes]] ',
          'and [[Local-First PKM Architecture]].',
        ];
      } else if (systemMsg.includes('Instant Vault Answer')) {
        replyChunks = [
          'Based on [[Local-First PKM Architecture]] and [[CRDT Merge Notes]], ',
          `the vault answers "${userMsg.slice(0, 40)}" with local SQLite FTS5 and vector clocks.`,
        ];
      } else if (systemMsg.includes('AI Daily Briefing')) {
        replyChunks = [
          'Review pending work in [[Local-First PKM Architecture]] and [[CRDT Merge Notes]] today.',
        ];
      } else {
        replyChunks = [
          'Grounded response citing [[Local-First PKM Architecture]] and [[CRDT Merge Notes]].',
        ];
      }

      if (parsed.stream !== false) {
        writeSseChunks(res, replyChunks);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-test',
            object: 'chat.completion',
            choices: [{ index: 0, message: { role: 'assistant', content: replyChunks.join('') }, finish_reason: 'stop' }],
          }),
        );
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
