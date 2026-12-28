// AWS Signature Version 4 for S3, by hand because Hermes has no WebCrypto.
// https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

const ALGORITHM = 'AWS4-HMAC-SHA256';
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export interface Signer {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  now: Date;
}

export interface SignableRequest {
  method: string;
  /** Exactly as sent in the Host header, so including any non-default port. */
  host: string;
  /** Unencoded absolute path. */
  path: string;
  /** Unencoded parameters. */
  query?: Record<string, string>;
  headers?: Record<string, string>;
}

/** Percent-encodes everything outside RFC 3986's unreserved set; encodeURIComponent leaves `!'()*`. */
export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function encodePath(path: string): string {
  return path.split('/').map(uriEncode).join('/');
}

/** The URL must carry this exact string, as it is also what gets signed. */
export function encodeQuery(query: Record<string, string>): string {
  return Object.entries(query)
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

/**
 * Signs a request; returns the headers to send (`host` is left to the HTTP client). One with
 * a body has to be given its hash as the `x-amz-content-sha256` header.
 */
export function signHeaders(request: SignableRequest, signer: Signer): Record<string, string> {
  const headers: Record<string, string> = {
    'x-amz-content-sha256': EMPTY_SHA256,
    ...request.headers,
    'x-amz-date': amzDate(signer.now),
  };
  const { signature, signedHeaders } = sign(
    request,
    { ...headers, host: request.host },
    headers['x-amz-content-sha256'],
    signer,
  );
  const credential = `${signer.accessKeyId}/${scope(signer)}`;
  return {
    ...headers,
    authorization: `${ALGORITHM} Credential=${credential}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/** Returns the full encoded query string that authorises the request without any headers. */
export function presignQuery(
  request: Omit<SignableRequest, 'headers'>,
  signer: Signer,
  expiresSeconds: number,
): string {
  const query = {
    ...request.query,
    'X-Amz-Algorithm': ALGORITHM,
    'X-Amz-Credential': `${signer.accessKeyId}/${scope(signer)}`,
    'X-Amz-Date': amzDate(signer.now),
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
  };
  const { signature } = sign(
    { ...request, query },
    { host: request.host },
    'UNSIGNED-PAYLOAD',
    signer,
  );
  return `${encodeQuery(query)}&X-Amz-Signature=${signature}`;
}

export const sha256Hex = (body: Uint8Array): string => bytesToHex(sha256(body));

function sign(
  { method, path, query = {} }: SignableRequest,
  headers: Record<string, string>,
  payloadHash: string,
  signer: Signer,
): { signature: string; signedHeaders: string } {
  const entries = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase(), v.trim().replace(/ +/g, ' ')] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const signedHeaders = entries.map(([k]) => k).join(';');
  const canonicalRequest = [
    method,
    encodePath(path),
    encodeQuery(query),
    ...entries.map(([k, v]) => `${k}:${v}`),
    '',
    signedHeaders,
    payloadHash,
  ].join('\n');
  const stringToSign = [
    ALGORITHM,
    amzDate(signer.now),
    scope(signer),
    bytesToHex(sha256(utf8ToBytes(canonicalRequest))),
  ].join('\n');

  let key = utf8ToBytes(`AWS4${signer.secretAccessKey}`);
  for (const part of scope(signer).split('/')) key = hmacSha256(key, part);
  return { signature: bytesToHex(hmacSha256(key, stringToSign)), signedHeaders };
}

const hmacSha256 = (key: Uint8Array, message: string) => hmac(sha256, key, utf8ToBytes(message));

/** 20130524T000000Z */
const amzDate = (date: Date) => date.toISOString().replace(/[-:]|\.\d+/g, '');

const scope = ({ now, region }: Signer) => `${amzDate(now).slice(0, 8)}/${region}/s3/aws4_request`;
