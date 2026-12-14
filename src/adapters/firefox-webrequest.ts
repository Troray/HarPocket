import { browser } from 'wxt/browser';
import type { CaptureAdapter, CapturedRequest, StartCaptureOptions } from '../core/types/capture';
import type { HarNameValue, HarPostDataParam } from '../core/types/har';
import { inferCapturedDomainFromRequests } from '../core/utils/filename';
import {
  byteLength,
  bytesToHarBody,
  concatChunks,
  getHeaderValue,
  statusTextFromLine,
} from '../core/utils/http';

const MAX_TRACKED_REQUESTS = 50_000;
const MAX_RESPONSE_BODY_BYTES = 50 * 1024 * 1024;
const MAX_REQUEST_BODY_BYTES = 8 * 1024 * 1024;
const NON_BODY_TYPES = new Set(['image', 'media']);

interface FirefoxWebRequestDetails {
  requestId: string;
  url: string;
  method: string;
  type: string;
  tabId: number;
  frameId: number;
  timeStamp: number;
  originUrl?: string;
  documentUrl?: string;
  incognito?: boolean;
  thirdParty?: boolean;
  proxyInfo?: Record<string, unknown>;
  requestBody?: {
    error?: string;
    raw?: Array<{ bytes?: ArrayBuffer; file?: string }>;
    formData?: Record<string, unknown>;
  };
  requestHeaders?: Array<{ name: string; value?: string }>;
  responseHeaders?: Array<{ name: string; value?: string }>;
  statusCode?: number;
  statusLine?: string;
  protocol?: string;
  redirectUrl?: string;
  ip?: string;
  fromCache?: boolean;
  error?: string;
}

interface FirefoxWebRequestApi {
  onBeforeRequest: {
    addListener(
      cb: (details: FirefoxWebRequestDetails) => Record<string, unknown>,
      filter: { urls: string[] },
      extraInfoSpec?: string[],
    ): void;
  };
  onBeforeSendHeaders: {
    addListener(
      cb: (details: FirefoxWebRequestDetails) => void,
      filter: { urls: string[] },
      extraInfoSpec?: string[],
    ): void;
  };
  onHeadersReceived: {
    addListener(
      cb: (details: FirefoxWebRequestDetails) => void,
      filter: { urls: string[] },
      extraInfoSpec?: string[],
    ): void;
  };
  onBeforeRedirect: {
    addListener(
      cb: (details: FirefoxWebRequestDetails) => void,
      filter: { urls: string[] },
      extraInfoSpec?: string[],
    ): void;
  };
  onCompleted: {
    addListener(cb: (details: FirefoxWebRequestDetails) => void, filter: { urls: string[] }): void;
  };
  onErrorOccurred: {
    addListener(cb: (details: FirefoxWebRequestDetails) => void, filter: { urls: string[] }): void;
  };
  filterResponseData?: (requestId: string) => {
    ondata: ((event: { data: ArrayBuffer }) => void) | null;
    onstop: (() => void) | null;
    onerror: (() => void) | null;
    error?: string;
    write(data: ArrayBuffer): void;
    close(): void;
  };
}

function extractRequestBody(requestBody: FirefoxWebRequestDetails['requestBody']) {
  const result: {
    text: string | null;
    encoding: string | null;
    size: number;
    params: HarPostDataParam[] | null;
    rawChunks: Uint8Array[] | null;
    rawTotalBytes: number;
    error: string | null;
  } = {
    text: null,
    encoding: null,
    size: 0,
    params: null,
    rawChunks: null,
    rawTotalBytes: 0,
    error: null,
  };

  if (!requestBody) return result;
  if (requestBody.error) {
    result.error = requestBody.error;
    return result;
  }

  if (requestBody.raw && requestBody.raw.length) {
    const chunks: Uint8Array[] = [];
    const fileParts: string[] = [];
    let totalBytes = 0;

    for (const part of requestBody.raw) {
      if (part.bytes) {
        const view = new Uint8Array(part.bytes);
        const copy = new Uint8Array(view.byteLength);
        copy.set(view);
        if (totalBytes + copy.byteLength > MAX_REQUEST_BODY_BYTES) {
          result.error = `Request body truncated (exceeds ${MAX_REQUEST_BODY_BYTES} bytes)`;
          break;
        }
        chunks.push(copy);
        totalBytes += copy.byteLength;
      } else if (part.file) {
        fileParts.push(`[file:${part.file}]`);
      }
    }

    if (fileParts.length) {
      const note = `File part content not captured: ${fileParts.join(', ')}`;
      result.error = result.error ? `${result.error}; ${note}` : note;
    }

    if (chunks.length) {
      result.rawChunks = chunks;
      result.rawTotalBytes = totalBytes;
      result.size = totalBytes;
    } else if (fileParts.length) {
      result.text = fileParts.join('\n');
      result.size = byteLength(result.text);
    }

    return result;
  }

  if (requestBody.formData) {
    const params: HarPostDataParam[] = [];
    const searchParams = new URLSearchParams();
    for (const [name, values] of Object.entries(requestBody.formData)) {
      const list = Array.isArray(values) ? values : [values];
      for (const value of list) {
        const textValue = String(value);
        params.push({ name, value: textValue });
        searchParams.append(name, textValue);
      }
    }
    result.params = params;
    result.text = searchParams.toString();
    result.size = byteLength(result.text);
  }

  return result;
}

export class FirefoxWebRequestAdapter implements CaptureAdapter {
  readonly name = 'firefox-webrequest' as const;
  readonly supportsBodyCapture: boolean;

  private readonly requests = new Map<string, CapturedRequest>();
  private readonly pendingBodyCaptures = new Set<Promise<void>>();
  private isRecording = false;
  private targetTabId: number | null = null;
  private includeMedia = false;
  private droppedEntryCount = 0;
  private listenersAttached = false;
  private updateListeners = new Set<() => void>();

  constructor() {
    const webReq = (browser as unknown as { webRequest?: FirefoxWebRequestApi }).webRequest;
    this.supportsBodyCapture = Boolean(webReq?.filterResponseData);
    this.attachListeners();
  }

  onUpdate(listener: () => void): void {
    this.updateListeners.add(listener);
  }

  private notifyUpdate(): void {
    for (const listener of this.updateListeners) listener();
  }

  async start(options: StartCaptureOptions): Promise<void> {
    this.requests.clear();
    this.pendingBodyCaptures.clear();
    this.droppedEntryCount = 0;
    this.targetTabId = options.tabId;
    this.includeMedia = options.includeMedia;
    this.isRecording = true;
  }

  async stop(): Promise<void> {
    this.isRecording = false;
    await this.waitForPendingBodies(5000);
  }

  async clear(): Promise<void> {
    this.requests.clear();
    this.pendingBodyCaptures.clear();
    this.isRecording = false;
    this.targetTabId = null;
    this.droppedEntryCount = 0;
  }

  async restoreState(state: {
    isRecording: boolean;
    targetTabId: number | null;
    includeMedia: boolean;
  }): Promise<void> {
    this.isRecording = state.isRecording;
    this.targetTabId = state.targetTabId;
    this.includeMedia = state.includeMedia;
  }

  getRequests(): Iterable<CapturedRequest> {
    return this.requests.values();
  }

  getRequestCount(): number {
    return this.requests.size;
  }

  getDroppedCount(): number {
    return this.droppedEntryCount;
  }

  inferCapturedDomain(): string {
    return inferCapturedDomainFromRequests(this.requests.values(), this.targetTabId);
  }

  async waitForPendingBodies(timeoutMs = 10_000): Promise<void> {
    if (this.pendingBodyCaptures.size === 0) return;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(Array.from(this.pendingBodyCaptures)),
      new Promise<void>((resolve) => {
        timerId = setTimeout(resolve, timeoutMs);
      }),
    ]);
    if (timerId !== undefined) clearTimeout(timerId);
  }

  private attachResponseFilter(requestId: string): void {
    const webReq = (browser as unknown as { webRequest?: FirefoxWebRequestApi }).webRequest;
    const request = this.requests.get(requestId);
    if (!request || !webReq?.filterResponseData) return;

    if (!this.includeMedia && NON_BODY_TYPES.has(request.type)) {
      request.responseBodySkipped = true;
      return;
    }

    let filter: ReturnType<NonNullable<FirefoxWebRequestApi['filterResponseData']>>;
    try {
      filter = webReq.filterResponseData(requestId);
    } catch (err) {
      request.responseBodyError = err instanceof Error ? err.message : String(err);
      return;
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let truncated = false;
    let settled = false;

    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    this.pendingBodyCaptures.add(donePromise);

    const finish = () => {
      if (settled) return;
      settled = true;
      this.pendingBodyCaptures.delete(donePromise);
      resolveDone();
    };

    filter.ondata = (event) => {
      try {
        filter.write(event.data);
      } catch {
        // Ignore write failure if browser closed stream
      }

      if (truncated) return;

      const view = new Uint8Array(event.data);
      const copy = new Uint8Array(view.byteLength);
      copy.set(view);

      if (totalBytes + copy.byteLength > MAX_RESPONSE_BODY_BYTES) {
        truncated = true;
        request.responseBodyTruncated = true;
        request.responseBodyError = `Response body truncated (exceeds ${MAX_RESPONSE_BODY_BYTES} bytes)`;
        return;
      }

      chunks.push(copy);
      totalBytes += copy.byteLength;
    };

    filter.onstop = () => {
      try {
        filter.close();
      } catch {
        // Ignore close error
      }
      if (totalBytes > 0) {
        const bytes = concatChunks(chunks, totalBytes);
        const body = bytesToHarBody(bytes, request.responseHeaders);
        request.responseBody = body.text;
        request.responseBodyEncoded = body.encoded;
        request.responseBodySize = totalBytes;
      }
      finish();
    };

    filter.onerror = () => {
      request.responseBodyError = filter.error || 'Stream filter error';
      if (totalBytes > 0) {
        const bytes = concatChunks(chunks, totalBytes);
        const body = bytesToHarBody(bytes, request.responseHeaders);
        request.responseBody = body.text;
        request.responseBodyEncoded = body.encoded;
        request.responseBodySize = totalBytes;
      }
      finish();
    };
  }

  private attachListeners(): void {
    if (this.listenersAttached) return;
    const webReq = (browser as unknown as { webRequest?: FirefoxWebRequestApi }).webRequest;
    if (!webReq) return;
    this.listenersAttached = true;

    const allUrls = { urls: ['<all_urls>'] };

    webReq.onBeforeRequest.addListener(
      (details) => {
        if (!this.isRecording) return {};
        if (this.targetTabId !== null && details.tabId !== this.targetTabId) return {};

        if (this.requests.size >= MAX_TRACKED_REQUESTS) {
          const oldestKey = this.requests.keys().next().value;
          if (oldestKey !== undefined) this.requests.delete(oldestKey);
          this.droppedEntryCount++;
        }

        const body = extractRequestBody(details.requestBody);
        this.requests.set(details.requestId, {
          requestId: details.requestId,
          tabId: details.tabId,
          frameId: details.frameId ?? -1,
          url: details.url,
          method: details.method,
          type: details.type,
          resourceType: details.type || null,
          startTime: details.timeStamp,
          requestHeaders: [],
          requestPostData: body.text,
          requestPostDataEncoding: body.encoding,
          requestPostDataParams: body.params,
          requestBodySize: body.size,
          requestBodyError: body.error,
          requestBodyRawChunks: body.rawChunks,
          requestBodyRawTotalBytes: body.rawTotalBytes,
          status: 0,
          statusText: '',
          statusLine: '',
          protocol: null,
          responseHeaders: [],
          responseBodySize: 0,
          responseBody: undefined,
          responseBodyEncoded: false,
          responseBodyError: null,
          responseBodySkipped: false,
          responseBodyTruncated: false,
          wireSize: -1,
          redirectUrl: '',
          sendTime: 0,
          waitTime: 0,
          receiveTime: 0,
          originUrl: details.originUrl || null,
          documentUrl: details.documentUrl || null,
          incognito: Boolean(details.incognito),
          thirdParty: Boolean(details.thirdParty),
          proxyInfo: details.proxyInfo || null,
          fromCache: false,
          ip: null,
          error: null,
        });

        this.attachResponseFilter(details.requestId);
        this.notifyUpdate();
        return {};
      },
      allUrls,
      ['blocking', 'requestBody'],
    );

    webReq.onBeforeSendHeaders.addListener(
      (details) => {
        const r = this.requests.get(details.requestId);
        if (!r) return;
        r.requestHeaders = (details.requestHeaders || []).map(
          (h): HarNameValue => ({ name: h.name, value: h.value ?? '' }),
        );
        r.sendTime = Math.max(0, details.timeStamp - r.startTime);
        if (!r.requestBodySize) {
          const cl = getHeaderValue(r.requestHeaders, 'content-length');
          if (cl) r.requestBodySize = parseInt(cl, 10) || 0;
        }
      },
      allUrls,
      ['requestHeaders'],
    );

    webReq.onHeadersReceived.addListener(
      (details) => {
        const r = this.requests.get(details.requestId);
        if (!r) return;
        r.status = details.statusCode || r.status;
        r.statusLine = details.statusLine || r.statusLine;
        r.statusText = statusTextFromLine(details.statusLine, r.status);
        r.responseHeaders = (details.responseHeaders || []).map(
          (h): HarNameValue => ({ name: h.name, value: h.value ?? '' }),
        );
        r.protocol = details.protocol || r.protocol;
        r.waitTime = Math.max(0, details.timeStamp - r.startTime - r.sendTime);
        const contentLength = parseInt(getHeaderValue(r.responseHeaders, 'content-length'), 10);
        if (Number.isFinite(contentLength) && contentLength > 0) r.wireSize = contentLength;
        if (!r.responseBodySize && r.wireSize > 0) r.responseBodySize = r.wireSize;
      },
      allUrls,
      ['responseHeaders'],
    );

    webReq.onBeforeRedirect.addListener(
      (details) => {
        const r = this.requests.get(details.requestId);
        if (!r) return;
        r.status = details.statusCode || r.status;
        r.statusLine = details.statusLine || r.statusLine;
        r.statusText = statusTextFromLine(details.statusLine, r.status);
        if (details.responseHeaders) {
          r.responseHeaders = details.responseHeaders.map(
            (h): HarNameValue => ({ name: h.name, value: h.value ?? '' }),
          );
        }
        r.protocol = details.protocol || r.protocol;
        r.redirectUrl = details.redirectUrl || '';
        r.receiveTime = Math.max(0, details.timeStamp - r.startTime - r.sendTime - r.waitTime);
      },
      allUrls,
      ['responseHeaders'],
    );

    webReq.onCompleted.addListener((details) => {
      const r = this.requests.get(details.requestId);
      if (!r) return;
      r.status = details.statusCode || r.status;
      r.statusLine = details.statusLine || r.statusLine;
      r.statusText = statusTextFromLine(details.statusLine, r.status);
      r.protocol = details.protocol || r.protocol;
      r.receiveTime = Math.max(0, details.timeStamp - r.startTime - r.sendTime - r.waitTime);
      r.ip = details.ip || r.ip;
      r.fromCache = Boolean(details.fromCache);
    }, allUrls);

    webReq.onErrorOccurred.addListener((details) => {
      const r = this.requests.get(details.requestId);
      if (!r) return;
      r.error = details.error || 'Request failed';
      r.receiveTime = Math.max(0, details.timeStamp - r.startTime - r.sendTime - r.waitTime);
      r.ip = details.ip || r.ip;
    }, allUrls);
  }
}
