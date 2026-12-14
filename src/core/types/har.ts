export interface HarNameValue {
  name: string;
  value: string;
  comment?: string;
}

export interface HarCookie {
  name: string;
  value: string;
  path?: string;
  domain?: string;
  expires?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
  comment?: string;
}

export interface HarPostDataParam {
  name: string;
  value?: string;
  fileName?: string;
  contentType?: string;
  comment?: string;
}

export interface HarPostData {
  mimeType: string;
  params?: HarPostDataParam[];
  text: string;
  encoding?: string;
  _error?: string;
  comment?: string;
}

export interface HarRequest {
  method: string;
  url: string;
  httpVersion: string;
  cookies: HarCookie[];
  headers: HarNameValue[];
  queryString: HarNameValue[];
  postData?: HarPostData;
  headersSize: number;
  bodySize: number;
  _resourceType?: string | null;
  comment?: string;
}

export interface HarContent {
  size: number;
  compression?: number;
  mimeType: string;
  text?: string;
  encoding?: 'base64' | string;
  _decodedFrom?: string | null;
  _bodySkipped?: boolean;
  _bodyTruncated?: boolean;
  _bodyError?: string | null;
  comment?: string;
}

export interface HarResponse {
  status: number;
  statusText: string;
  httpVersion: string;
  cookies: HarCookie[];
  headers: HarNameValue[];
  content: HarContent;
  redirectURL: string;
  headersSize: number;
  bodySize: number;
  _error?: string;
  comment?: string;
}

export interface HarTimings {
  blocked?: number;
  dns?: number;
  connect?: number;
  send: number;
  wait: number;
  receive: number;
  ssl?: number;
  comment?: string;
}

export interface HarProxyInfo {
  type?: string;
  host?: string;
  port?: number;
  username?: string;
  [key: string]: unknown;
}

export interface HarEntry {
  pageref?: string;
  startedDateTime: string;
  time: number;
  request: HarRequest;
  response: HarResponse;
  cache: Record<string, unknown>;
  timings: HarTimings;
  serverIPAddress?: string;
  connection?: string;
  _tabId?: number;
  _frameId?: number;
  _originUrl?: string | null;
  _documentUrl?: string | null;
  _incognito?: boolean;
  _thirdParty?: boolean;
  _ip?: string | null;
  _fromCache?: boolean;
  _proxyInfo?: HarProxyInfo | null;
  comment?: string;
}

export interface HarPage {
  startedDateTime: string;
  id: string;
  title: string;
  pageTimings: {
    onContentLoad?: number;
    onLoad?: number;
    comment?: string;
  };
  comment?: string;
}

export interface HarLog {
  version: '1.2';
  creator: {
    name: string;
    version: string;
    comment?: string;
  };
  browser?: {
    name: string;
    version: string;
    comment?: string;
  };
  pages?: HarPage[];
  entries: HarEntry[];
  _droppedEntries?: number;
  comment?: string;
}

export interface HarFile {
  log: HarLog;
}
