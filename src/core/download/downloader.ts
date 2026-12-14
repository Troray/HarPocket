import { browser } from 'wxt/browser';
import { serializeHarParts } from '../har/builder';
import type { HarFile } from '../types/har';

const SAFETY_TIMEOUT_MS = 10 * 60 * 1000;
const pendingDownloadFilenames = new Map<string, string>();
let determiningFilenameAttached = false;

function ensureDeterminingFilenameListener(): void {
  if (determiningFilenameAttached) return;
  if (typeof chrome === 'undefined' || !chrome.downloads?.onDeterminingFilename) return;
  determiningFilenameAttached = true;

  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    const wanted = pendingDownloadFilenames.get(item.url);
    if (!wanted) return;
    pendingDownloadFilenames.delete(item.url);
    suggest({ filename: wanted, conflictAction: 'uniquify' });
  });
}

async function ensureOffscreenDocument(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.offscreen) {
    throw new Error('Offscreen API is unavailable');
  }
  const offscreenUrl = chrome.runtime.getURL('/offscreen.html');
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [offscreenUrl],
  });
  if (contexts.length > 0) return;

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification: 'Create Blob URL for large HAR file download in MV3 service worker',
  });
}

async function createBlobUrl(parts: string[]): Promise<{ url: string; viaOffscreen: boolean }> {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blob = new Blob(parts, { type: 'application/octet-stream' });
    return { url: URL.createObjectURL(blob), viaOffscreen: false };
  }

  await ensureOffscreenDocument();
  const response = (await chrome.runtime.sendMessage({
    target: 'offscreen',
    action: 'createBlobUrl',
    parts,
  })) as { url?: string; error?: string };

  if (!response?.url) {
    throw new Error(response?.error || 'Failed to create Blob URL in offscreen document');
  }
  return { url: response.url, viaOffscreen: true };
}

async function revokeBlobUrl(url: string, viaOffscreen: boolean): Promise<void> {
  if (!viaOffscreen) {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
    return;
  }
  try {
    await chrome.runtime.sendMessage({
      target: 'offscreen',
      action: 'revokeBlobUrl',
      url,
    });
  } catch {
    // Ignore if offscreen document was already closed
  }
}

export async function downloadHARStream(
  har: HarFile,
  filename: string,
  saveAs = false,
): Promise<void> {
  ensureDeterminingFilenameListener();
  const parts = await serializeHarParts(har);
  const { url, viaOffscreen } = await createBlobUrl(parts);
  pendingDownloadFilenames.set(url, filename);

  let downloadId: number;
  try {
    downloadId = await browser.downloads.download({
      url,
      filename,
      conflictAction: 'uniquify',
      saveAs: Boolean(saveAs),
    });
  } catch (err) {
    pendingDownloadFilenames.delete(url);
    await revokeBlobUrl(url, viaOffscreen);
    throw err;
  }

  let settled = false;
  let safetyTimer: ReturnType<typeof setTimeout> | undefined;

  const revokeAndDetach = () => {
    if (settled) return;
    settled = true;
    pendingDownloadFilenames.delete(url);
    if (safetyTimer !== undefined) clearTimeout(safetyTimer);
    try {
      browser.downloads.onChanged.removeListener(onChanged);
    } catch {
      // Ignore
    }
    void revokeBlobUrl(url, viaOffscreen);
  };

  const onChanged = (delta: { id: number; state?: { current?: string } }) => {
    if (delta.id !== downloadId || !delta.state) return;
    const state = delta.state.current;
    if (state === 'complete' || state === 'interrupted') {
      revokeAndDetach();
    }
  };

  safetyTimer = setTimeout(async () => {
    if (settled) return;
    let currentState: string | undefined;
    try {
      const items = await browser.downloads.search({ id: downloadId });
      currentState = items?.[0]?.state;
    } catch {
      // Leave undefined
    }
    if (currentState === 'complete' || currentState === 'interrupted') {
      revokeAndDetach();
    } else {
      settled = true;
      try {
        browser.downloads.onChanged.removeListener(onChanged);
      } catch {
        // Ignore
      }
    }
  }, SAFETY_TIMEOUT_MS);

  try {
    browser.downloads.onChanged.addListener(onChanged);
    const items = await browser.downloads.search({ id: downloadId });
    const state = items?.[0]?.state;
    if (state === 'complete' || state === 'interrupted') {
      revokeAndDetach();
    }
  } catch {
    // Safety timer handles cleanup
  }
}
