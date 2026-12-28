export type HintErrorCode = 'no_api_key' | 'auth' | 'rate_limit' | 'overloaded' | 'network' | 'aborted' | 'unknown';

const MESSAGES: Record<HintErrorCode, string> = {
  no_api_key: 'Add your Claude API key in settings to get hints.',
  auth: 'Claude rejected the API key. Check it in settings.',
  rate_limit: 'Too many requests right now. Try again in a moment.',
  overloaded: 'Claude is busy right now. Try again in a moment.',
  network: 'Could not reach Claude. Check your connection.',
  aborted: 'Hint cancelled.',
  unknown: 'Could not get an answer from Claude.',
};

/** `message` is short and safe to show to the user. */
export class HintError extends Error {
  readonly code: HintErrorCode;
  readonly status?: number;

  constructor(code: HintErrorCode, opts: { message?: string; status?: number; cause?: unknown } = {}) {
    super(opts.message ?? MESSAGES[code]);
    this.name = 'HintError';
    this.code = code;
    this.status = opts.status;
    if (opts.cause !== undefined) this.cause = opts.cause;
  }
}

/** The `error` object shared by HTTP error bodies and mid-stream `error` events. */
export interface ApiError {
  type?: string;
  message?: string;
  details?: { error_code?: string } | null;
}

/** Mid-stream errors arrive after a 200, so they have no status and are classified by type. */
export function fromApiError(error: ApiError | undefined, status?: number): HintError {
  const type = error?.type;
  if (type === 'authentication_error' || type === 'permission_error' || status === 401 || status === 403) {
    return new HintError('auth', { status });
  }
  if (type === 'rate_limit_error' || status === 429) {
    const capped = error?.details?.error_code === 'enforced_spend_limit_reached';
    return new HintError('rate_limit', {
      status,
      message: capped ? 'Your Claude account has reached its spend limit.' : undefined,
    });
  }
  if (type === 'overloaded_error' || status === 529) return new HintError('overloaded', { status });
  if (type === 'billing_error' || status === 402) {
    return new HintError('unknown', { status, message: 'There is a billing problem with your Claude account.' });
  }
  // A 400 can be something only the user can fix (such as a spend limit they set), so pass the reason on.
  if (type === 'invalid_request_error' && error?.message) {
    return new HintError('unknown', { status, message: `Claude rejected the request: ${error.message.slice(0, 200)}` });
  }
  return new HintError('unknown', { status });
}
