import { describe, expect, it, vi } from 'vitest';
import { type HintFetch, type HintRequest, hintCacheKey, streamHint, streamTranslation } from './index';
import { type SentenceRequest, sentenceCacheKey, splitTranslation } from './index';

const req: HintRequest = {
  word: 'comieron',
  sentence: 'Los niños comieron pan.',
  previousSentence: 'Era tarde.',
  bookTitle: 'Cuentos',
  bookAuthor: 'Ana Ruiz',
  language: { code: 'es', name: 'Spanish' },
  nativeLanguage: { code: 'en', name: 'English' },
  dictionaryGlosses: ['to eat'],
};

const sse = (type: string, data: object = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const text = (t: string) => sse('content_block_delta', { index: 1, delta: { type: 'text_delta', text: t } });
const start =
  sse('message_start', { message: { id: 'msg_1', content: [], usage: { input_tokens: 400, output_tokens: 1 } } }) +
  sse('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }) +
  sse('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: '' } }) +
  sse('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'EqQB' } }) +
  sse('content_block_stop', { index: 0 }) +
  sse('content_block_start', { index: 1, content_block: { type: 'text', text: '' } });
const stop = (reason = 'end_turn') =>
  sse('content_block_stop', { index: 1 }) +
  sse('message_delta', { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 15 } }) +
  sse('message_stop');

const HINT = '"comieron" is “they ate”: niños, ¿qué? 🍞';
const happy = start + text('"comieron" is “they ate”') + sse('ping') + text(': niños, ¿qué? 🍞') + stop();

/** Response body delivering `bytes` in pieces of `size`; without `close` it hangs at the end. */
function body(sent: string, size = Infinity, { close = true, onCancel = () => {} } = {}) {
  const bytes = new TextEncoder().encode(sent);
  let at = 0;
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(c) {
      if (at < bytes.length) {
        c.enqueue(bytes.slice(at, at + size));
        at += size;
      } else if (close) c.close();
      else return new Promise(() => {});
    },
    cancel: onCancel,
  });
}
const respond = (...args: Parameters<typeof body>) => vi.fn<HintFetch>(async () => new Response(body(...args)));
const fail = (status: number, type: string, details?: object) =>
  vi.fn<HintFetch>(
    async () => new Response(JSON.stringify({ type: 'error', error: { type, message: 'Nope', details } }), { status }),
  );

function run(fetch: HintFetch, extra: { signal?: AbortSignal; apiKey?: string; onText?: (t: string) => void } = {}) {
  const deltas: string[] = [];
  const result = streamHint(req, { apiKey: 'test-key', fetch, onText: (t) => deltas.push(t), ...extra });
  return { deltas, result };
}

describe('streamHint', () => {
  it('streams text, skipping thinking, pings and unknown events', async () => {
    const { deltas, result } = run(respond(sse('brand_new_event') + happy));
    expect(await result).toEqual({ text: HINT, complete: true, usage: { inputTokens: 400, outputTokens: 15 } });
    expect(deltas).toEqual(['"comieron" is “they ate”', ': niños, ¿qué? 🍞']);
  });

  it('sends the documented request', async () => {
    const fetch = respond(happy);
    await run(fetch, { apiKey: ' test-key\n' }).result;
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      'x-api-key': 'test-key',
      'anthropic-version': '2026-10-21',
    });
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ model: 'claude-haiku-5-5', stream: true });
    expect(sent.messages).toHaveLength(1);
    expect(sent.messages[0].content).toBe(
      '<book>Cuentos, by Ana Ruiz</book>\n<previous_sentence>Era tarde.</previous_sentence>\n' +
        '<sentence>Los niños comieron pan.</sentence>\n<dictionary>to eat</dictionary>\n<tapped_word>comieron</tapped_word>',
    );
    expect(sent.system).not.toContain('comieron');
  });

  // Size 1 splits every event and every multi-byte character.
  it.each([1, 2, 3, 7, 64])('reassembles %i-byte chunks', async (size) => {
    expect((await run(respond(happy, size)).result).text).toBe(HINT);
  });

  it('accepts CRLF line endings', async () => {
    expect((await run(respond(happy.replace(/\n/g, '\r\n'), 5)).result).text).toBe(HINT);
  });

  it('returns at message_stop without waiting for the connection to close', async () => {
    expect((await run(respond(happy, Infinity, { close: false })).result).text).toBe(HINT);
  });

  it('marks a reply cut off by the token limit as incomplete', async () => {
    expect(await run(respond(start + text('Half') + stop('max_tokens'))).result).toMatchObject({ complete: false });
  });

  it.each([
    [401, 'authentication_error', 'auth'],
    [403, 'permission_error', 'auth'],
    [429, 'rate_limit_error', 'rate_limit'],
    [529, 'overloaded_error', 'overloaded'],
    [500, 'api_error', 'unknown'],
  ])('maps HTTP %i to a typed error', async (status, type, code) => {
    await expect(run(fail(status, type)).result).rejects.toMatchObject({ name: 'HintError', code, status });
  });

  it('distinguishes a spend cap and passes on the reason for a 400', async () => {
    const capped = fail(429, 'rate_limit_error', { error_code: 'enforced_spend_limit_reached' });
    await expect(run(capped).result).rejects.toMatchObject({ message: expect.stringContaining('spend limit') });
    await expect(run(fail(400, 'invalid_request_error')).result).rejects.toMatchObject({
      message: expect.stringContaining('Nope'),
    });
  });

  it('handles an error response that is not JSON', async () => {
    const fetch: HintFetch = async () => new Response('<html>', { status: 529 });
    await expect(run(fetch).result).rejects.toMatchObject({ code: 'overloaded' });
  });

  it('maps a mid-stream error event, after delivering earlier text', async () => {
    const error = sse('error', { error: { type: 'overloaded_error', message: 'Overloaded' } });
    const { deltas, result } = run(respond(start + text('Hi') + error));
    await expect(result).rejects.toMatchObject({ code: 'overloaded' });
    expect(deltas).toEqual(['Hi']);
  });

  it('rejects refusals, empty replies, dropped connections and failed fetches', async () => {
    await expect(run(respond(start + stop('refusal'))).result).rejects.toMatchObject({ code: 'unknown' });
    await expect(run(respond(start + stop('max_tokens'))).result).rejects.toMatchObject({ code: 'unknown' });
    await expect(run(respond(start + text('Hi'))).result).rejects.toMatchObject({ code: 'network' });
    const offline: HintFetch = async () => Promise.reject(new TypeError('Network request failed'));
    await expect(run(offline).result).rejects.toMatchObject({ code: 'network' });
  });

  it('needs an API key', async () => {
    const fetch = respond(happy);
    await expect(run(fetch, { apiKey: ' ' }).result).rejects.toMatchObject({ code: 'no_api_key' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('aborts mid-stream and cancels the body', async () => {
    const abort = new AbortController();
    const onCancel = vi.fn();
    const onText = vi.fn(() => abort.abort());
    const fetch = respond(start + text('one') + text('two'), Infinity, { close: false, onCancel });
    await expect(run(fetch, { signal: abort.signal, onText }).result).rejects.toMatchObject({ code: 'aborted' });
    expect(onText).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalled();
  });

  it('aborts while a read or the request itself is pending', async () => {
    const stalled = new AbortController();
    const reading = run(respond(start, Infinity, { close: false }), { signal: stalled.signal }).result;
    setTimeout(() => stalled.abort(), 10);
    await expect(reading).rejects.toMatchObject({ code: 'aborted' });

    const early = new AbortController();
    const requesting = run(() => new Promise(() => {}), { signal: early.signal }).result;
    early.abort();
    await expect(requesting).rejects.toMatchObject({ code: 'aborted' });
    await expect(run(respond(happy), { signal: early.signal }).result).rejects.toMatchObject({ code: 'aborted' });
  });
});

const sentence: SentenceRequest = {
  sentence: 'Se le cayó el pan.',
  before: 'Era tarde. El niño corría.',
  after: 'Nadie lo vio.',
  bookTitle: 'Cuentos',
  bookAuthor: 'Ana Ruiz',
  language: { code: 'es', name: 'Spanish' },
  nativeLanguage: { code: 'en', name: 'English' },
};

describe('streamTranslation', () => {
  const sent = async (request: SentenceRequest) => {
    const fetch = respond(happy);
    const result = await streamTranslation(request, { apiKey: 'test-key', fetch, onText: () => {} });
    return { result, body: JSON.parse(fetch.mock.calls[0][1].body) };
  };

  it('sends the sentence apart from its context', async () => {
    const { result, body } = await sent(sentence);
    expect(result).toMatchObject({ text: HINT, complete: true });
    expect(body).toMatchObject({ model: 'claude-haiku-5-5', stream: true });
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].content).toBe(
      '<book>Cuentos, by Ana Ruiz</book>\n<before>Era tarde. El niño corría.</before>\n' +
        '<sentence>Se le cayó el pan.</sentence>\n<after>Nadie lo vio.</after>',
    );
    expect(body.system).toContain('translation of that sentence into natural English');
    expect(body.system).not.toContain('cayó');
  });

  it('leaves out context there is none of', async () => {
    const { body } = await sent({ ...sentence, before: '', after: undefined, bookTitle: null, bookAuthor: null });
    expect(body.messages[0].content).toBe('<sentence>Se le cayó el pan.</sentence>');
  });
});

describe('sentenceCacheKey', () => {
  const key = (over: Partial<SentenceRequest> = {}, model = 'm') => sentenceCacheKey({ ...sentence, ...over }, model);

  it('ignores whitespace, unicode form and the book', () => {
    expect(key({ sentence: ' Se le  cayo\u0301 el pan.', bookTitle: 'x' })).toBe(key());
  });

  it('changes with the sentence, its context, languages and model', () => {
    const fr = { code: 'fr', name: 'French' };
    const keys = [
      key(),
      key({ sentence: 'Otra.' }),
      key({ before: undefined }),
      key({ after: undefined }),
      key({ language: fr }),
      key({ nativeLanguage: fr }),
      key({}, 'n'),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('never meets the key of a word hint', () => {
    expect(JSON.parse(key())[0]).toBe('sentence');
    expect(typeof JSON.parse(hintCacheKey(req, 'm'))[0]).toBe('number');
  });
});

describe('splitTranslation', () => {
  it('separates the translation from the explanation', () => {
    expect(splitTranslation('He dropped the bread.\n\n"Se le" makes it an accident.')).toEqual({
      translation: 'He dropped the bread.',
      note: '"Se le" makes it an accident.',
    });
  });

  it('copes with a reply still arriving, or with nothing to explain', () => {
    expect(splitTranslation('')).toEqual({ translation: '', note: '' });
    expect(splitTranslation('He dropped')).toEqual({ translation: 'He dropped', note: '' });
    expect(splitTranslation('He dropped it.\n')).toEqual({ translation: 'He dropped it.', note: '' });
  });
});

describe('hintCacheKey', () => {
  const key = (over: Partial<HintRequest> = {}, model = 'm') => hintCacheKey({ ...req, ...over }, model);

  it('ignores case, whitespace, unicode form and extra context', () => {
    expect(key({ word: ' COMIERON', sentence: 'Los nin\u0303os  comieron pan. ', previousSentence: 'x' })).toBe(key());
  });

  it('changes with the word, sentence, languages and model', () => {
    const fr = { code: 'fr', name: 'French' };
    const keys = [key(), key({ word: 'pan' }), key({ sentence: 'Otra.' }), key({ language: fr }), key({ nativeLanguage: fr }), key({}, 'n')];
    expect(new Set(keys).size).toBe(keys.length);
  });
});
