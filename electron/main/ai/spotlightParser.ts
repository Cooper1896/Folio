import { spotlightPayloadSchema } from '@shared/ipc/schemas';
import type { SpotlightPayload } from '@shared/types/ai';

const OPEN_TAG = '<folio-spotlight>';
const CLOSE_TAG = '</folio-spotlight>';

export class SpotlightStreamParser {
  private decided = false;
  private insideTag = false;
  private stripLeadingNewlines = false;
  private headerBuffer = '';
  private jsonBuffer = '';
  private spotlight: SpotlightPayload | null = null;

  push(chunk: string): { visibleDelta: string; spotlight: SpotlightPayload | null } {
    if (this.decided && !this.insideTag) {
      if (this.stripLeadingNewlines) {
        const cleaned = chunk.replace(/^[\r\n]+/, '');
        if (cleaned.length > 0) this.stripLeadingNewlines = false;
        return { visibleDelta: cleaned, spotlight: null };
      }
      return { visibleDelta: chunk, spotlight: null };
    }

    if (!this.decided) {
      this.headerBuffer += chunk;
      const trimmedStart = this.headerBuffer.trimStart();
      if (!trimmedStart) {
        return { visibleDelta: '', spotlight: null };
      }
      if (OPEN_TAG.startsWith(trimmedStart)) {
        // Still waiting to confirm open tag
        return { visibleDelta: '', spotlight: null };
      }
      if (trimmedStart.startsWith(OPEN_TAG)) {
        this.decided = true;
        this.insideTag = true;
        const after = trimmedStart.slice(OPEN_TAG.length);
        this.headerBuffer = '';
        return this.consumeTagBody(after);
      }
      // Definitely normal prose
      this.decided = true;
      const out = this.headerBuffer;
      this.headerBuffer = '';
      return { visibleDelta: out, spotlight: null };
    }

    return this.consumeTagBody(chunk);
  }

  flush(): { visibleDelta: string; spotlight: SpotlightPayload | null } {
    if (!this.decided && this.headerBuffer) {
      this.decided = true;
      const out = this.headerBuffer;
      this.headerBuffer = '';
      if (OPEN_TAG.startsWith(out.trimStart())) {
        // Stream ended mid-opening-tag prefix; discard cleanly without leaking tag fragment
        return { visibleDelta: '', spotlight: null };
      }
      return { visibleDelta: out, spotlight: null };
    }
    if (this.insideTag) {
      // Stream truncated before </folio-spotlight>; discard incomplete tag cleanly without leaking raw JSON
      this.insideTag = false;
      this.jsonBuffer = '';
      return { visibleDelta: '', spotlight: null };
    }
    return { visibleDelta: '', spotlight: null };
  }

  getSpotlight(): SpotlightPayload | null {
    return this.spotlight;
  }

  private consumeTagBody(text: string): { visibleDelta: string; spotlight: SpotlightPayload | null } {
    this.jsonBuffer += text;
    const closeIdx = this.jsonBuffer.indexOf(CLOSE_TAG);
    if (closeIdx === -1) {
      return { visibleDelta: '', spotlight: null };
    }

    const rawJson = this.jsonBuffer.slice(0, closeIdx).trim();
    const rawRem = this.jsonBuffer.slice(closeIdx + CLOSE_TAG.length);
    const remainder = rawRem.replace(/^[\r\n]+/, '');
    this.stripLeadingNewlines = remainder.length === 0;
    this.insideTag = false;
    this.jsonBuffer = '';

    let emitted: SpotlightPayload | null = null;
    try {
      const parsed = JSON.parse(rawJson);
      const valid = spotlightPayloadSchema.safeParse(parsed);
      if (valid.success) {
        this.spotlight = valid.data;
        emitted = valid.data;
      }
    } catch {
      // Malformed envelope: discard cleanly and stream remaining prose
    }

    return { visibleDelta: remainder, spotlight: emitted };
  }
}
