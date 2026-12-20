import { parseWikiLinkInner, formatWikiLinkMarkdown } from '@shared/markdown/wikiLink';

export interface LinkRewriteResult {
  content: string;
  changed: boolean;
  replacements: number;
}

export function rewriteWikiLinksInContent(
  content: string,
  oldStem: string,
  newStem: string,
  oldRelNoExt?: string,
  newRelNoExt?: string,
): LinkRewriteResult {
  const oldStemLower = oldStem.toLowerCase();
  const oldRelLower = oldRelNoExt?.toLowerCase();
  let replacements = 0;

  // Skip fenced code blocks and inline code when rewriting
  const segments = content.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
  const out = segments.map((seg, idx) => {
    if (idx % 2 === 1) return seg;
    return seg.replace(/(!?)\[\[([^[\]\n]+?)\]\]/g, (full, bang: string, inner: string) => {
      const parsed = parseWikiLinkInner(inner, bang === '!');
      const targetLower = parsed.targetStem.toLowerCase();
      const matchesStem = targetLower === oldStemLower;
      const matchesRel = oldRelLower !== undefined && targetLower === oldRelLower;
      if (!matchesStem && !matchesRel) return full;

      const updatedTargetStem = matchesRel && newRelNoExt ? newRelNoExt : newStem;
      let rebuiltTarget = updatedTargetStem;
      if (parsed.targetHeading) rebuiltTarget += `#${parsed.targetHeading}`;
      else if (parsed.targetBlockRef) rebuiltTarget += `#^${parsed.targetBlockRef}`;

      replacements++;
      return formatWikiLinkMarkdown(rebuiltTarget, parsed.alias, parsed.isEmbed);
    });
  });

  return {
    content: out.join(''),
    changed: replacements > 0,
    replacements,
  };
}
