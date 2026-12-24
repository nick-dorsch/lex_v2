/**
 * Incremental server-sent events parser: feed it byte chunks, get back the `data`
 * payload of each completed event. Bytes are split on newlines before decoding.
 * 0x0A never occurs inside a multi-byte UTF-8 character, so accents split across
 * chunks survive without relying on TextDecoder's `stream` option.
 */
export class SseParser {
  private readonly decoder = new TextDecoder();
  private partial: Uint8Array[] = [];
  private data: string[] = [];

  push(chunk: Uint8Array): string[] {
    const events: string[] = [];
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      this.partial.push(chunk.subarray(start, end));
      this.line(events);
      start = end + 1;
    }
    // Copied, in case the native side reuses the chunk's buffer.
    if (start < chunk.length) this.partial.push(chunk.slice(start));
    return events;
  }

  private line(events: string[]): void {
    const bytes = new Uint8Array(this.partial.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const p of this.partial) {
      bytes.set(p, offset);
      offset += p.length;
    }
    this.partial = [];
    const line = this.decoder.decode(bytes).replace(/\r$/, '');
    if (line === '') {
      if (this.data.length) events.push(this.data.join('\n'));
      this.data = [];
    } else if (line.startsWith('data:')) {
      this.data.push(line.slice(5).replace(/^ /, ''));
    }
  }
}
