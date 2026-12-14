import { describe, expect, it } from 'vitest';
import { buildHAR, serializeHarParts } from '../src/core/har/builder';
import type { CapturedRequest } from '../src/core/types/capture';

function makeRequest(overrides: Partial<CapturedRequest> = {}): CapturedRequest {
  return {
    requestId: 'req-1',
    tabId: 1,
    frameId: 0,
    url: 'https://example.com/api/data?a=1',
    method: 'GET',
    type: 'xmlhttprequest',
    resourceType: 'XHR',
    startTime: 1700000000000,
    requestHeaders: [{ name: 'Accept', value: 'application/json' }],
    requestPostData: null,
    requestPostDataEncoding: null,
    requestPostDataParams: null,
    requestBodySize: 0,
    requestBodyError: null,
    requestBodyRawChunks: null,
    requestBodyRawTotalBytes: 0,
    status: 200,
    statusText: 'OK',
    statusLine: 'HTTP/1.1 200 OK',
    protocol: 'HTTP/1.1',
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
    responseBodySize: 15,
    responseBody: '{"hello":"ok"}',
    responseBodyEncoded: false,
    responseBodyError: null,
    responseBodySkipped: false,
    responseBodyTruncated: false,
    wireSize: 15,
    redirectUrl: '',
    sendTime: 2,
    waitTime: 10,
    receiveTime: 3,
    originUrl: null,
    documentUrl: null,
    incognito: false,
    thirdParty: false,
    proxyInfo: null,
    fromCache: false,
    ip: '127.0.0.1',
    error: null,
    ...overrides,
  };
}

describe('HAR 1.2 builder & serializer', () => {
  it('builds valid HAR 1.2 with pages, pageref, and _droppedEntries', async () => {
    const req1 = makeRequest({
      requestId: '1',
      type: 'main_frame',
      url: 'https://example.com/',
      startTime: 1700000000100,
    });
    const req2 = makeRequest({
      requestId: '2',
      startTime: 1700000000200,
    });

    const har = buildHAR([req2, req1], { creatorVersion: '2.0.0', droppedEntryCount: 3 });
    expect(har.log.version).toBe('1.2');
    expect(har.log.creator).toEqual({ name: 'HarPocket', version: '2.0.0' });
    expect(har.log._droppedEntries).toBe(3);
    expect(har.log.pages).toHaveLength(1);
    expect(har.log.pages?.[0]?.title).toBe('https://example.com/');
    expect(har.log.entries[0]?.request.url).toBe('https://example.com/');
    expect(har.log.entries[0]?.pageref).toBe('page_1');

    const parts = await serializeHarParts(har);
    const parsed = JSON.parse(parts.join(''));
    expect(parsed.log.entries).toHaveLength(2);
    expect(parsed.log._droppedEntries).toBe(3);
  });
});
