import { browser } from 'wxt/browser';
import { ChromiumCdpAdapter } from '../adapters/chromium-cdp';
import { FirefoxWebRequestAdapter } from '../adapters/firefox-webrequest';
import { downloadHARStream } from '../core/download/downloader';
import { buildHAR } from '../core/har/builder';
import { scrubEntry } from '../core/scrub/scrubber';
import type {
  CaptureAdapter,
  ExtensionMessage,
  ExtensionResponse,
  FeatureFlags,
} from '../core/types/capture';
import { sanitizeFilename } from '../core/utils/filename';

export function badgeText(count: number): string {
  if (count < 1000) return String(count);
  if (count < 10000) {
    const k = (count / 1000).toFixed(1).replace(/\.0$/, '');
    return `${k}k`;
  }
  return count < 100000 ? `${Math.min(99, Math.round(count / 1000))}k` : '99k+';
}

export default defineBackground(() => {
  const actionApi = browser.action || (browser as unknown as { browserAction?: typeof browser.action }).browserAction;
  const adapter: CaptureAdapter = import.meta.env.FIREFOX
    ? new FirefoxWebRequestAdapter()
    : new ChromiumCdpAdapter();

  const FEATURES: FeatureFlags = {
    badge: true,
    scrubbing: true,
    customFilename: true,
    multiTab: true,
    bodyCapture: adapter.supportsBodyCapture,
  };

  let isRecording = false;
  let recordingStartTime: number | null = null;
  let recordingEndTime: number | null = null;
  let targetTabId: number | null = null;
  let includeMedia = false;
  let resumedFromStorage = false;

  let badgeTimer: ReturnType<typeof setTimeout> | null = null;
  let badgeDirty = false;
  const BADGE_THROTTLE_MS = 200;

  function ignoreResult(result: Promise<unknown> | void): void {
    if (result && typeof result.catch === 'function') {
      result.catch(() => undefined);
    }
  }

  function renderBadge(): void {
    if (!actionApi) return;
    const count = adapter.getRequestCount();
    if (isRecording) {
      const text = count > 0 ? badgeText(count) : '*';
      ignoreResult(actionApi.setBadgeText({ text }));
      ignoreResult(actionApi.setBadgeBackgroundColor({ color: '#ef4444' }));
    } else if (count > 0) {
      ignoreResult(actionApi.setBadgeText({ text: badgeText(count) }));
      ignoreResult(actionApi.setBadgeBackgroundColor({ color: '#10b981' }));
    } else {
      ignoreResult(actionApi.setBadgeText({ text: '' }));
    }
  }

  function updateBadge(): void {
    if (badgeTimer !== null) {
      badgeDirty = true;
      return;
    }
    renderBadge();
    badgeTimer = setTimeout(() => {
      badgeTimer = null;
      if (badgeDirty) {
        badgeDirty = false;
        renderBadge();
      }
    }, BADGE_THROTTLE_MS);
  }

  adapter.onUpdate(() => {
    updateBadge();
  });

  async function buildHARAfterBodyFlush(timeoutMs = 10_000) {
    await adapter.waitForPendingBodies(timeoutMs);
    return buildHAR(adapter.getRequests(), {
      creatorVersion: browser.runtime.getManifest().version,
      droppedEntryCount: adapter.getDroppedCount(),
    });
  }

  function isTrustedExtensionSender(sender: { id?: string; tab?: unknown }): boolean {
    return Boolean(sender && sender.id === browser.runtime.id && !sender.tab);
  }

  async function handleMessage(
    message: ExtensionMessage,
    sender: { id?: string; tab?: unknown },
  ): Promise<ExtensionResponse> {
    if (!isTrustedExtensionSender(sender)) {
      return { success: false, error: 'Unauthorized sender' };
    }

    switch (message.action) {
      case 'getStatus':
        return {
          isRecording,
          count: adapter.getRequestCount(),
          startTime: recordingStartTime,
          endTime: recordingEndTime,
          targetTabId,
          includeMedia,
          suggestedDomain: adapter.inferCapturedDomain(),
          dropped: adapter.getDroppedCount(),
          resumed: resumedFromStorage,
        };

      case 'getFeatures':
        return { features: FEATURES };

      case 'startRecording':
        if (!isRecording) {
          resumedFromStorage = false;
          isRecording = true;
          recordingStartTime = Date.now();
          recordingEndTime = null;
          targetTabId = typeof message.tabId === 'number' && message.tabId >= 0 ? message.tabId : null;
          includeMedia = Boolean(message.includeMedia);
          await adapter.start({ tabId: targetTabId, includeMedia });
          updateBadge();
          await browser.storage.local.set({
            isRecording: true,
            startTime: recordingStartTime,
            targetTabId,
            includeMedia,
          });
        }
        return {
          success: true,
          isRecording: true,
          startTime: recordingStartTime,
          targetTabId,
          includeMedia,
        };

      case 'stopRecording':
        if (isRecording) {
          isRecording = false;
          recordingEndTime = Date.now();
          await adapter.stop();
          await browser.storage.local.set({ isRecording: false });
          updateBadge();
        }
        return {
          success: true,
          isRecording: false,
          count: adapter.getRequestCount(),
          startTime: recordingStartTime,
          endTime: recordingEndTime,
          dropped: adapter.getDroppedCount(),
        };

      case 'clearRecording':
        await adapter.clear();
        isRecording = false;
        recordingStartTime = null;
        recordingEndTime = null;
        targetTabId = null;
        resumedFromStorage = false;
        await browser.storage.local.set({ isRecording: false, targetTabId: null });
        updateBadge();
        return { success: true };

      case 'getCount':
        return { count: adapter.getRequestCount() };

      case 'exportHAR':
        return { har: await buildHARAfterBodyFlush() };

      case 'downloadHAR': {
        const har = await buildHARAfterBodyFlush(isRecording ? 3000 : 10_000);
        if (FEATURES.scrubbing && message.scrubSensitive) {
          har.log.entries = har.log.entries.map(scrubEntry);
        }
        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const defaultPrefix =
          adapter.inferCapturedDomain() ||
          (message.fallbackDomain ? sanitizeFilename(String(message.fallbackDomain)) : '') ||
          'harpocket';
        const baseName =
          FEATURES.customFilename && message.customFilename
            ? sanitizeFilename(message.customFilename)
            : `${defaultPrefix}-${ts}`;
        const filename = `${baseName}.har`;

        await downloadHARStream(har, filename, Boolean(message.saveAs));
        const failedCount = har.log.entries.reduce(
          (n, e) => n + (e.response && e.response.status === 0 ? 1 : 0),
          0,
        );
        return {
          success: true,
          count: har.log.entries.length,
          failedCount,
          droppedCount: har.log._droppedEntries || 0,
        };
      }

      default:
        return { success: false, error: 'Unknown action' };
    }
  }

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if ((message as { target?: string })?.target === 'offscreen') return false;
    handleMessage(message as ExtensionMessage, sender)
      .then(sendResponse)
      .catch((err) => {
        sendResponse({
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  });

  void browser.storage.local
    .get(['isRecording', 'startTime', 'targetTabId', 'includeMedia'])
    .then(async (result) => {
      if (result.isRecording) {
        isRecording = true;
        recordingStartTime = typeof result.startTime === 'number' ? result.startTime : Date.now();
        targetTabId =
          typeof result.targetTabId === 'number' && result.targetTabId >= 0
            ? result.targetTabId
            : null;
        includeMedia = Boolean(result.includeMedia);
        resumedFromStorage = true;
        if (adapter.restoreState) {
          await adapter.restoreState({ isRecording, targetTabId, includeMedia });
        }
        updateBadge();
      } else if (actionApi) {
        ignoreResult(actionApi.setBadgeText({ text: '' }));
      }
    });
});
