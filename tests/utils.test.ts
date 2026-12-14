import { describe, expect, it } from 'vitest';
import { domainSlugFromUrl, sanitizeFilename } from '../src/core/utils/filename';
import {
  bytesToHarBody,
  httpVer,
  parseRequestCookies,
  parseResponseCookies,
} from '../src/core/utils/http';

describe('filename utilities', () => {
  it('sanitizes Windows reserved device names and trailing dots', () => {
    expect(sanitizeFilename('con.')).toBe('_con');
    expect(sanitizeFilename('CON.har')).toBe('_CON');
    expect(sanitizeFilename('nul.txt.')).toBe('_nul.txt');
    expect(sanitizeFilename('   ')).toBe('network-log');
    expect(sanitizeFilename('a<>:"/\\|?*b.har')).toBe('a_________b');
  });

  it('truncates long filenames without leaving trailing dots', () => {
    const input = `${'a'.repeat(127)}.rest`;
    const result = sanitizeFilename(input);
    expect(result.length).toBeLessThanOrEqual(128);
    expect(result.endsWith('.')).toBe(false);
  });

  it('extracts domain slug from http/https URLs', () => {
    expect(domainSlugFromUrl('https://www.example.com:8443/path')).toBe('example_com');
    expect(domainSlugFromUrl('chrome://settings')).toBe('');
    expect(domainSlugFromUrl('not-a-url')).toBe('');
  });
});

describe('HTTP utilities', () => {
  it('parses request and response cookies', () => {
    expect(parseRequestCookies([{ name: 'Cookie', value: 'a=1;;b=2=3; flag' }])).toEqual([
      { name: 'a', value: '1' },
      { name: 'b', value: '2=3' },
      { name: 'flag', value: '' },
    ]);

    expect(
      parseResponseCookies([
        {
          name: 'Set-Cookie',
          value: 'sid=abc; Path=/; Domain=example.com; HttpOnly; Secure; SameSite=Lax',
        },
      ]),
    ).toEqual([
      {
        name: 'sid',
        value: 'abc',
        path: '/',
        domain: 'example.com',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ]);
  });

  it('decodes UTF-8 text and encodes binary as base64', () => {
    const utf8 = new TextEncoder().encode('你好 HarPocket');
    expect(bytesToHarBody(utf8, [{ name: 'Content-Type', value: 'application/json' }])).toEqual({
      text: '你好 HarPocket',
      encoded: false,
    });

    const binary = new Uint8Array([0xff, 0xfe, 0x00, 0x01]);
    const res = bytesToHarBody(binary, [{ name: 'Content-Type', value: 'application/octet-stream' }]);
    expect(res.encoded).toBe(true);
    expect(res.text).toBe('//4AAQ==');
  });

  it('normalizes HTTP protocol versions', () => {
    expect(httpVer('h3', '')).toBe('h3');
    expect(httpVer('HTTP/2.0', '')).toBe('h2');
    expect(httpVer(null, 'HTTP/1.1 200 OK')).toBe('HTTP/1.1');
  });
});
