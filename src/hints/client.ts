import { type ApiError, fromApiError, HintError } from './errors';
import { type HintRequest, systemPrompt, userPrompt } from './prompt';
import { type SentenceRequest, sentenceSystemPrompt, sentenceUserPrompt } from './sentence';
import { SseParser } from './sse';

export const DEFAULT_HINT_MODEL = 'claude-haiku-5-5';

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';
// Thinking tokens count towards this too; the prompt is what keeps the hint short.
const MAX_TOKENS = 1024;
// A translation is as long as its sentence, and some run to most of a page.
const MAX_TRANSLATION_TOKENS = 4096;

/** The part of `fetch` used here. Both `expo/fetch` and the standard `fetch` satisfy it. */
export type HintFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    credentials: 'omit';
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  body: ReadableStream<Uint8Array<ArrayBuffer>> | null;
  text(): Promise<string>;
}>;

export interface HintOptions {
  apiKey: string;
  /** Must support streaming response bodies: pass the one from `expo/fetch`. */
  fetch: HintFetch;
  model?: string;
  signal?: AbortSignal;
  onText: (delta: string) => void;
}

export interface HintResult {
  text: string;
  /** False when the reply hit the token limit: show it, but do not store it. */
  complete: boolean;
  usage?: { inputTokens: number; outputTokens: number };
}

interface ApiUsage {
  input_tokens?: number;
  output_tokens?: number;
}

/** The fields read from the stream; other event types are ignored. */
interface StreamEvent {
  type: string;
  message?: { usage?: ApiUsage };
  delta?: { type?: string; text?: string; stop_reason?: string | null };
  usage?: ApiUsage;
  error?: ApiError;
}

function parseJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/** Streams a hint, calling `onText` for each piece. Every failure rejects with a `HintError`. */
export function streamHint(req: HintRequest, opts: HintOptions): Promise<HintResult> {
  return streamReply({ system: systemPrompt(req), user: userPrompt(req), maxTokens: MAX_TOKENS }, opts);
}

/** Streams a sentence's translation, in the same way. */
export function streamTranslation(req: SentenceRequest, opts: HintOptions): Promise<HintResult> {
  return streamReply({ system: sentenceSystemPrompt(req), user: sentenceUserPrompt(req), maxTokens: MAX_TRANSLATION_TOKENS }, opts);
}

async function streamReply(prompt: { system: string; user: string; maxTokens: number }, opts: HintOptions): Promise<HintResult> {
  const { signal, onText, model = DEFAULT_HINT_MODEL } = opts;
  const apiKey = opts.apiKey.trim();
  if (!apiKey) throw new HintError('no_api_key');
  if (signal?.aborted) throw new HintError('aborted');

  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new HintError('aborted'));
  });
  aborted.catch(() => {});
  signal?.addEventListener('abort', onAbort);

  // Racing the abort means a swipe takes effect at once, however fetch reports cancellation.
  const io = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await Promise.race([work, aborted]);
    } catch (cause) {
      throw signal?.aborted ? new HintError('aborted') : new HintError('network', { cause });
    }
  };

  let reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | undefined;
  try {
    const res = await io(
      opts.fetch(API_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': API_VERSION },
        body: JSON.stringify({
          model,
          max_tokens: prompt.maxTokens,
          stream: true,
          output_config: { effort: 'low' },
          system: prompt.system,
          messages: [{ role: 'user', content: prompt.user }],
        }),
        credentials: 'omit',
        signal,
      }),
    );
    if (!res.ok) {
      const body = await io(res.text().catch(() => ''));
      throw fromApiError(parseJson<{ error?: ApiError }>(body)?.error, res.status);
    }
    if (!res.body) throw new HintError('unknown');

    reader = res.body.getReader();
    const parser = new SseParser();
    const usage = { inputTokens: 0, outputTokens: 0 };
    let text = '';
    let stopReason: string | null | undefined;

    // Counts in message_delta are cumulative, so later values replace earlier ones.
    const addUsage = (u?: ApiUsage) => {
      usage.inputTokens = u?.input_tokens ?? usage.inputTokens;
      usage.outputTokens = u?.output_tokens ?? usage.outputTokens;
    };

    while (true) {
      const { done, value } = await io(reader.read());
      // The API always finishes with message_stop, so ending without one is a dropped connection.
      if (done) throw new HintError('network');

      for (const data of parser.push(value)) {
        if (signal?.aborted) throw new HintError('aborted');
        const event = parseJson<StreamEvent>(data);
        switch (event?.type) {
          case 'message_start':
            addUsage(event.message?.usage);
            break;
          case 'content_block_delta':
            if (event.delta?.type === 'text_delta' && event.delta.text) {
              text += event.delta.text;
              onText(event.delta.text);
            }
            break;
          case 'message_delta':
            stopReason = event.delta?.stop_reason ?? stopReason;
            addUsage(event.usage);
            break;
          case 'error':
            throw fromApiError(event.error);
          case 'message_stop':
            if (stopReason === 'refusal') {
              throw new HintError('unknown', { message: 'Claude declined to explain this one.' });
            }
            if (!text.trim()) throw new HintError('unknown');
            return { text, complete: stopReason === 'end_turn', usage };
        }
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader?.cancel().catch(() => {});
  }
}
