import { ALLOWED_CALLOUT_TYPES } from '../constants';

export type CalloutType = 'note' | 'tip' | 'info' | 'warning' | 'danger' | 'quote';

export interface CalloutHeader {
  calloutType: CalloutType;
  title: string;
}

const CALLOUT_HEADER_RE = /^\[!([A-Za-z]+)\][+-]?[ \t]*(.*)$/;

export function parseCalloutHeader(firstLine: string): CalloutHeader | null {
  const m = CALLOUT_HEADER_RE.exec(firstLine.trim());
  if (!m) return null;
  const rawType = m[1].toLowerCase();
  const calloutType = (ALLOWED_CALLOUT_TYPES.has(rawType) ? rawType : 'note') as CalloutType;
  const defaultTitle = calloutType.charAt(0).toUpperCase() + calloutType.slice(1);
  return {
    calloutType,
    title: m[2].trim() || defaultTitle,
  };
}

export function formatCalloutHeader(calloutType: CalloutType, title: string): string {
  return `[!${calloutType}] ${title.trim()}`.trimEnd();
}
