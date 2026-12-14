import { browser } from 'wxt/browser';
import type { CaptureStatus, DownloadHarResult, ExtensionMessage, FeatureFlags } from '../../core/types/capture';
import { domainSlugFromUrl } from '../../core/utils/filename';
import {
  detectPreferredLang,
  formatReadyInfo,
  formatSavedInfo,
  htmlLangAttr,
  nextLang,
  translate,
  type I18nKey,
  type Lang,
} from './i18n';

let currentLang: Lang = detectPreferredLang();

function t(key: I18nKey, params?: Record<string, string | number>): string {
  return translate(currentLang, key, params);
}

const themeToggle = document.getElementById('theme-toggle') as HTMLButtonElement;
const langToggle = document.getElementById('lang-toggle') as HTMLButtonElement;
const btnStart = document.getElementById('btn-start') as HTMLButtonElement;
const btnStop = document.getElementById('btn-stop') as HTMLButtonElement;
const btnExport = document.getElementById('btn-export') as HTMLButtonElement;
const btnClear = document.getElementById('btn-clear') as HTMLButtonElement;
const statusBadge = document.getElementById('status-badge') as HTMLDivElement;
const requestCount = document.getElementById('request-count') as HTMLSpanElement;
const elapsedTime = document.getElementById('elapsed-time') as HTMLSpanElement;
const infoBox = document.getElementById('info-box') as HTMLDivElement;
const infoText = document.getElementById('info-text') as HTMLSpanElement;
const filenameInput = document.getElementById('filename-input') as HTMLInputElement;
const scrubToggle = document.getElementById('scrub-toggle') as HTMLInputElement;
const saveAsToggle = document.getElementById('save-as-toggle') as HTMLInputElement;
const tabOnlyToggle = document.getElementById('tab-only-toggle') as HTMLInputElement;
const includeMediaToggle = document.getElementById('include-media-toggle') as HTMLInputElement;
const exportPanel = document.getElementById('export-panel') as HTMLDivElement;
const exportSection = document.getElementById('export-section') as HTMLDivElement;
const securityNotice = document.getElementById('security-notice') as HTMLDivElement;

function getPreferredTheme(): string {
  try {
    const stored = localStorage.getItem('hp-theme');
    if (stored) return stored;
  } catch {
    // Ignore
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme(theme: string): void {
  document.documentElement.setAttribute('data-theme', theme);
  themeToggle.textContent = theme === 'dark' ? '🌙' : '☀️';
  themeToggle.title = theme === 'dark' ? t('themeToLight') : t('themeToDark');
  try {
    localStorage.setItem('hp-theme', theme);
  } catch {
    // Ignore
  }
}

applyTheme(getPreferredTheme());

themeToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  themeToggle.style.transition = 'transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1)';
  themeToggle.style.transform = 'rotate(360deg) scale(1.1)';
  setTimeout(() => {
    themeToggle.style.transform = '';
  }, 400);
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

function bindPersistedToggle(el: HTMLInputElement, storageKey: string): void {
  try {
    el.checked = localStorage.getItem(storageKey) === '1';
  } catch {
    // Ignore
  }
  el.addEventListener('change', () => {
    try {
      localStorage.setItem(storageKey, el.checked ? '1' : '0');
    } catch {
      // Ignore
    }
  });
}

bindPersistedToggle(scrubToggle, 'hp-scrub');
bindPersistedToggle(saveAsToggle, 'hp-save-as');
bindPersistedToggle(tabOnlyToggle, 'hp-tab-only');
bindPersistedToggle(includeMediaToggle, 'hp-include-media');

let isRecording = false;
let recordingStartTime: number | null = null;
let recordingEndTime: number | null = null;
let activeTargetTabId: number | null = null;
let suggestedDomain = '';
let lastCount = 0;
let lastDropped = 0;
let timerInterval: ReturnType<typeof setInterval> | null = null;
let pollInterval: ReturnType<typeof setInterval> | null = null;

function isContextInvalidated(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return msg.toLowerCase().includes('extension context invalidated');
}

async function sendMsg<T = Record<string, unknown>>(
  action: ExtensionMessage['action'],
  data: Record<string, unknown> = {},
): Promise<T> {
  try {
    return (await browser.runtime.sendMessage({ action, ...data })) as T;
  } catch (e) {
    if (isContextInvalidated(e)) {
      window.location.reload();
    }
    throw e;
  }
}

function formatDuration(ms: number): string {
  if (!ms || ms < 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, '0');
  const secs = (totalSec % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
}

function setRichText(el: HTMLElement, htmlLike: string): void {
  el.textContent = '';
  const parts = String(htmlLike).split(/(<strong>.*?<\/strong>)/gi);
  for (const part of parts) {
    const strongMatch = /^<strong>(.*?)<\/strong>$/i.exec(part);
    if (strongMatch?.[1] !== undefined) {
      const strong = document.createElement('strong');
      strong.textContent = strongMatch[1].replace(/&amp;/g, '&');
      el.appendChild(strong);
    } else if (part) {
      el.appendChild(document.createTextNode(part.replace(/&amp;/g, '&')));
    }
  }
}

function setInfo(text: string, type = ''): void {
  infoBox.className = 'info-box' + (type ? ` ${type}` : '');
  setRichText(infoText, text);
}

function setText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function applyStaticI18n(): void {
  document.documentElement.lang = htmlLangAttr(currentLang);
  setText('logo-sub', t('subtitle'));
  langToggle.textContent = t('langBtn');
  langToggle.title = t('langTitle');
  const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
  themeToggle.title = currentTheme === 'dark' ? t('themeToLight') : t('themeToDark');

  setText('label-requests', t('requests'));
  setText('label-duration', t('duration'));
  setText('btn-start-text', t('startRecording'));
  setText('btn-stop-text', t('stopRecording'));
  setText('capture-options-header', t('captureOptions'));
  setText('tab-only-title', t('tabOnlyTitle'));
  setText('tab-only-hint', t('tabOnlyHint'));
  setText('include-media-title', t('includeMediaTitle'));
  setText('include-media-hint', t('includeMediaHint'));
  setText('export-options-header', t('exportOptions'));
  setText('filename-label', t('filenameLabel'));
  filenameInput.placeholder = t('filenamePlaceholder', { prefix: suggestedDomain || 'harpocket' });
  setText('scrub-title', t('scrubTitle'));
  setText('scrub-hint', t('scrubHint'));
  setText('save-as-title', t('saveAsTitle'));
  setText('save-as-hint', t('saveAsHint'));
  setText('btn-clear-text', t('clear'));
  setRichText(securityNotice, t('securityNotice'));

  const footer = document.getElementById('footer');
  if (footer) {
    let version = '';
    try {
      version = `v${browser.runtime.getManifest().version} · `;
    } catch {
      // Ignore
    }
    footer.textContent = `${version}${t('footerSuffix')}`;
  }
}

langToggle.addEventListener('click', () => {
  currentLang = nextLang(currentLang);
  try {
    localStorage.setItem('hp-lang', currentLang);
  } catch {
    // Ignore
  }
  applyStaticI18n();
  updateUI(isRecording, lastCount, lastDropped);
});

function setButtonContent(btn: HTMLButtonElement, icon: string, label: string): void {
  const iconSpan = btn.querySelector('.btn-icon');
  const textSpan = btn.querySelector('span:last-child');
  if (iconSpan) iconSpan.textContent = icon;
  if (textSpan) textSpan.textContent = label;
}

function updateUI(recording: boolean, count = 0, dropped = 0): void {
  isRecording = recording;
  lastCount = count;
  lastDropped = dropped;
  const statsBar = document.querySelector('.stats-bar');

  tabOnlyToggle.disabled = recording;
  includeMediaToggle.disabled = recording;

  if (recording) {
    statusBadge.textContent = t('badgeRec');
    statusBadge.className = 'status-badge recording';
    statsBar?.classList.add('recording');
    btnStart.disabled = true;
    btnStop.disabled = false;
    btnExport.disabled = count === 0;
    btnClear.disabled = true;
    setText('btn-export-text', t('exportSnapshot'));
    setInfo(activeTargetTabId !== null ? t('infoRecTab') : t('infoRecAll'), 'warning');
    exportPanel.style.display = '';
    exportSection.style.display = '';
    securityNotice.style.display = '';
  } else {
    statsBar?.classList.remove('recording');
    setText('btn-export-text', t('exportHar'));
    if (count > 0) {
      statusBadge.textContent = t('badgeReady');
      statusBadge.className = 'status-badge stopped';
      setInfo(formatReadyInfo(currentLang, count, dropped), dropped > 0 ? 'warning' : 'success');
      btnExport.disabled = false;
      btnClear.disabled = false;
      exportPanel.style.display = '';
      exportSection.style.display = '';
      securityNotice.style.display = '';
    } else {
      statusBadge.textContent = t('badgeIdle');
      statusBadge.className = 'status-badge idle';
      setInfo(t('infoIdle'));
      btnExport.disabled = true;
      btnClear.disabled = true;
      exportPanel.style.display = 'none';
      exportSection.style.display = 'none';
      securityNotice.style.display = 'none';
    }
    btnStart.disabled = false;
    btnStop.disabled = true;
  }

  setButtonContent(btnStop, '■', t('stopRecording'));
  requestCount.textContent = String(count);
}

function startTimer(startTime: number): void {
  stopTimer();
  recordingStartTime = startTime;
  elapsedTime.textContent = formatDuration(Date.now() - recordingStartTime);
  timerInterval = setInterval(() => {
    if (recordingStartTime !== null) {
      elapsedTime.textContent = formatDuration(Date.now() - recordingStartTime);
    }
  }, 500);
}

function stopTimer(): void {
  if (timerInterval !== null) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function startPolling(): void {
  stopPolling();
  pollInterval = setInterval(async () => {
    try {
      const res = await sendMsg<{ count?: number }>('getCount');
      if (res && typeof res.count === 'number') {
        lastCount = res.count;
        if (isRecording) btnExport.disabled = res.count === 0;
        if (res.count !== parseInt(requestCount.textContent || '0', 10)) {
          requestCount.textContent = String(res.count);
          requestCount.classList.add('bump');
          setTimeout(() => requestCount.classList.remove('bump'), 200);
        }
      }
    } catch (e) {
      if (isContextInvalidated(e)) {
        stopPolling();
        window.location.reload();
      }
    }
  }, 1000);
}

function stopPolling(): void {
  if (pollInterval !== null) {
    clearInterval(pollInterval);
    pollInterval = null;
  }
}

async function exportHAR(): Promise<void> {
  const labelKey = isRecording ? 'exportSnapshot' : 'exportHar';
  try {
    btnExport.disabled = true;
    setButtonContent(btnExport, '⏳', t('exporting'));

    const customName = filenameInput.value.trim();
    const scrub = scrubToggle.checked;
    const saveAs = saveAsToggle.checked;
    const res = await sendMsg<DownloadHarResult & { error?: string }>('downloadHAR', {
      ...(customName ? { customFilename: customName } : {}),
      ...(!customName && suggestedDomain ? { fallbackDomain: suggestedDomain } : {}),
      scrubSensitive: scrub,
      saveAs,
    });

    if (!res || !res.success) {
      throw new Error(res?.error || t('downloadFailed'));
    }

    setInfo(formatSavedInfo(currentLang, res.count, scrub, res.failedCount, res.droppedCount), 'success');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setInfo(t('errExport', { m: msg }), 'error');
  } finally {
    btnExport.disabled = lastCount === 0;
    setButtonContent(btnExport, '⬇', t(labelKey));
  }
}

btnStart.addEventListener('click', async () => {
  try {
    let tabId: number | null = null;
    if (tabOnlyToggle.checked) {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      if (!tabs?.[0] || typeof tabs[0].id !== 'number') {
        throw new Error(t('errNoTab'));
      }
      tabId = tabs[0].id;
    }
    const includeMedia = includeMediaToggle.checked;
    const res = await sendMsg<{ success: boolean; startTime?: number; targetTabId?: number | null }>(
      'startRecording',
      { tabId, includeMedia },
    );
    if (res && res.success) {
      activeTargetTabId = res.targetTabId ?? null;
      recordingEndTime = null;
      updateUI(true, 0);
      startTimer(res.startTime || Date.now());
      startPolling();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setInfo(t('errStart', { m: msg }), 'error');
  }
});

btnStop.addEventListener('click', async () => {
  try {
    btnStop.disabled = true;
    setButtonContent(btnStop, '⏳', t('stopping'));
    setInfo(t('infoStopping'), 'warning');
    const res = await sendMsg<{
      startTime?: number;
      endTime?: number;
      count?: number;
      dropped?: number;
    }>('stopRecording');
    stopTimer();
    stopPolling();
    recordingStartTime = res.startTime || recordingStartTime;
    recordingEndTime = res.endTime || Date.now();
    if (recordingStartTime && recordingEndTime) {
      elapsedTime.textContent = formatDuration(recordingEndTime - recordingStartTime);
    }
    updateUI(false, res.count || 0, res.dropped || 0);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    btnStop.disabled = false;
    setButtonContent(btnStop, '■', t('stopRecording'));
    setInfo(t('errStop', { m: msg }), 'error');
  }
});

btnExport.addEventListener('click', exportHAR);

btnClear.addEventListener('click', async () => {
  try {
    await sendMsg('clearRecording');
    stopTimer();
    stopPolling();
    recordingStartTime = null;
    recordingEndTime = null;
    activeTargetTabId = null;
    elapsedTime.textContent = '00:00';
    updateUI(false, 0);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setInfo(t('errClear', { m: msg }), 'error');
  }
});

applyStaticI18n();

void (async () => {
  try {
    const status = await sendMsg<CaptureStatus>('getStatus');
    activeTargetTabId = status.targetTabId ?? null;
    recordingStartTime = status.startTime || null;
    recordingEndTime = status.endTime || null;
    suggestedDomain = status.suggestedDomain || '';
    if (!suggestedDomain) {
      try {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        if (tabs?.[0]?.url) {
          suggestedDomain = domainSlugFromUrl(tabs[0].url);
        }
      } catch {
        // Ignore
      }
    }
    filenameInput.placeholder = t('filenamePlaceholder', { prefix: suggestedDomain || 'harpocket' });

    if (status.isRecording) {
      tabOnlyToggle.checked = activeTargetTabId !== null;
      includeMediaToggle.checked = Boolean(status.includeMedia);
    }

    updateUI(status.isRecording, status.count || 0, status.dropped || 0);
    if (status.isRecording && status.resumed) {
      setInfo(t('infoResumed'), 'warning');
    }
    if (status.isRecording && status.startTime) {
      startTimer(status.startTime);
      startPolling();
    } else if (!status.isRecording && status.startTime && status.endTime && (status.count || 0) > 0) {
      elapsedTime.textContent = formatDuration(status.endTime - status.startTime);
    } else {
      elapsedTime.textContent = formatDuration(0);
    }

    const featRes = await sendMsg<{ features?: FeatureFlags }>('getFeatures');
    if (featRes?.features) {
      const f = featRes.features;
      if (!f.customFilename) {
        const fg = document.getElementById('filename-group');
        if (fg) fg.style.display = 'none';
      }
      if (!f.scrubbing) {
        const sr = document.getElementById('scrub-row');
        if (sr) sr.style.display = 'none';
      }
    }
  } catch {
    updateUI(false, 0);
  }
})();
