import type { CaptureAdapter, CapturedRequest, StartCaptureOptions } from '../core/types/capture';
import type { HarNameValue } from '../core/types/har';
import { inferCapturedDomainFromRequests } from '../core/utils/filename';
import { byteLength, parseHeaders } from '../core/utils/http';

const MAX_TRACKED_REQUESTS = 50_000;
const NON_BODY_RESOURCE_TYPES = new Set(['Image', 'Media']);
const CDP_PROTOCOL_VERSION = '1.3';

interface CdpRequestWillBeSentParams {
  requestId: string;
  loaderId?: string;
  documentURL?: string;
  request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    postData?: string;
  };
  timestamp: number;
  wallTime: number;
  initiator?: {
    type?: string;
    url?: string;
  };
  type?: string;
  frameId?: string;
  redirectResponse?: CdpResponse;
}

interface CdpResponse {
  url?: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  protocol?: string;
  remoteIPAddress?: string;
  fromDiskCache?: boolean;
  fromServiceWorker?: boolean;
  encodedDataLength?: number;
}

interface CdpResponseReceivedParams {
  requestId: string;
  type?: string;
  response: CdpResponse;
  timestamp: number;
}

interface CdpExtraInfoHeadersParams {
  requestId: string;
  headers: Record<string, string>;
}

interface CdpLoadingFinishedParams {
  requestId: string;
  timestamp: number;
  encodedDataLength: number;
}

interface CdpLoadingFailedParams {
  requestId: string;
  timestamp: number;
  errorText?: string;
}

function isDebuggableUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

function mergeHeaders(existing: HarNameValue[], incoming: Record<string, string>): HarNameValue[] {
  const map = new Map<string, HarNameValue>();
  for (const h of existing) {
    map.set(h.name.toLowerCase(), h);
  }
  for (const [name, value] of Object.entries(incoming)) {
    map.set(name.toLowerCase(), { name, value: String(value ?? '') });
  }
  return Array.from(map.values());
}

export class ChromiumCdpAdapter implements CaptureAdapter {
  readonly name = 'chromium-cdp' as const;
  readonly supportsBodyCapture = true;

  private readonly requests = new Map<string, CapturedRequest>();
  private readonly attachedTabs = new Set<number>();
  private readonly pendingBodyCaptures = new Set<Promise<void>>();
  private readonly cdpBaseTimes = new Map<string, number>();

  private isRecording = false;
  private targetTabId: number | null = null;
  private includeMedia = false;
  private droppedEntryCount = 0;
  private listenersAttached = false;
  private updateListeners = new Set<() => void>();

  constructor() {
    this.attachBrowserListeners();
  }

  onUpdate(listener: () => void): void {
    this.updateListeners.add(listener);
  }

  private notifyUpdate(): void {
    for (const listener of this.updateListeners) listener();
  }

  async start(options: StartCaptureOptions): Promise<void> {
    await this.detachAll();
    this.requests.clear();
    this.cdpBaseTimes.clear();
    this.pendingBodyCaptures.clear();
    this.droppedEntryCount = 0;
    this.targetTabId = options.tabId;
    this.includeMedia = options.includeMedia;
    this.isRecording = true;

    if (this.targetTabId !== null) {
      await this.attachTab(this.targetTabId);
    } else {
      const tabs = await chrome.tabs.query({});
      await Promise.allSettled(
        tabs
          .filter((tab) => typeof tab.id === 'number' && isDebuggableUrl(tab.url))
          .map((tab) => this.attachTab(tab.id!)),
      );
    }
  }

  async stop(): Promise<void> {
    this.isRecording = false;
    await this.waitForPendingBodies(5000);
    await this.detachAll();
  }

  async clear(): Promise<void> {
    this.isRecording = false;
    await this.detachAll();
    this.requests.clear();
    this.cdpBaseTimes.clear();
    this.pendingBodyCaptures.clear();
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
    if (!this.isRecording) return;

    if (this.targetTabId !== null) {
      await this.attachTab(this.targetTabId);
    } else {
      const tabs = await chrome.tabs.query({});
      await Promise.allSettled(
        tabs
          .filter((tab) => typeof tab.id === 'number' && isDebuggableUrl(tab.url))
          .map((tab) => this.attachTab(tab.id!)),
      );
    }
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

  private async attachTab(tabId: number): Promise<void> {
    if (this.attachedTabs.has(tabId)) return;
    const target: chrome.debugger.Debuggee = { tabId };
    try {
      await chrome.debugger.attach(target, CDP_PROTOCOL_VERSION);
      this.attachedTabs.add(tabId);
      await chrome.debugger.sendCommand(target, 'Network.enable', {
        maxTotalBufferSize: 100 * 1024 * 1024,
        maxResourceBufferSize: 20 * 1024 * 1024,
      });
    } catch {
      this.attachedTabs.delete(tabId);
    }
  }

  private async detachAll(): Promise<void> {
    const tabIds = Array.from(this.attachedTabs);
    this.attachedTabs.clear();
    await Promise.allSettled(
      tabIds.map((tabId) => chrome.debugger.detach({ tabId }).catch(() => undefined)),
    );
  }

  private makeKey(tabId: number | undefined, requestId: string): string {
    return `${tabId ?? -1}:${requestId}`;
  }

  private attachBrowserListeners(): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;

    chrome.debugger.onEvent.addListener((source, method, params) => {
      if (!this.isRecording) return;
      const tabId = source.tabId ?? -1;
      if (this.targetTabId !== null && tabId !== this.targetTabId) return;

      switch (method) {
        case 'Network.requestWillBeSent':
          this.handleRequestWillBeSent(tabId, params as unknown as CdpRequestWillBeSentParams);
          break;
        case 'Network.requestWillBeSentExtraInfo':
          this.handleRequestExtraInfo(tabId, params as unknown as CdpExtraInfoHeadersParams);
          break;
        case 'Network.responseReceived':
          this.handleResponseReceived(tabId, params as unknown as CdpResponseReceivedParams);
          break;
        case 'Network.responseReceivedExtraInfo':
          this.handleResponseExtraInfo(tabId, params as unknown as CdpExtraInfoHeadersParams);
          break;
        case 'Network.loadingFinished':
          this.handleLoadingFinished(source, tabId, params as unknown as CdpLoadingFinishedParams);
          break;
        case 'Network.loadingFailed':
          this.handleLoadingFailed(tabId, params as unknown as CdpLoadingFailedParams);
          break;
      }
    });

    chrome.debugger.onDetach.addListener((source) => {
      if (typeof source.tabId === 'number') {
        this.attachedTabs.delete(source.tabId);
      }
    });

    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (!this.isRecording || this.targetTabId !== null) return;
      if (changeInfo.status === 'loading' && isDebuggableUrl(tab.url)) {
        void this.attachTab(tabId);
      }
    });

    chrome.tabs.onRemoved.addListener((tabId) => {
      this.attachedTabs.delete(tabId);
    });
  }

  private handleRequestWillBeSent(tabId: number, params: CdpRequestWillBeSentParams): void {
    const key = this.makeKey(tabId, params.requestId);

    // Preserve redirect hops in CDP (which reuses the same requestId on 301/302/307/308)
    const existing = this.requests.get(key);
    if (existing && params.redirectResponse) {
      const redir = params.redirectResponse;
      existing.status = redir.status || existing.status;
      existing.statusText = redir.statusText || existing.statusText;
      existing.protocol = redir.protocol || existing.protocol;
      existing.ip = redir.remoteIPAddress || existing.ip;
      existing.responseHeaders = mergeHeaders(existing.responseHeaders, redir.headers || {});
      const locEntry = Object.entries(redir.headers || {}).find(
        ([k]) => k.toLowerCase() === 'location',
      );
      if (locEntry) existing.redirectUrl = String(locEntry[1] ?? '');
      const baseTs = this.cdpBaseTimes.get(key);
      if (baseTs !== undefined) {
        existing.waitTime = Math.max(0, (params.timestamp - baseTs) * 1000);
      }

      let hop = 1;
      while (this.requests.has(`${key}:redirect:${hop}`)) hop++;
      const archiveKey = `${key}:redirect:${hop}`;
      existing.requestId = archiveKey;
      this.requests.set(archiveKey, existing);
    }

    if (this.requests.size >= MAX_TRACKED_REQUESTS) {
      const oldestKey = this.requests.keys().next().value;
      if (oldestKey !== undefined) {
        this.requests.delete(oldestKey);
        this.cdpBaseTimes.delete(oldestKey);
      }
      this.droppedEntryCount++;
    }

    const postData = params.request.postData ?? null;
    const reqType = params.type || 'Other';

    this.cdpBaseTimes.set(key, params.timestamp);
    this.requests.set(key, {
      requestId: key,
      tabId,
      frameId: -1,
      url: params.request.url,
      method: params.request.method,
      type: reqType === 'Document' ? 'main_frame' : reqType.toLowerCase(),
      resourceType: reqType,
      startTime: params.wallTime ? params.wallTime * 1000 : Date.now(),
      requestHeaders: parseHeaders(params.request.headers),
      requestPostData: postData,
      requestPostDataEncoding: null,
      requestPostDataParams: null,
      requestBodySize: postData ? byteLength(postData) : 0,
      requestBodyError: null,
      requestBodyRawChunks: null,
      requestBodyRawTotalBytes: 0,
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
      originUrl: params.initiator?.url || null,
      documentUrl: params.documentURL || null,
      incognito: false,
      thirdParty: false,
      proxyInfo: null,
      fromCache: false,
      ip: null,
      error: null,
    });

    this.notifyUpdate();
  }

  private handleRequestExtraInfo(tabId: number, params: CdpExtraInfoHeadersParams): void {
    const r = this.requests.get(this.makeKey(tabId, params.requestId));
    if (!r || !params.headers) return;
    r.requestHeaders = mergeHeaders(r.requestHeaders, params.headers);
  }

  private handleResponseReceived(tabId: number, params: CdpResponseReceivedParams): void {
    const key = this.makeKey(tabId, params.requestId);
    const r = this.requests.get(key);
    if (!r) return;

    const resp = params.response;
    r.status = resp.status || r.status;
    r.statusText = resp.statusText || r.statusText;
    r.protocol = resp.protocol || r.protocol;
    r.ip = resp.remoteIPAddress || r.ip;
    r.fromCache = Boolean(resp.fromDiskCache || resp.fromServiceWorker);
    r.responseHeaders = mergeHeaders(r.responseHeaders, resp.headers || {});
    if (typeof resp.encodedDataLength === 'number' && resp.encodedDataLength > 0) {
      r.wireSize = resp.encodedDataLength;
    }

    const baseTs = this.cdpBaseTimes.get(key);
    if (baseTs !== undefined) {
      r.waitTime = Math.max(0, (params.timestamp - baseTs) * 1000);
    }
  }

  private handleResponseExtraInfo(tabId: number, params: CdpExtraInfoHeadersParams): void {
    const r = this.requests.get(this.makeKey(tabId, params.requestId));
    if (!r || !params.headers) return;
    r.responseHeaders = mergeHeaders(r.responseHeaders, params.headers);
  }

  private handleLoadingFinished(
    source: chrome.debugger.Debuggee,
    tabId: number,
    params: CdpLoadingFinishedParams,
  ): void {
    const key = this.makeKey(tabId, params.requestId);
    const r = this.requests.get(key);
    if (!r) return;

    if (typeof params.encodedDataLength === 'number' && params.encodedDataLength > 0) {
      r.wireSize = params.encodedDataLength;
    }

    const baseTs = this.cdpBaseTimes.get(key);
    if (baseTs !== undefined) {
      const totalMs = Math.max(0, (params.timestamp - baseTs) * 1000);
      r.receiveTime = Math.max(0, totalMs - r.waitTime);
    }

    if (!this.includeMedia && r.resourceType && NON_BODY_RESOURCE_TYPES.has(r.resourceType)) {
      r.responseBodySkipped = true;
      return;
    }

    if (!this.attachedTabs.has(tabId)) return;

    const task = (async () => {
      try {
        const res = (await Promise.race([
          chrome.debugger.sendCommand(source, 'Network.getResponseBody', {
            requestId: params.requestId,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('getResponseBody timeout')), 5000),
          ),
        ])) as { body: string; base64Encoded: boolean } | undefined;

        if (res) {
          r.responseBody = res.body;
          r.responseBodyEncoded = Boolean(res.base64Encoded);
          if (res.base64Encoded) {
            const pad = res.body.endsWith('==') ? 2 : res.body.endsWith('=') ? 1 : 0;
            r.responseBodySize = Math.max(0, Math.floor((res.body.length * 3) / 4) - pad);
          } else {
            r.responseBodySize = byteLength(res.body);
          }
        }
      } catch (err) {
        r.responseBodyError = err instanceof Error ? err.message : String(err);
      }
    })();

    this.pendingBodyCaptures.add(task);
    void task.finally(() => {
      this.pendingBodyCaptures.delete(task);
    });
  }

  private handleLoadingFailed(tabId: number, params: CdpLoadingFailedParams): void {
    const key = this.makeKey(tabId, params.requestId);
    const r = this.requests.get(key);
    if (!r) return;
    r.error = params.errorText || 'Request failed';
    const baseTs = this.cdpBaseTimes.get(key);
    if (baseTs !== undefined) {
      const totalMs = Math.max(0, (params.timestamp - baseTs) * 1000);
      r.receiveTime = Math.max(0, totalMs - r.waitTime);
    }
  }
}
