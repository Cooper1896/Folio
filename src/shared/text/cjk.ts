const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const CJK_GLOBAL_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

export function hasCJK(text: string): boolean {
  return CJK_RE.test(text);
}

export function countCJK(text: string): number {
  const m = text.match(CJK_GLOBAL_RE);
  return m ? m.length : 0;
}

export function isShortCJKQuery(query: string): boolean {
  const trimmed = query.trim();
  return hasCJK(trimmed) && Array.from(trimmed).length < 3;
}

export function normalizeFullWidthBrackets(text: string): string {
  return text.replace(/【【/g, '[[').replace(/】】/g, ']]');
}

export function countWords(text: string): number {
  const stripped = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
  const cjk = countCJK(stripped);
  const nonCjk = stripped.replace(CJK_GLOBAL_RE, ' ').trim();
  const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
  return cjk + latinWords;
}
