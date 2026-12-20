import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function walkFiles(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(full);
  }
  return out;
}

describe('low-blur glass budget & emoji hygiene', () => {
  it('only declares backdrop-filter inside base.css utility classes', () => {
    const rendererFiles = walkFiles(path.resolve('src/renderer'), ['.ts', '.tsx', '.css']);
    const offenders: string[] = [];
    for (const f of rendererFiles) {
      if (f.endsWith('base.css')) continue;
      const content = fs.readFileSync(f, 'utf8');
      if (/backdrop-filter|backdrop-blur/i.test(content)) {
        offenders.push(f);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('contains zero emojis across src/renderer', () => {
    const rendererFiles = walkFiles(path.resolve('src/renderer'), ['.ts', '.tsx', '.css', '.html']);
    const emojiRe = /\p{Extended_Pictographic}/gu;
    const offenders: string[] = [];
    for (const f of rendererFiles) {
      const content = fs.readFileSync(f, 'utf8');
      if (emojiRe.test(content)) offenders.push(f);
      emojiRe.lastIndex = 0;
    }
    expect(offenders).toEqual([]);
  });
});
