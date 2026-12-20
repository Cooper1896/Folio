import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const TARGET_DIR = resolve('src/renderer');
const ALLOWED_EXT = new Set(['.ts', '.tsx', '.css', '.html']);
const EMOJI_RE = /\p{Extended_Pictographic}/gu;

const violations = [];

function walk(dir) {
  let entries = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full);
    } else if (ALLOWED_EXT.has(extname(name))) {
      const text = readFileSync(full, 'utf8');
      const lines = text.split(/\r?\n/);
      lines.forEach((line, idx) => {
        const matches = line.match(EMOJI_RE);
        if (matches) {
          violations.push({ file: full, line: idx + 1, chars: matches.join(' ') });
        }
      });
    }
  }
}

walk(TARGET_DIR);

if (violations.length > 0) {
  console.error('[check-no-emoji] Found disallowed emoji characters in src/renderer:');
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} -> ${v.chars}`);
  }
  process.exit(1);
}

console.log('[check-no-emoji] OK (0 emojis in src/renderer)');
