import { describe, expect, it } from 'vitest';
import {
  extractWikiLinksFromText,
  formatWikiLinkMarkdown,
  isImageEmbedTarget,
  parseWikiLinkInner,
  tokenizeInlineSyntax,
} from '@shared/markdown/wikiLink';

describe('wiki-link parsing', () => {
  it('splits target, heading, block reference and alias', () => {
    expect(parseWikiLinkInner('CRDT Merge Notes#Key Invariants|Invariants')).toMatchObject({
      targetStem: 'CRDT Merge Notes',
      targetHeading: 'Key Invariants',
      targetBlockRef: null,
      alias: 'Invariants',
      displayText: 'Invariants',
    });
    expect(parseWikiLinkInner('Note#^abc-123')).toMatchObject({
      targetStem: 'Note',
      targetBlockRef: 'abc-123',
      targetHeading: null,
    });
    expect(parseWikiLinkInner('Note#Heading')).toMatchObject({
      targetStem: 'Note',
      targetHeading: 'Heading',
      targetBlockRef: null,
    });
  });

  it('normalizes separators, .md suffixes and folder paths', () => {
    expect(parseWikiLinkInner('01 Architecture\\CRDT Merge Notes')).toMatchObject({
      targetStem: '01 Architecture/CRDT Merge Notes',
    });
    expect(parseWikiLinkInner('Evergreen Notes.md')).toMatchObject({
      targetStem: 'Evergreen Notes',
    });
  });

  it('falls back to a generated display label', () => {
    expect(parseWikiLinkInner('Spatial Graph Spec#Force Layout').displayText).toBe(
      'Spatial Graph Spec › Force Layout',
    );
    expect(parseWikiLinkInner('01 Architecture/CRDT Merge Notes').displayText).toBe('CRDT Merge Notes');
    expect(parseWikiLinkInner('Note|').alias).toBeNull();
  });

  it('formats links and embeds back to markdown', () => {
    expect(formatWikiLinkMarkdown('CRDT Merge Notes')).toBe('[[CRDT Merge Notes]]');
    expect(formatWikiLinkMarkdown('CRDT Merge Notes', 'CRDT')).toBe('[[CRDT Merge Notes|CRDT]]');
    expect(formatWikiLinkMarkdown('CRDT Merge Notes', 'CRDT', true)).toBe('![[CRDT Merge Notes|CRDT]]');
  });

  it('tokenizes inline wiki-links, embeds and highlights', () => {
    const tokens = tokenizeInlineSyntax('see [[A|B]] and ![[C.png]] and ==hi==');
    expect(tokens.map((t) => t.type)).toEqual([
      'text',
      'wikiLink',
      'text',
      'noteEmbed',
      'text',
      'highlight',
    ]);
    expect(tokens[1].target).toBe('A');
    expect(tokens[2].value).toBe(' and ');
  });

  it('extracts every wiki-link with its embed flag', () => {
    const links = extractWikiLinksFromText('[[A]] and ![[B]] and ![[C.png]]');
    expect(links.map((l) => l.targetStem)).toEqual(['A', 'B', 'C.png']);
    expect(links.map((l) => l.isEmbed)).toEqual([false, true, true]);
  });

  it('detects image embed targets by extension', () => {
    expect(isImageEmbedTarget('Attachments/diagram.png')).toBe(true);
    expect(isImageEmbedTarget('Attachments/photo.WEBP')).toBe(true);
    expect(isImageEmbedTarget('CRDT Merge Notes')).toBe(false);
    expect(isImageEmbedTarget('Databases/Q1.folio.yaml')).toBe(false);
  });
});
