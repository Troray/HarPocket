import type { HarCookie, HarNameValue } from '../types/har';

export const MAX_DECODE_TEXT_BYTES = 16 * 1024 * 1024;
export const MAX_DECODE_OTHER_BYTES = 1024 * 1024;

export function isoString(ts: number): string {
  return new Date(ts).toISOString();
}

export function parseHeaders(
  headers: HarNameValue[] | Record<string, unknown> | undefined | null,
): HarNameValue[] {
  if (!headers) return [];
  if (Array.isArray(headers)) {
    return headers.map((h) => ({
      name: String(h.name || ''),
      value: String(h.value ?? ''),
    }));
  }
  if (typeof headers === 'object') {
    return Object.entries(headers).map(([name, value]) => ({
      name,
      value: String(value ?? ''),
    }));
  }
  return [];
}

export function getHeaderValue(
  headers: HarNameValue[] | Record<string, unknown> | undefined | null,
  headerName: string,
): string {
  if (!headers) return '';
  const wanted = headerName.toLowerCase();
  if (Array.isArray(headers)) {
    const found = headers.find((h) => String(h.name || '').toLowerCase() === wanted);
    return found ? String(found.value ?? '') : '';
  }
  const key = Object.keys(headers).find((k) => k.toLowerCase() === wanted);
  return key ? String(headers[key] ?? '') : '';
}

export function parseRequestCookies(headers: HarNameValue[] | Record<string, unknown>): HarCookie[] {
  const value = getHeaderValue(headers, 'cookie');
  if (!value) return [];
  const cookies: HarCookie[] = [];
  for (const pair of value.split(';')) {
    const trimmed = pair.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf('=');
    if (idx <= -1) {
      cookies.push({ name: trimmed, value: '' });
    } else {
      cookies.push({
        name: trimmed.slice(0, idx).trim(),
        value: trimmed.slice(idx + 1).trim(),
      });
    }
  }
  return cookies;
}

export function parseResponseCookies(
  headers: HarNameValue[] | Record<string, unknown> | undefined | null,
): HarCookie[] {
  if (!headers) return [];
  const list = Array.isArray(headers)
    ? headers
    : Object.entries(headers).map(([name, value]) => ({ name, value }));

  const out: HarCookie[] = [];
  for (const h of list) {
    if (String(h.name || '').toLowerCase() !== 'set-cookie') continue;
    const parts = String(h.value ?? '').split(';');
    const first = parts.shift() || '';
    const idx = first.indexOf('=');
    if (idx <= -1) continue;

    const cookie: HarCookie & { maxAge?: number } = {
      name: first.slice(0, idx).trim(),
      value: first.slice(idx + 1).trim(),
    };

    for (const part of parts) {
      const p = part.trim();
      if (!p) continue;
      const eq = p.indexOf('=');
      const key = (eq > -1 ? p.slice(0, eq) : p).toLowerCase();
      const val = eq > -1 ? p.slice(eq + 1).trim() : '';
      if (key === 'path') cookie.path = val;
      else if (key === 'domain') cookie.domain = val;
      else if (key === 'expires') cookie.expires = val;
      else if (key === 'max-age') cookie.maxAge = parseInt(val, 10) || 0;
      else if (key === 'httponly') cookie.httpOnly = true;
      else if (key === 'secure') cookie.secure = true;
      else if (key === 'samesite') cookie.sameSite = val;
    }
    out.push(cookie);
  }
  return out;
}

export function parseQueryString(url: string): HarNameValue[] {
  try {
    const params: HarNameValue[] = [];
    new URL(url).searchParams.forEach((value, name) => params.push({ name, value }));
    return params;
  } catch {
    return [];
  }
}

export function getContentType(headers: HarNameValue[] | Record<string, unknown>): string {
  const value = getHeaderValue(headers, 'content-type');
  const first = value.split(';')[0];
  return first ? first.trim().toLowerCase() : 'application/octet-stream';
}

export function getCharset(headers: HarNameValue[] | Record<string, unknown>): string {
  const value = getHeaderValue(headers, 'content-type');
  const match = /;\s*charset=([^;]+)/i.exec(value);
  return match?.[1] ? match[1].trim().replace(/^"|"$/g, '') : 'utf-8';
}

export function isTextContentType(mimeType: string): boolean {
  if (!mimeType) return false;
  return (
    mimeType.startsWith('text/') ||
    /(?:json|xml|javascript|ecmascript|x-www-form-urlencoded|graphql|csv|svg)/i.test(mimeType)
  );
}

export function httpVer(protocol?: string | null, statusLine?: string | null): string {
  const source = (protocol || statusLine || '').toLowerCase();
  if (source.includes('http/3') || source.includes('h3')) return 'h3';
  if (source.includes('http/2') || source.includes('h2')) return 'h2';
  return 'HTTP/1.1';
}

const STATUS_TEXT_MAP: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  204: 'No Content',
  206: 'Partial Content',
  301: 'Moved Permanently',
  302: 'Found',
  304: 'Not Modified',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
};

export function statusTextFor(code: number): string {
  return STATUS_TEXT_MAP[code] || '';
}

export function statusTextFromLine(statusLine: string | undefined, statusCode: number): string {
  if (!statusLine) return statusTextFor(statusCode);
  const match = /^HTTP\/\S+\s+\d+\s*(.*)$/i.exec(statusLine);
  return match && match[1] ? match[1] : statusTextFor(statusCode);
}

const encoder = new TextEncoder();

export function byteLength(text: string): number {
  return encoder.encode(text).length;
}

export function concatChunks(chunks: Uint8Array[], totalBytes: number): Uint8Array {
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x4000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export function tryDecodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function bytesToHarBody(
  bytes: Uint8Array,
  headers: HarNameValue[],
): { text: string; encoded: boolean } {
  const mimeType = getContentType(headers);
  const isText = isTextContentType(mimeType);
  if (bytes.byteLength > (isText ? MAX_DECODE_TEXT_BYTES : MAX_DECODE_OTHER_BYTES)) {
    return { text: bytesToBase64(bytes), encoded: true };
  }

  const utf8Text = tryDecodeUtf8(bytes);
  if (utf8Text !== null) return { text: utf8Text, encoded: false };
  if (!isText) return { text: bytesToBase64(bytes), encoded: true };

  try {
    return {
      text: new TextDecoder(getCharset(headers), { fatal: false }).decode(bytes),
      encoded: false,
    };
  } catch {
    return {
      text: new TextDecoder('utf-8', { fatal: false }).decode(bytes),
      encoded: false,
    };
  }
}
