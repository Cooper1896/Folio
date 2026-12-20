import { describe, expect, it } from 'vitest';
import { decodeTextBuffer, encodeTextBuffer } from '@main/vault/textCodec';

describe('textCodec UTF-8 BOM and CRLF/LF preservation', () => {
  it('detects LF without BOM and normalizes newlines', () => {
    const raw = Buffer.from('# Title\n\nParagraph\n', 'utf8');
    const decoded = decodeTextBuffer(raw);
    expect(decoded.hasBom).toBe(false);
    expect(decoded.eol).toBe('LF');
    expect(decoded.hasTrailingNewline).toBe(true);
    expect(decoded.text).toBe('# Title\n\nParagraph\n');
  });

  it('detects CRLF and UTF-8 BOM and round-trips exact bytes', () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const content = '# Windows Note\r\n\r\n本地优先\r\n';
    const input = Buffer.concat([bom, Buffer.from(content, 'utf8')]);

    const decoded = decodeTextBuffer(input);
    expect(decoded.hasBom).toBe(true);
    expect(decoded.eol).toBe('CRLF');
    expect(decoded.text).toBe('# Windows Note\n\n本地优先\n');

    const reEncoded = encodeTextBuffer(decoded.text, {
      eol: decoded.eol,
      hasBom: decoded.hasBom,
      preserveTrailingNewline: decoded.hasTrailingNewline,
    });
    expect(reEncoded.equals(input)).toBe(true);
  });

  it('preserves trailing newline when requested without duplicating it', () => {
    const a = encodeTextBuffer('Hello', { eol: 'LF', hasBom: false, preserveTrailingNewline: true });
    const b = encodeTextBuffer('Hello\n', { eol: 'LF', hasBom: false, preserveTrailingNewline: true });
    expect(a.toString('utf8')).toBe('Hello\n');
    expect(b.toString('utf8')).toBe('Hello\n');
  });

  it('keeps a note without a trailing newline byte-identical after an edit (C-7)', () => {
    const disk = Buffer.from('# Title\n\nNo trailing newline here', 'utf8');
    const decoded = decodeTextBuffer(disk);
    expect(decoded.hasTrailingNewline).toBe(false);

    const edited = decoded.text.replace('here', 'there');
    const reEncoded = encodeTextBuffer(edited, {
      eol: decoded.eol,
      hasBom: decoded.hasBom,
      preserveTrailingNewline: decoded.hasTrailingNewline,
      stripTrailingNewline: !decoded.hasTrailingNewline,
    });
    expect(reEncoded.toString('utf8')).toBe('# Title\n\nNo trailing newline there');
    expect(reEncoded.toString('utf8').endsWith('\n')).toBe(false);
  });

  it('strips every trailing newline when stripTrailingNewline is set', () => {
    const out = encodeTextBuffer('Body\n\n\n', {
      eol: 'LF',
      hasBom: false,
      stripTrailingNewline: true,
    });
    expect(out.toString('utf8')).toBe('Body');
  });
});
