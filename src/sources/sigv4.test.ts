import { describe, expect, it } from 'vitest';

import { encodePath, encodeQuery, presignQuery, signHeaders, type Signer } from './sigv4';

// Published examples:
// https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html
// https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-query-string-auth.html
const signer: Signer = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
  now: new Date('2013-05-24T00:00:00Z'),
};
const host = 'examplebucket.s3.amazonaws.com';

describe('signHeaders (AWS documentation examples)', () => {
  it('GET object', () => {
    const headers = signHeaders(
      { method: 'GET', host, path: '/test.txt', headers: { Range: 'bytes=0-9' } },
      signer,
    );
    expect(headers['x-amz-date']).toBe('20130524T000000Z');
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('PUT object, with a key that needs encoding', () => {
    const headers = signHeaders(
      {
        method: 'PUT',
        host,
        path: '/test$file.text',
        headers: {
          Date: 'Fri, 24 May 2013 00:00:00 GMT',
          'x-amz-storage-class': 'REDUCED_REDUNDANCY',
          'x-amz-content-sha256':
            '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
        },
      },
      signer,
    );
    expect(headers.authorization).toContain(
      'Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd',
    );
  });

  it.each([
    ['GET bucket lifecycle', { lifecycle: '' }, 'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543'],
    ['list objects', { prefix: 'J', 'max-keys': '2' }, '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7'],
  ])('%s', (_, query, signature) => {
    const headers = signHeaders({ method: 'GET', host, path: '/', query }, signer);
    expect(headers.authorization).toContain(`Signature=${signature}`);
  });
});

it('presignQuery matches the AWS documentation example', () => {
  expect(presignQuery({ method: 'GET', host, path: '/test.txt' }, signer, 86400)).toBe(
    'X-Amz-Algorithm=AWS4-HMAC-SHA256' +
      '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
      '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host' +
      '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
  );
});

describe('encoding', () => {
  it('encodes path segments but not their separators', () => {
    expect(encodePath("/Gabriel García Márquez/C++ (1ª ed.)/a'b*!~_-.epub")).toBe(
      '/Gabriel%20Garc%C3%ADa%20M%C3%A1rquez/C%2B%2B%20%281%C2%AA%20ed.%29/a%27b%2A%21~_-.epub',
    );
  });

  it('sorts query parameters by code point and encodes slashes', () => {
    expect(encodeQuery({ b: '1/2', a: '', B: 'x y' })).toBe('B=x%20y&a=&b=1%2F2');
  });
});
