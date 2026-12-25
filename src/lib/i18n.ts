import type { LangCode } from '../core/types';

export const LANG_STORAGE_KEY = 'youtubeManagerLang';

export const STRINGS: Record<LangCode, Record<string, string>> = {
  fa: {
    title: '🎬 YouTube Manager',
    import: '➕ افزودن',
    preview: '📝 پیش‌نمایش',
    archive: '📁 آرشیو',
    playlists: '📃 پلی‌لیست‌ها',
    channels: '📡 کانال‌ها',
    categoriesTab: '🗂️ دسته‌بندی‌ها',
    queue: '📺 صف',
    settings: '⚙️ تنظیمات',
    importTitle: 'وارد کردن لینک‌ها',
    extractBtn: '🔍 بررسی و تحلیل لینک‌ها',
    categories: 'دسته‌بندی‌ها',
    selAll: '✅ انتخاب همه (این صفحه)',
    selAllDone: '☑️ همه انتخاب شد',
    deselAll: '❌ لغو انتخاب',
    searchBtn: 'جستجو',
    searchAllTip: 'جستجوی سراسری در کل آرشیو، پیش‌نمایش، صف‌ها، کانال‌ها و پلی‌لیست‌ها (Ctrl+K)',
    empty: 'خالی',
  },
  en: {
    title: '🎬 YouTube Manager',
    import: '➕ Add',
    preview: '📝 Preview',
    archive: '📁 Archive',
    playlists: '📃 Playlists',
    channels: '📡 Channels',
    categoriesTab: '🗂️ Categories',
    queue: '📺 Queue',
    settings: '⚙️ Settings',
    importTitle: 'Import Links',
    extractBtn: '🔍 Analyze Links',
    categories: 'Categories',
    selAll: '✅ Select All (Page)',
    selAllDone: '☑️ All Selected',
    deselAll: '❌ Deselect',
    searchBtn: 'Search',
    searchAllTip: 'Global search across Archive, Preview, Queues, Channels & Playlists (Ctrl+K)',
    empty: 'Empty',
  },
};

export function loadSavedLang(): LangCode {
  try {
    return localStorage.getItem(LANG_STORAGE_KEY) === 'en' ? 'en' : 'fa';
  } catch {
    return 'fa';
  }
}

export function t(lang: LangCode, key: string): string {
  return STRINGS[lang]?.[key] || STRINGS.fa[key] || key;
}
