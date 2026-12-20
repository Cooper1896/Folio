import matter from 'gray-matter';
import YAML from 'yaml';

export interface ParsedFrontmatter {
  data: Record<string, unknown>;
  rawFrontmatter: string;
  body: string;
  hasFrontmatter: boolean;
}

const yamlEngine = {
  parse: (str: string): object => {
    const parsed = YAML.parse(str, { uniqueKeys: false });
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  },
  stringify: (obj: object): string => {
    return YAML.stringify(obj, { lineWidth: 0 });
  },
};

export function splitFrontmatter(markdown: string): ParsedFrontmatter {
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(normalized);
  if (!match) {
    return {
      data: {},
      rawFrontmatter: '',
      body: normalized,
      hasFrontmatter: false,
    };
  }

  try {
    const res = matter(normalized, {
      engines: { yaml: yamlEngine },
    });
    const data =
      res.data && typeof res.data === 'object' && !Array.isArray(res.data)
        ? (res.data as Record<string, unknown>)
        : {};
    return {
      data,
      rawFrontmatter: match[1],
      body: res.content,
      hasFrontmatter: true,
    };
  } catch {
    return {
      data: {},
      rawFrontmatter: match[1],
      body: normalized.slice(match[0].length),
      hasFrontmatter: true,
    };
  }
}

export function patchFrontmatterRaw(
  rawFrontmatter: string,
  patch: Record<string, unknown>,
  deletions: string[] = [],
): { rawFrontmatter: string; data: Record<string, unknown> } {
  const cleanRaw = rawFrontmatter.replace(/\r\n?/g, '\n');
  let doc = cleanRaw.trim()
    ? YAML.parseDocument(cleanRaw, { uniqueKeys: false })
    : new YAML.Document<YAML.YAMLMap>(new YAML.YAMLMap());

  if (doc.errors.length > 0) {
    // Fallback safely on malformed YAML so saving note content never crashes
    let fallbackObj: Record<string, unknown> = {};
    try {
      const parsed = YAML.parse(cleanRaw, { uniqueKeys: false });
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        fallbackObj = parsed as Record<string, unknown>;
      }
    } catch {
      fallbackObj = {};
    }
    doc = new YAML.Document<YAML.YAMLMap>(doc.createNode(fallbackObj) as YAML.YAMLMap);
  }

  if (!(doc.contents && typeof (doc.contents as YAML.YAMLMap).set === 'function')) {
    doc.contents = doc.createNode({}) as unknown as YAML.YAMLMap;
  }

  for (const key of deletions) {
    doc.delete(key);
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      doc.delete(key);
    } else {
      doc.set(key, value);
    }
  }

  const outRaw = doc.toString({ lineWidth: 0 }).replace(/\r?\n$/, '');
  const parsed = doc.toJS();
  const data =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  return { rawFrontmatter: outRaw, data };
}

export function joinFrontmatter(rawFrontmatter: string, body: string, eol: 'LF' | 'CRLF' = 'LF'): string {
  const lineBreak = eol === 'CRLF' ? '\r\n' : '\n';
  if (!rawFrontmatter.trim()) {
    return body;
  }
  const cleanFm = rawFrontmatter.replace(/\r?\n/g, lineBreak).replace(/(\r?\n)+$/, '');
  const cleanBody = body.replace(/^(\r?\n)/, '');
  return `---${lineBreak}${cleanFm}${lineBreak}---${lineBreak}${lineBreak}${cleanBody}`;
}

export function extractFrontmatterWikiLinks(frontmatter: Record<string, unknown>): Array<{ key: string; rawTarget: string }> {
  const found: Array<{ key: string; rawTarget: string }> = [];
  const RE = /^\[\[([^[\]\n]+)\]\]$/;
  const visit = (key: string, val: unknown) => {
    if (typeof val === 'string') {
      const m = RE.exec(val.trim());
      if (m) found.push({ key, rawTarget: m[1] });
    } else if (Array.isArray(val)) {
      for (const item of val) visit(key, item);
    }
  };
  for (const [k, v] of Object.entries(frontmatter)) {
    visit(k, v);
  }
  return found;
}
