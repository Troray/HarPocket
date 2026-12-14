import en from '../../locales/en.json';
import zhHans from '../../locales/zh_Hans.json';
import zhHant from '../../locales/zh_Hant.json';

export type Lang = 'en' | 'zh_Hans' | 'zh_Hant';
export type I18nDict = typeof en;
export type I18nKey = keyof I18nDict;

const LOCALES: Record<Lang, I18nDict> = {
  en: en satisfies I18nDict,
  zh_Hans: zhHans satisfies I18nDict,
  zh_Hant: zhHant satisfies I18nDict,
};

const LANG_ORDER: Lang[] = ['en', 'zh_Hans', 'zh_Hant'];

export function detectPreferredLang(): Lang {
  try {
    const stored = localStorage.getItem('hp-lang');
    if (stored === 'en' || stored === 'zh_Hans' || stored === 'zh_Hant') return stored;
    if (stored === 'zh') return 'zh_Hans';
  } catch {
    // Ignore storage error
  }
  const nav = (navigator.language || '').toLowerCase();
  if (nav.startsWith('zh')) {
    if (nav.includes('hant') || nav.includes('tw') || nav.includes('hk') || nav.includes('mo')) {
      return 'zh_Hant';
    }
    return 'zh_Hans';
  }
  return 'en';
}

export function nextLang(current: Lang): Lang {
  const idx = LANG_ORDER.indexOf(current);
  return LANG_ORDER[(idx + 1) % LANG_ORDER.length] ?? 'en';
}

export function htmlLangAttr(lang: Lang): string {
  if (lang === 'zh_Hans') return 'zh-CN';
  if (lang === 'zh_Hant') return 'zh-TW';
  return 'en';
}

export function translate(
  lang: Lang,
  key: I18nKey,
  params?: Record<string, string | number>,
): string {
  const dict = LOCALES[lang] || LOCALES.en;
  let text = dict[key] ?? LOCALES.en[key];
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function formatReadyInfo(lang: Lang, n: number, dropped: number): string {
  if (dropped > 0) {
    return translate(lang, dropped === 1 ? 'infoReadyDroppedOne' : 'infoReadyDroppedMany', {
      n,
      d: dropped,
    });
  }
  return translate(lang, n === 1 ? 'infoReadyOne' : 'infoReadyMany', { n });
}

export function formatSavedInfo(
  lang: Lang,
  n: number,
  scrub: boolean,
  fail: number,
  drop: number,
): string {
  const reqWord = translate(lang, n === 1 ? 'reqWordOne' : 'reqWordMany');
  const scrubNote = scrub ? translate(lang, 'scrubNote') : '';
  const failNote = fail
    ? translate(lang, fail === 1 ? 'failNoteOne' : 'failNoteMany', { fail })
    : '';
  const dropNote = drop ? translate(lang, 'dropNote', { drop }) : '';
  return translate(lang, 'infoSaved', { n, reqWord, scrubNote, failNote, dropNote });
}
