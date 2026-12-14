import type { HarFile, HarNameValue, HarPostDataParam, HarProxyInfo } from './har';

export interface CapturedRequest {
  requestId: string;
  tabId: number;
  frameId: number;
  url: string;
  method: string;
  type: string;
  resourceType: string | null;
  startTime: number;

  requestHeaders: HarNameValue[];
  requestPostData: string | null;
  requestPostDataEncoding: string | null;
  requestPostDataParams: HarPostDataParam[] | null;
  requestBodySize: number;
  requestBodyError: string | null;
  requestBodyRawChunks: Uint8Array[] | null;
  requestBodyRawTotalBytes: number;

  status: number;
  statusText: string;
  statusLine: string;
  protocol: string | null;
  responseHeaders: HarNameValue[];
  responseBodySize: number;
  responseBody: string | undefined;
  responseBodyEncoded: boolean;
  responseBodyError: string | null;
  responseBodySkipped: boolean;
  responseBodyTruncated: boolean;
  wireSize: number;
  redirectUrl: string;

  sendTime: number;
  waitTime: number;
  receiveTime: number;

  originUrl: string | null;
  documentUrl: string | null;
  incognito: boolean;
  thirdParty: boolean;
  proxyInfo: HarProxyInfo | null;
  fromCache: boolean;
  ip: string | null;
  error: string | null;
}

export interface FeatureFlags {
  badge: boolean;
  scrubbing: boolean;
  customFilename: boolean;
  multiTab: boolean;
  bodyCapture: boolean;
}

export interface CaptureStatus {
  isRecording: boolean;
  count: number;
  startTime: number | null;
  endTime: number | null;
  targetTabId: number | null;
  includeMedia: boolean;
  suggestedDomain: string;
  dropped: number;
  resumed: boolean;
}

export interface StartCaptureOptions {
  tabId: number | null;
  includeMedia: boolean;
}

export interface DownloadHarOptions {
  scrubSensitive: boolean;
  customFilename?: string;
  fallbackDomain?: string;
  saveAs: boolean;
}

export interface DownloadHarResult {
  success: true;
  count: number;
  failedCount: number;
  droppedCount: number;
}

export interface CaptureAdapter {
  readonly name: 'firefox-webrequest' | 'chromium-cdp';
  readonly supportsBodyCapture: boolean;
  start(options: StartCaptureOptions): Promise<void>;
  stop(): Promise<void>;
  clear(): Promise<void>;
  waitForPendingBodies(timeoutMs?: number): Promise<void>;
  getRequests(): Iterable<CapturedRequest>;
  getRequestCount(): number;
  getDroppedCount(): number;
  inferCapturedDomain(): string;
  onUpdate(listener: () => void): void;
  restoreState?(state: { isRecording: boolean; targetTabId: number | null; includeMedia: boolean }): Promise<void>;
}

export type ExtensionMessage =
  | { action: 'getStatus' }
  | { action: 'getFeatures' }
  | { action: 'startRecording'; tabId?: number | null; includeMedia?: boolean }
  | { action: 'stopRecording' }
  | { action: 'clearRecording' }
  | { action: 'getCount' }
  | { action: 'exportHAR' }
  | ({ action: 'downloadHAR' } & DownloadHarOptions);

export type ExtensionResponse =
  | CaptureStatus
  | { features: FeatureFlags }
  | { success: true; isRecording: boolean; startTime: number | null; targetTabId?: number | null; includeMedia?: boolean; count?: number; endTime?: number | null; dropped?: number }
  | { success: true }
  | { count: number }
  | { har: HarFile }
  | DownloadHarResult
  | { success: false; error: string };
