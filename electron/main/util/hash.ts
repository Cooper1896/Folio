import { createHash } from 'node:crypto';

export function sha256Hex(input: Buffer | Uint8Array | string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function fnv1a32Base36(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function deterministicUid(pathKey: string): string {
  const h = sha256Hex(`folio-note:${pathKey}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
