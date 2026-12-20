export type EolStyle = 'LF' | 'CRLF';

export interface DecodedText {
  text: string;
  eol: EolStyle;
  hasBom: boolean;
  hasTrailingNewline: boolean;
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

export function decodeTextBuffer(buf: Buffer): DecodedText {
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const raw = (hasBom ? buf.subarray(3) : buf).toString('utf8');
  const crlfMatches = raw.match(/\r\n/g)?.length ?? 0;
  const lfOnlyMatches = raw.replace(/\r\n/g, '').match(/\n/g)?.length ?? 0;
  const eol: EolStyle = crlfMatches > lfOnlyMatches ? 'CRLF' : 'LF';
  const normalized = raw.replace(/\r\n/g, '\n');
  return {
    text: normalized,
    eol,
    hasBom,
    hasTrailingNewline: normalized.endsWith('\n'),
  };
}

export function encodeTextBuffer(
  text: string,
  opts: {
    eol: EolStyle;
    hasBom: boolean;
    preserveTrailingNewline?: boolean;
    /** Strip every trailing newline (used to keep files that had none byte-identical). */
    stripTrailingNewline?: boolean;
  },
): Buffer {
  let normalized = text.replace(/\r\n/g, '\n');
  if (opts.stripTrailingNewline) {
    normalized = normalized.replace(/\n+$/, '');
  } else if (opts.preserveTrailingNewline && normalized.length > 0 && !normalized.endsWith('\n')) {
    normalized += '\n';
  }
  const withEol = opts.eol === 'CRLF' ? normalized.replace(/\n/g, '\r\n') : normalized;
  const bodyBuf = Buffer.from(withEol, 'utf8');
  return opts.hasBom ? Buffer.concat([UTF8_BOM, bodyBuf]) : bodyBuf;
}
