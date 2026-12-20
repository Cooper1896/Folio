import path from 'node:path';
import fs from 'node:fs/promises';
import { protocol, net } from 'electron';
import { pathToFileURL } from 'node:url';
import { assertInsideVaultReal } from './vault/paths';

const MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

export function registerAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'folio-asset',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
      },
    },
  ]);
}

export function registerAssetProtocolHandler(getVaultRoot: () => string | null): void {
  protocol.handle('folio-asset', async (request) => {
    const root = getVaultRoot();
    if (!root) return new Response('Vault not open', { status: 404 });
    try {
      const url = new URL(request.url);
      let rawRel: string;
      if (url.hostname === 'vault') {
        rawRel = url.pathname.replace(/^\/+/, '');
      } else if (!url.hostname) {
        rawRel = url.pathname.replace(/^\/+/, '').replace(/^vault\//i, '');
      } else {
        // Preserve original case if caller omitted 'vault/' host (e.g. folio-asset://Attachments/foo.png)
        const afterScheme = request.url.replace(/^folio-asset:\/\//i, '').split(/[?#]/)[0];
        rawRel = afterScheme.replace(/^\/+/, '').replace(/^vault\//i, '');
      }
      const relPath = decodeURIComponent(rawRel);
      const abs = await assertInsideVaultReal(root, relPath);
      await fs.access(abs);
      const ext = path.extname(abs).toLowerCase();
      const mime = MIME_MAP[ext] ?? 'application/octet-stream';
      const upstream = await net.fetch(pathToFileURL(abs).toString());
      return new Response(upstream.body, {
        status: 200,
        headers: { 'Content-Type': mime },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}
