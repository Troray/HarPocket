import type { HarCookie, HarEntry, HarNameValue } from '../types/har';

export const REDACTED = '[REDACTED]';
export const REDACTED_URL_VALUE = 'REDACTED';

const SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-access-token',
  'x-session-id',
  'www-authenticate',
  'proxy-authenticate',
]);

const URL_BEARING_HEADERS = new Set([
  'referer',
  'referrer',
  'location',
  'content-location',
  'origin',
]);

const SENSITIVE_QUERY_PARAMS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'password',
  'passwd',
  'session_id',
  'csrf_token',
  'auth',
]);

const SENSITIVE_BODY_RULES: Array<{ pattern: RegExp; replace: (match: string) => string }> = [
  {
    pattern: /["']?[Bb]earer\s+[A-Za-z0-9_\-.~+/]+=*["']?/g,
    replace: () => REDACTED,
  },
  {
    pattern:
      /("(?:password|passwd|secret|token|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|auth[_-]?token|session[_-]?id|csrf[_-]?token|xsrf[_-]?token)")\s*:\s*"(?:[^"\\]|\\.)*"/gi,
    replace: (match) => `${match.substring(0, match.indexOf(':') + 1)} "${REDACTED}"`,
  },
  {
    pattern:
      /(?:password|passwd|secret|token|api_key|access_token|refresh_token|client_secret)=[^&\s]*/gi,
    replace: (match) => `${match.substring(0, match.indexOf('=') + 1)}${REDACTED}`,
  },
];

const MIN_JWT_SEGMENT = 10;
const CHAR_DOT = 46;

function isTokenChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 ||
    code === 45 // _ -
  );
}

export function scrubJwtLike(text: string): string {
  if (!text || text.indexOf('.') < 0) return text;

  const pieces: string[] = [];
  let cursor = 0;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const seg1Start = i;
    while (i < len && isTokenChar(text.charCodeAt(i))) i++;
    if (i === seg1Start) {
      i++;
      continue;
    }
    if (text.charCodeAt(i) !== CHAR_DOT || i - seg1Start < MIN_JWT_SEGMENT) continue;

    const seg2Start = i + 1;
    let seg2End = seg2Start;
    while (seg2End < len && isTokenChar(text.charCodeAt(seg2End))) seg2End++;
    if (text.charCodeAt(seg2End) !== CHAR_DOT || seg2End - seg2Start < MIN_JWT_SEGMENT) {
      i = seg2End;
      continue;
    }

    const seg3Start = seg2End + 1;
    let seg3End = seg3Start;
    while (seg3End < len && isTokenChar(text.charCodeAt(seg3End))) seg3End++;
    if (seg3End - seg3Start < MIN_JWT_SEGMENT) {
      i = seg3End;
      continue;
    }

    pieces.push(text.slice(cursor, seg1Start), REDACTED);
    cursor = seg3End;
    i = seg3End;
  }

  if (!pieces.length) return text;
  pieces.push(text.slice(cursor));
  return pieces.join('');
}

export function scrubBodyText(text: string): string {
  if (!text || typeof text !== 'string') return text;
  let scrubbed = scrubJwtLike(text);
  for (const rule of SENSITIVE_BODY_RULES) {
    rule.pattern.lastIndex = 0;
    scrubbed = scrubbed.replace(rule.pattern, rule.replace);
  }
  return scrubbed;
}

export function scrubQueryLike(raw: string): string | null {
  if (!raw) return null;
  let changed = false;
  const out = raw
    .split(/([&?])/)
    .map((seg) => {
      if (!seg || seg === '&' || seg === '?') return seg;
      const eq = seg.indexOf('=');
      const rawName = eq > -1 ? seg.slice(0, eq) : seg;
      let name = rawName;
      try {
        name = decodeURIComponent(rawName);
      } catch {
        // Keep rawName if malformed percent-encoding
      }
      if (SENSITIVE_QUERY_PARAMS.has(name.toLowerCase())) {
        changed = true;
        return `${rawName}=${REDACTED_URL_VALUE}`;
      }
      return seg;
    })
    .join('');
  return changed ? out : null;
}

export function scrubUrl(url: string): string {
  if (!url) return url;
  try {
    const qIdx = url.search(/[?#]/);
    const prefix = qIdx === -1 ? url : url.slice(0, qIdx);
    const rest = qIdx === -1 ? '' : url.slice(qIdx);
    const fragIdx = rest.indexOf('#');
    const queryStr = fragIdx > -1 ? rest.slice(0, fragIdx) : rest;
    const fragment = fragIdx > -1 ? rest.slice(fragIdx) : '';
    let changed = false;

    let scrubbedQuery = queryStr.slice(1);
    const scrubbedParams = scrubQueryLike(scrubbedQuery);
    if (scrubbedParams !== null) {
      scrubbedQuery = scrubbedParams;
      changed = true;
    }

    let scrubbedPrefix = prefix;
    const schemeEnd = prefix.indexOf('://');
    if (schemeEnd > -1) {
      const hostStart = schemeEnd + 3;
      const slash = prefix.indexOf('/', hostStart);
      const authorityEnd = slash === -1 ? prefix.length : slash;
      const at = prefix.indexOf('@', hostStart);
      if (at > -1 && at < authorityEnd) {
        scrubbedPrefix = prefix.slice(0, hostStart) + REDACTED_URL_VALUE + prefix.slice(at);
        changed = true;
      }
    }

    let scrubbedFragment = fragment;
    if (fragment.length > 1 && /[=&?]/.test(fragment)) {
      const scrubbedHash = scrubQueryLike(fragment.slice(1));
      if (scrubbedHash !== null) {
        scrubbedFragment = `#${scrubbedHash}`;
        changed = true;
      }
    }

    if (!changed) return url;
    return `${scrubbedPrefix}${queryStr ? `?${scrubbedQuery}` : ''}${scrubbedFragment}`;
  } catch {
    return url;
  }
}

export function scrubHeaders(headers: HarNameValue[]): HarNameValue[] {
  if (!Array.isArray(headers)) return headers;
  return headers.map((h) => {
    const name = String(h.name || '').toLowerCase();
    if (SENSITIVE_HEADERS.has(name)) return { name: h.name, value: REDACTED };
    if (URL_BEARING_HEADERS.has(name)) {
      return { name: h.name, value: scrubUrl(String(h.value ?? '')) };
    }
    return h;
  });
}

export function scrubCookies(cookies: HarCookie[]): HarCookie[] {
  if (!Array.isArray(cookies)) return cookies;
  return cookies.map((c) => ({ ...c, value: REDACTED }));
}

export function scrubEntry(entry: HarEntry): HarEntry {
  entry.request.url = scrubUrl(entry.request.url);
  if (entry._originUrl) entry._originUrl = scrubUrl(entry._originUrl);
  if (entry._documentUrl) entry._documentUrl = scrubUrl(entry._documentUrl);
  if (entry._proxyInfo && entry._proxyInfo.username) {
    entry._proxyInfo = { ...entry._proxyInfo, username: REDACTED };
  }

  entry.request.headers = scrubHeaders(entry.request.headers);
  entry.request.cookies = scrubCookies(entry.request.cookies);

  if (entry.request.queryString) {
    entry.request.queryString = entry.request.queryString.map((q) =>
      SENSITIVE_QUERY_PARAMS.has(q.name.toLowerCase())
        ? { name: q.name, value: REDACTED_URL_VALUE }
        : q,
    );
  }

  if (entry.request.postData) {
    if (entry.request.postData.text && !entry.request.postData.encoding) {
      entry.request.postData.text = scrubBodyText(entry.request.postData.text);
    }
    if (Array.isArray(entry.request.postData.params)) {
      entry.request.postData.params = entry.request.postData.params.map((p) =>
        SENSITIVE_QUERY_PARAMS.has(String(p.name || '').toLowerCase())
          ? { name: p.name, value: REDACTED }
          : p,
      );
    }
  }

  entry.response.headers = scrubHeaders(entry.response.headers);
  entry.response.cookies = scrubCookies(entry.response.cookies);

  if (entry.response.content?.text && !entry.response.content.encoding) {
    entry.response.content.text = scrubBodyText(entry.response.content.text);
  }

  return entry;
}
