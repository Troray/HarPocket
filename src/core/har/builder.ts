import type { CapturedRequest } from '../types/capture';
import type { HarEntry, HarFile, HarLog, HarPage } from '../types/har';
import {
  bytesToHarBody,
  concatChunks,
  getContentType,
  getHeaderValue,
  httpVer,
  isoString,
  parseHeaders,
  parseQueryString,
  parseRequestCookies,
  parseResponseCookies,
  statusTextFor,
} from '../utils/http';

export function finalizeRequestBody(request: CapturedRequest): void {
  if (!request.requestBodyRawChunks || request.requestPostData !== null) return;
  const bytes = concatChunks(request.requestBodyRawChunks, request.requestBodyRawTotalBytes);
  const body = bytesToHarBody(bytes, request.requestHeaders);
  request.requestPostData = body.text;
  request.requestPostDataEncoding = body.encoded ? 'base64' : null;
  request.requestBodyRawChunks = null;
}

export function buildEntry(r: CapturedRequest): HarEntry {
  finalizeRequestBody(r);

  const send = Math.max(0, r.sendTime ?? 0);
  const wait = Math.max(0, r.waitTime ?? 0);
  const receive = Math.max(0, r.receiveTime ?? 0);
  const time = send + wait + receive;

  const reqHeaders = parseHeaders(r.requestHeaders);
  const respHeaders = parseHeaders(r.responseHeaders);

  const contentSize = r.responseBodySize ?? 0;
  const wireSize = r.wireSize > 0 ? r.wireSize : contentSize;

  const entry: HarEntry = {
    startedDateTime: isoString(r.startTime),
    time,
    request: {
      method: r.method || 'GET',
      url: r.url || '',
      httpVersion: httpVer(r.protocol, r.statusLine),
      cookies: parseRequestCookies(r.requestHeaders),
      headers: reqHeaders,
      queryString: parseQueryString(r.url),
      headersSize: -1,
      bodySize: r.requestBodySize ?? 0,
      _resourceType: r.resourceType,
    },
    response: {
      status: r.status || 0,
      statusText: r.statusText || statusTextFor(r.status),
      httpVersion: httpVer(r.protocol, r.statusLine),
      cookies: parseResponseCookies(r.responseHeaders),
      headers: respHeaders,
      content: {
        size: contentSize,
        compression: contentSize > wireSize ? contentSize - wireSize : 0,
        mimeType: getContentType(r.responseHeaders),
        _decodedFrom: getHeaderValue(r.responseHeaders, 'content-encoding') || null,
        _bodySkipped: !!r.responseBodySkipped,
        _bodyTruncated: !!r.responseBodyTruncated,
        _bodyError: r.responseBodyError || null,
      },
      redirectURL: r.redirectUrl || '',
      headersSize: -1,
      bodySize: wireSize,
    },
    cache: {},
    timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send, wait, receive },
    _tabId: r.tabId ?? -1,
    _frameId: r.frameId ?? -1,
    _originUrl: r.originUrl || null,
    _documentUrl: r.documentUrl || null,
    _incognito: !!r.incognito,
    _thirdParty: !!r.thirdParty,
    _ip: r.ip || null,
    _fromCache: !!r.fromCache,
    _proxyInfo: r.proxyInfo || null,
  };

  if (r.requestPostData !== null && r.requestPostData !== undefined) {
    entry.request.postData = {
      mimeType: getContentType(r.requestHeaders),
      text: r.requestPostData,
    };
    if (r.requestPostDataEncoding) entry.request.postData.encoding = r.requestPostDataEncoding;
    if (r.requestPostDataParams) entry.request.postData.params = r.requestPostDataParams;
    if (r.requestBodyError) entry.request.postData._error = r.requestBodyError;
  } else if (r.requestBodyError) {
    entry.request.postData = {
      mimeType: getContentType(r.requestHeaders) || 'application/octet-stream',
      text: `[request body unavailable: ${r.requestBodyError}]`,
    };
  }

  if (r.responseBody !== undefined) {
    entry.response.content.text = r.responseBody;
    if (r.responseBodyEncoded) entry.response.content.encoding = 'base64';
  }

  if (r.error) entry.response._error = r.error;

  return entry;
}

export function buildHAR(
  requests: Iterable<CapturedRequest>,
  options: { creatorVersion: string; droppedEntryCount?: number },
): HarFile {
  const entries: HarEntry[] = [];
  const pageOrder: number[] = [];
  const pageInfo = new Map<number, { startTime: number; title: string | null }>();

  for (const r of requests) {
    if (!r.url) continue;
    const entry = buildEntry(r);
    entries.push(entry);

    if (typeof r.tabId === 'number' && r.tabId >= 0) {
      let info = pageInfo.get(r.tabId);
      if (!info) {
        info = { startTime: r.startTime, title: null };
        pageInfo.set(r.tabId, info);
        pageOrder.push(r.tabId);
      }
      if (r.startTime < info.startTime) info.startTime = r.startTime;
      if (r.type === 'main_frame' || r.resourceType === 'Document') info.title = r.url;
    }
  }

  pageOrder.sort((a, b) => pageInfo.get(a)!.startTime - pageInfo.get(b)!.startTime);

  const pages: HarPage[] = pageOrder.map((tabId) => {
    const info = pageInfo.get(tabId)!;
    return {
      startedDateTime: isoString(info.startTime),
      id: `page_${tabId}`,
      title: info.title || `Tab ${tabId}`,
      pageTimings: {},
    };
  });

  const idByTab = new Map(pageOrder.map((tabId, i) => [tabId, pages[i]!.id]));
  for (const entry of entries) {
    if (typeof entry._tabId === 'number' && entry._tabId >= 0) {
      const pid = idByTab.get(entry._tabId);
      if (pid) entry.pageref = pid;
    }
  }

  entries.sort((a, b) =>
    a.startedDateTime < b.startedDateTime ? -1 : a.startedDateTime > b.startedDateTime ? 1 : 0,
  );

  const log: HarLog = {
    version: '1.2',
    creator: { name: 'HarPocket', version: options.creatorVersion },
    entries,
  };

  if (pages.length) log.pages = pages;
  if (options.droppedEntryCount && options.droppedEntryCount > 0) {
    log._droppedEntries = options.droppedEntryCount;
  }

  return { log };
}

export async function serializeHarParts(har: HarFile): Promise<string[]> {
  const parts: string[] = [];
  const logMeta: Record<string, unknown> = { ...har.log };
  delete logMeta.entries;

  const logMetaJson = JSON.stringify(logMeta);
  const logOpen =
    logMetaJson === '{}' ? '{"entries":[' : `${logMetaJson.slice(0, -1)},"entries":[`;
  parts.push(`{"log":${logOpen}`);

  const entries = har.log.entries;
  let written = 0;
  const BATCH_SIZE = 500;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const chunk = JSON.stringify(entry);
    if (chunk === undefined) {
      const url = entry.request?.url || 'unknown';
      throw new Error(`Entry ${i} could not be serialized (${url})`);
    }
    parts.push(written === 0 ? '\n' : ',\n');
    parts.push(chunk);
    written++;
    if (written % BATCH_SIZE === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  if (written !== entries.length) {
    throw new Error(`HAR integrity check failed: wrote ${written} of ${entries.length} entries`);
  }

  parts.push('\n]}}');
  return parts;
}
