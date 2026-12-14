import { describe, expect, it } from 'vitest';
import {
  REDACTED,
  REDACTED_URL_VALUE,
  scrubBodyText,
  scrubEntry,
  scrubHeaders,
  scrubJwtLike,
  scrubUrl,
} from '../src/core/scrub/scrubber';
import type { HarEntry } from '../src/core/types/har';

describe('sensitive data scrubber', () => {
  it('redacts JWTs linearly without backtracking overflow on huge inputs', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    expect(scrubJwtLike(`auth=${jwt}`)).toBe(`auth=${REDACTED}`);

    const huge = `${'a'.repeat(500_000)}.${'b'.repeat(500_000)}`;
    expect(scrubJwtLike(huge)).toBe(huge);
  });

  it('redacts URL query params, userinfo, and OAuth fragments while preserving plain anchors', () => {
    expect(scrubUrl('https://user:pass@example.com/cb?token=secret&page=1')).toBe(
      `https://${REDACTED_URL_VALUE}@example.com/cb?token=${REDACTED_URL_VALUE}&page=1`,
    );

    expect(scrubUrl('https://example.com/cb#access_token=abc&redirect=https://x/?a=1')).toBe(
      `https://example.com/cb#access_token=${REDACTED_URL_VALUE}&redirect=https://x/?a=1`,
    );

    expect(scrubUrl('https://example.com/docs#section-2')).toBe('https://example.com/docs#section-2');
  });

  it('redacts sensitive headers and URL-bearing headers', () => {
    const scrubbed = scrubHeaders([
      { name: 'Authorization', value: 'Bearer abcdef==' },
      { name: 'Referer', value: 'https://example.com/?token=xyz' },
      { name: 'Accept', value: 'application/json' },
    ]);
    expect(scrubbed).toEqual([
      { name: 'Authorization', value: REDACTED },
      { name: 'Referer', value: `https://example.com/?token=${REDACTED_URL_VALUE}` },
      { name: 'Accept', value: 'application/json' },
    ]);
  });

  it('redacts Bearer tokens, JSON secrets (including escaped quotes), and form fields in body text', () => {
    const raw = '{"password":"my-\\"secret\\"","user":"alice","auth":"Bearer YWJjZGVmZw=="}';
    expect(scrubBodyText(raw)).toBe(
      `{"password": "${REDACTED}","user":"alice","auth":${REDACTED}}`,
    );
  });

  it('scrubs full HAR entry in place cleanly', () => {
    const entry: HarEntry = {
      startedDateTime: '2026-12-13T00:00:00.000Z',
      time: 10,
      request: {
        method: 'POST',
        url: 'https://example.com/login?api_key=12345',
        httpVersion: 'HTTP/1.1',
        cookies: [{ name: 'sid', value: 'secret-cookie' }],
        headers: [{ name: 'Cookie', value: 'sid=secret-cookie' }],
        queryString: [{ name: 'api_key', value: '12345' }],
        postData: {
          mimeType: 'application/x-www-form-urlencoded',
          text: 'password=12345&user=bob',
          params: [
            { name: 'password', value: '12345' },
            { name: 'user', value: 'bob' },
          ],
        },
        headersSize: -1,
        bodySize: 23,
      },
      response: {
        status: 200,
        statusText: 'OK',
        httpVersion: 'HTTP/1.1',
        cookies: [{ name: 'refresh', value: 'r-token' }],
        headers: [{ name: 'Set-Cookie', value: 'refresh=r-token' }],
        content: {
          size: 20,
          mimeType: 'application/json',
          text: '{"token":"abc"}',
        },
        redirectURL: '',
        headersSize: -1,
        bodySize: 20,
      },
      cache: {},
      timings: { send: 1, wait: 8, receive: 1 },
      _originUrl: 'https://example.com/?token=origin-secret',
    };

    const result = scrubEntry(entry);
    expect(result.request.url).toBe(`https://example.com/login?api_key=${REDACTED_URL_VALUE}`);
    expect(result._originUrl).toBe(`https://example.com/?token=${REDACTED_URL_VALUE}`);
    expect(result.request.cookies[0]?.value).toBe(REDACTED);
    expect(result.response.cookies[0]?.value).toBe(REDACTED);
    expect(result.request.postData?.params?.[0]?.value).toBe(REDACTED);
    expect(result.response.content.text).toBe(`{"token": "${REDACTED}"}`);
  });
});
