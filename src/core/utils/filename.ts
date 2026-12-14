import type { CapturedRequest } from '../types/capture';

export function sanitizeFilename(name: string): string {
  let cleaned = name
    .replace(/\.har$/i, '')
    .replace(/[\x00-\x1f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .trim();

  cleaned = cleaned.replace(/[. ]+$/, '');
  if (!cleaned) cleaned = 'network-log';

  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.[^.]+)?$/i.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }

  cleaned = cleaned.slice(0, 128).replace(/[. ]+$/, '');
  if (!cleaned) cleaned = 'network-log';
  return cleaned;
}

export function domainSlugFromUrl(urlStr: string): string {
  if (!urlStr) return '';
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    const host = u.hostname.replace(/^www\./i, '');
    if (!host) return '';
    return sanitizeFilename(host.replace(/[.:]/g, '_'));
  } catch {
    return '';
  }
}

export function inferCapturedDomainFromRequests(
  requests: Iterable<CapturedRequest>,
  targetTabId: number | null,
): string {
  let fallbackUrl = '';
  for (const r of requests) {
    if (!r.url) continue;
    if (targetTabId !== null && r.tabId !== targetTabId) continue;
    if (r.type === 'main_frame' || r.resourceType === 'Document') {
      const slug = domainSlugFromUrl(r.url);
      if (slug) return slug;
    }
    if (!fallbackUrl) fallbackUrl = r.url;
  }
  return domainSlugFromUrl(fallbackUrl);
}
