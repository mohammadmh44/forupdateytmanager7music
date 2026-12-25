import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { computeCategoryCounts } from '../core/filters';
import { extractTakeoutIds } from '../core/parsers';
import {
  collectFactoryResetKeys,
  computeDeletionTs,
  computeLibraryFingerprint,
  mergeLibraryStates,
  mergeTombstones,
  normalizeAppData,
  pruneDeletedItems,
  queueItemTsStr,
  reconcileGistSyncState,
  reorderListItem,
  safeReaddIso,
} from '../core/sync';
import type {
  AppData,
  ChannelItem,
  LangCode,
  PlaylistItem,
  SyncStateEntry,
  TabId,
  VideoItem,
  ViewMode,
  WatchQueue,
} from '../core/types';
import {
  decodeHtml,
  getVideoThumbUrl,
  isFallbackVideoTitle,
  previewCats,
  setPreviewCats,
  setVideoCats,
  stampCatsUpdated,
  stampItemUpdated,
  videoCats,
} from '../core/utils';
import {
  clearLocalFileSyncHandles,
  copyTextWithFallback,
  getOneDriveHandle,
  getServerNowMs,
  linkHistoryFile,
  linkOneDriveHandle,
  loadGistConfig,
  readLinkedHistory,
  saveGistConfig,
  syncWithGithubGist,
  syncWithOneDriveHandle,
} from '../lib/fileSync';
import { FirebaseCloudController, type CloudSyncStatus } from '../lib/firebase';
import { LANG_STORAGE_KEY, loadSavedLang } from '../lib/i18n';
import {
  checkGitHubOtaUpdate,
  clearOtaCache,
  downloadAndSaveOtaUpdate,
  loadOtaConfig,
} from '../lib/otaUpdater';
import { fetchPlaylistMeta, fetchVideosMetaSmart, isHttpOrigin } from '../lib/youtubeApi';

const STORAGE_DATA_KEY = 'youtubeManagerData';
const STORAGE_DARK_KEY = 'youtubeManagerDarkMode';
const STORAGE_CARD_SIZE_KEY = 'youtubeManagerCardSize';
const STORAGE_TAB_KEY = 'youtubeManagerActiveTab';
const STORAGE_VIEW_KEY = 'ymView';
const STORAGE_COLLAPSED_BATCHES = 'ymCollapsedBatches';
const STORAGE_FILTER_PINNED_KEY = 'ymFilterPinned';

const HISTORY_KEYS: Array<keyof AppData> = [
  'savedVideos',
  'categories',
  'categoryColors',
  'categoryIcons',
  'channelCategories',
  'channelCategoryColors',
  'channelCategoryIcons',
  'previewQueue',
  'queues',
  'playlists',
  'channels',
  'deletedLog',
];

function cloneHistorySlice(d: AppData): Partial<AppData> {
  const out: any = {};
  for (const k of HISTORY_KEYS) {
    out[k] = structuredClone(d[k]);
  }
  return out;
}

function loadInitialData(): AppData {
  try {
    const raw = localStorage.getItem(STORAGE_DATA_KEY);
    if (raw) return normalizeAppData(JSON.parse(raw));
  } catch {}
  return normalizeAppData({});
}

function loadInitialCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_COLLAPSED_BATCHES);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.map(String));
    }
  } catch {}
  return new Set();
}

function loadInitialViewMode(): ViewMode {
  try {
    const v = localStorage.getItem(STORAGE_VIEW_KEY);
    if (v === 'large' || v === 'small' || v === 'list') return v;
  } catch {}
  return 'large';
}

export type ActiveModal =
  | { type: 'none' }
  | { type: 'video-cats'; id: string; mode: 'saved' | 'preview' }
  | { type: 'video-queues'; id: string }
  | { type: 'channel-cats'; id: string }
  | { type: 'group-editor'; kind: 'video' | 'channel'; name: string }
  | { type: 'new-group'; kind: 'video' | 'channel'; onCreated?: (name: string) => void }
  | { type: 'direct-archive' }
  | { type: 'global-search'; initialQuery?: string }
  | { type: 'download'; videoId: string }
  | { type: 'copy-fallback'; text: string }
  | { type: 'factory-reset' }
  | { type: 'prompt'; title: string; defaultValue?: string; onConfirm: (val: string) => void };

export interface LibraryContextValue {
  appData: AppData;
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;
  openCategoryManagerInSettings: () => void;
  catMgrScrollTick: number;
  archiveCat: string;
  setArchiveCat: (cat: string) => void;
  archiveChannelFilter: string;
  setArchiveChannelFilter: (ch: string) => void;
  activeChannelCat: string;
  setActiveChannelCat: (cat: string) => void;
  catManagerScope: 'video' | 'channel';
  setCatManagerScope: (s: 'video' | 'channel') => void;
  viewMode: ViewMode;
  setViewMode: (m: ViewMode) => void;
  filterPinned: boolean;
  toggleFilterPinned: () => void;
  darkMode: boolean;
  toggleDarkMode: () => void;
  lang: LangCode;
  toggleLang: () => void;
  cardSize: number;
  setCardSize: (px: number) => void;
  stepCardSize: (delta: number) => void;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  selectedIds: Set<string>;
  toggleSelection: (id: string) => void;
  selectIds: (ids: string[]) => void;
  deselectIds: (ids: string[]) => void;
  deselectAll: () => void;
  collapsedBatches: Set<string>;
  toggleBatch: (batchKey: string) => void;
  modal: ActiveModal;
  closeModal: () => void;
  openModal: (m: ActiveModal) => void;
  toastMsg: { id: number; text: string; hasUndo: boolean } | null;
  toast: (text: string, allowUndo?: boolean) => void;
  dismissToast: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  savedMap: Map<string, VideoItem>;
  previewMap: Map<string, VideoItem>;
  queuedSet: Set<string>;
  categoryCounts: Map<string, number>;
  activeQueueObj: WatchQueue;
  colOf: (cat: string) => string;
  iconOf: (cat: string) => string;
  chColOf: (cat: string) => string;
  chIconOf: (cat: string) => string;
  mutate: (fn: (draft: AppData) => void, opts?: { pushHistory?: boolean; syncCloud?: boolean; immediateStorage?: boolean }) => void;
  replaceAppData: (next: AppData, opts?: { pushHistory?: boolean; syncCloud?: boolean }) => void;
  savePreviewVideo: (id: string) => void;
  savePreviewVideoWithCats: (id: string, cats: string[]) => void;
  trashVideo: (id: string, source: 'saved' | 'preview') => void;
  toggleWatch: (id: string) => void;
  setWatchProgress: (id: string, pct: number) => void;
  changePriority: (id: string, delta: number) => void;
  changeVideoPrimaryCategory: (id: string, cat: string) => void;
  setVideoCategoriesList: (id: string, mode: 'saved' | 'preview', cats: string[]) => void;
  addCategory: (kind: 'video' | 'channel', name: string, color?: string, icon?: string) => boolean;
  updateCategoryMeta: (
    kind: 'video' | 'channel',
    oldName: string,
    newName: string,
    color: string,
    icon: string,
    opts?: { silent?: boolean }
  ) => boolean;
  deleteCategories: (kind: 'video' | 'channel', names: string[]) => void;
  reorderCategories: (kind: 'video' | 'channel', fromIdx: number, toIdx: number) => void;
  bulkMoveCategory: (cat: string) => void;
  bulkAddCategory: (cat: string) => void;
  bulkSavePreviewToArchive: (cat?: string) => void;
  bulkDeleteVideos: () => void;
  bulkAddToQueue: (queueId: string) => void;
  bulkRemoveFromActiveQueue: () => void;
  bulkCopyLinks: () => Promise<void>;
  openSelectedTabs: () => void;
  setVideoQueuesList: (id: string, queueIds: string[]) => void;
  setActiveQueueId: (id: string) => void;
  createQueue: (name: string) => void;
  renameActiveQueue: (name: string) => void;
  deleteActiveQueue: () => void;
  removeFromActiveQueue: (index: number) => void;
  reorderActiveQueue: (fromIdx: number, toIdx: number) => void;
  findVideoAny: (id: string) => VideoItem | undefined;
  registerPlaylist: (id: string, fetched?: { title?: string; videos: Array<{ id: string }> }) => PlaylistItem;
  refreshMissingPlaylistsMeta: (force: boolean) => Promise<void>;
  parseAndApplyTakeoutHistory: (jsonText: string) => number;
  cloudStatus: CloudSyncStatus;
  syncStates: {
    firebase: SyncStateEntry;
    gist: SyncStateEntry;
    oneDrive: SyncStateEntry;
  };
  cloudSignIn: () => Promise<void>;
  cloudSignOut: () => Promise<void>;
  cloudSyncNow: (showToast?: boolean) => Promise<void>;
  gistStatusText: string;
  refreshGistUi: () => void;
  gistSyncNow: (showToast?: boolean, token?: string, gistId?: string) => Promise<void>;
  oneDriveStatusText: string;
  oneDriveConnected: boolean;
  linkOneDriveFile: () => Promise<void>;
  syncOneDriveNow: (ask?: boolean) => Promise<void>;
  linkHistory: () => Promise<void>;
  syncHistoryNow: (ask?: boolean) => Promise<void>;
  quickSyncAll: () => Promise<void>;
  syncingQuick: boolean;
  factoryReset: () => Promise<void>;
  globalSearchViewQuery: string | null;
  setGlobalSearchViewQuery: (q: string | null) => void;
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

export const LibraryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [appData, setAppData] = useState<AppData>(() => loadInitialData());
  const appDataRef = useRef<AppData>(appData);
  appDataRef.current = appData;

  const [activeTab, setActiveTabState] = useState<TabId>(() => {
    try {
      const s = localStorage.getItem(STORAGE_TAB_KEY);
      const valid: TabId[] = [
        'import',
        'preview',
        'archive',
        'playlists',
        'channels',
        'categories',
        'queue',
        'settings',
      ];
      return s && valid.includes(s as TabId) ? (s as TabId) : 'import';
    } catch {
      return 'import';
    }
  });
  const [catMgrScrollTick, setCatMgrScrollTick] = useState(0);

  const [archiveCat, setArchiveCat] = useState<string>('all');
  const [archiveChannelFilter, setArchiveChannelFilter] = useState<string>('all');
  const [activeChannelCat, setActiveChannelCat] = useState<string>('all');
  const [catManagerScope, setCatManagerScope] = useState<'video' | 'channel'>('video');
  const [viewMode, setViewModeState] = useState<ViewMode>(() => loadInitialViewMode());
  const [filterPinned, setFilterPinned] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_FILTER_PINNED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_DARK_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const [lang, setLang] = useState<LangCode>(() => loadSavedLang());
  const [cardSize, setCardSizeState] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem(STORAGE_CARD_SIZE_KEY));
      return Number.isFinite(n) && n >= 160 && n <= 400 ? n : 280;
    } catch {
      return 280;
    }
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [collapsedBatches, setCollapsedBatches] = useState<Set<string>>(() => loadInitialCollapsed());
  const [modal, setModal] = useState<ActiveModal>({ type: 'none' });
  const [toastMsg, setToastMsg] = useState<{ id: number; text: string; hasUndo: boolean } | null>(
    null
  );

  const historyUndoRef = useRef<Partial<AppData>[]>([]);
  const historyRedoRef = useRef<Partial<AppData>[]>([]);
  const [historyMeta, setHistoryMeta] = useState({ undo: 0, redo: 0 });

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const oneDriveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gistSyncInFlightRef = useRef(false);
  const gistSyncQueuedRef = useRef<{ showToast: boolean; tokOverride?: string; gidOverride?: string } | null>(null);
  const oneDriveSyncInFlightRef = useRef(false);
  const oneDriveSyncQueuedRef = useRef<{ ask: boolean } | null>(null);
  const mutationSeqRef = useRef(0);
  const cloudRef = useRef<FirebaseCloudController | null>(null);
  const playlistMetaBusyRef = useRef(false);
  const titleRepairAttemptedRef = useRef<Set<string>>(new Set());
  const tabInstanceIdRef = useRef(
    `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  );

  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>({
    state: 'offline',
    shortLabel: 'آفلاین',
    userText: 'وضعیت: وارد نشده (فقط ذخیره محلی در همین مرورگر)',
    metaText: '',
    signedIn: false,
  });
  const [gistState, setGistState] = useState<SyncStateEntry>({ state: 'offline', label: '' });
  const [gistStatusText, setGistStatusText] = useState('');
  const [oneDriveState, setOneDriveState] = useState<SyncStateEntry>({
    state: 'offline',
    label: '',
  });
  const [oneDriveStatusText, setOneDriveStatusText] = useState('');
  const [oneDriveConnected, setOneDriveConnected] = useState(false);
  const [syncingQuick, setSyncingQuick] = useState(false);
  const [globalSearchViewQuery, setGlobalSearchViewQuery] = useState<string | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useCallback((text: string, allowUndo = false) => {
    setToastMsg({ id: Date.now() + Math.random(), text, hasUndo: allowUndo });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 4200);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMsg(null);
  }, []);

  const notifyOtherTabs = useCallback(() => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel('ym_sync_bc');
        bc.postMessage({
          type: 'data-updated',
          sender: tabInstanceIdRef.current,
          ts: Date.now(),
        });
        bc.close();
      }
    } catch {}
  }, []);

  const flushLocalStorageNow = useCallback(
    (dataToSave?: AppData) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      try {
        localStorage.setItem(STORAGE_DATA_KEY, JSON.stringify(dataToSave || appDataRef.current));
        notifyOtherTabs();
      } catch {}
    },
    [notifyOtherTabs]
  );

  const scheduleLocalStorage = useCallback(
    (dataToSave: AppData) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        try {
          localStorage.setItem(STORAGE_DATA_KEY, JSON.stringify(dataToSave));
          notifyOtherTabs();
        } catch {}
        saveTimerRef.current = null;
      }, 150);
    },
    [notifyOtherTabs]
  );

  const refreshGistUi = useCallback(() => {
    const cfg = loadGistConfig();
    setGistStatusText(
      cfg.token
        ? cfg.gistId
          ? `✅ آماده همگام‌سازی با Gist: ${cfg.gistId}`
          : 'توکن ذخیره شده — بار اول «همگام‌سازی آنلاین با Gist» را بزنید تا Gist ساخته شود'
        : ''
    );
    if (cfg.token && cfg.gistId) {
      setGistState({
        state: 'connected',
        label: `همگام با GitHub Gist (${cfg.gistId.slice(0, 8)}...)`,
      });
    } else {
      setGistState({ state: 'offline', label: '' });
    }
  }, []);

  const gistSyncNow = useCallback(
    async (showToast = true, tokOverride?: string, gidOverride?: string) => {
      if (gistSyncInFlightRef.current) {
        gistSyncQueuedRef.current = { showToast, tokOverride, gidOverride };
        return;
      }
      gistSyncInFlightRef.current = true;
      try {
        const cfg = loadGistConfig();
        const tok = (tokOverride !== undefined ? tokOverride : cfg.token).trim();
        const gid = (gidOverride !== undefined ? gidOverride : cfg.gistId).trim();
        if (!tok) {
          setGistState({ state: 'offline', label: '' });
          if (showToast) toast('ابتدا GitHub Token را وارد کنید');
          return;
        }
        setGistState({ state: 'syncing', label: 'در حال همگام‌سازی با GitHub Gist...' });
        setGistStatusText('⏳ در حال همگام‌سازی با GitHub Gist...');
        const seqAtStart = mutationSeqRef.current;
        const res = await syncWithGithubGist(() => appDataRef.current, tok, gid, {
          getMutationSeq: () => mutationSeqRef.current,
          forceFull: showToast,
        });
        const mutatedDuringSync =
          Boolean(res.mutatedDuringPatch) || mutationSeqRef.current !== seqAtStart;
        if (res.mergedData) {
          const reconciled = mutatedDuringSync
            ? reconcileGistSyncState(appDataRef.current, res.mergedData, null, getServerNowMs()).merged
            : pruneDeletedItems(mergeTombstones(normalizeAppData(res.mergedData), appDataRef.current));
          const changedLocally =
            computeLibraryFingerprint(reconciled) !== computeLibraryFingerprint(appDataRef.current);
          if (changedLocally) {
            appDataRef.current = reconciled;
            setAppData(reconciled);
            flushLocalStorageNow(reconciled);
          }
        }
        if (mutatedDuringSync) {
          gistSyncQueuedRef.current = { showToast: false, tokOverride: tok, gidOverride: res.gistId };
        }
        const nowStr = new Date().toLocaleTimeString('fa-IR-u-nu-latn', {
          hour: '2-digit',
          minute: '2-digit',
        });
        setGistStatusText(`✅ همگام با Gist (${res.gistId}) در ساعت ${nowStr}`);
        setGistState({ state: 'connected', label: `همگام با GitHub Gist (${nowStr})` });
        if (showToast) toast('✅ همگام‌سازی آنلاین با GitHub Gist انجام شد');
      } catch (e: any) {
        setGistStatusText('❌ خطا در ارتباط با GitHub Gist: ' + (e?.message || e));
        setGistState({ state: 'offline', label: '' });
        if (showToast) toast('❌ خطا در همگام‌سازی Gist (توکن یا اینترنت را بررسی کنید)');
      } finally {
        gistSyncInFlightRef.current = false;
        const queued = gistSyncQueuedRef.current;
        if (queued) {
          gistSyncQueuedRef.current = null;
          setTimeout(() => {
            gistSyncNow(queued.showToast, queued.tokOverride, queued.gidOverride);
          }, 80);
        }
      }
    },
    [flushLocalStorageNow, toast]
  );

  const syncOneDriveNow = useCallback(
    async (ask = true) => {
      if (oneDriveSyncInFlightRef.current) {
        oneDriveSyncQueuedRef.current = { ask };
        return;
      }
      oneDriveSyncInFlightRef.current = true;
      try {
        const handle = await getOneDriveHandle();
        if (!handle) {
          setOneDriveConnected(false);
          setOneDriveState({ state: 'offline', label: '' });
          return;
        }
        setOneDriveConnected(true);
        setOneDriveState({ state: 'syncing', label: 'در حال همگام‌سازی با فایل OneDrive...' });
        const seqAtStart = mutationSeqRef.current;
        const res = await syncWithOneDriveHandle(() => appDataRef.current, ask);
        if (res.mergedData) {
          const mutatedDuringSync = mutationSeqRef.current !== seqAtStart;
          const reconciled = mutatedDuringSync
            ? pruneDeletedItems(mergeLibraryStates(appDataRef.current, res.mergedData))
            : pruneDeletedItems(mergeTombstones(normalizeAppData(res.mergedData), appDataRef.current));
          appDataRef.current = reconciled;
          setAppData(reconciled);
          flushLocalStorageNow(reconciled);
          if (mutatedDuringSync) {
            oneDriveSyncQueuedRef.current = { ask: false };
          }
        }
        const nowStr = new Date().toLocaleTimeString('fa-IR-u-nu-latn', {
          hour: '2-digit',
          minute: '2-digit',
        });
        setOneDriveStatusText(`✅ همگام با «${res.fileName}» (ساعت ${nowStr})`);
        setOneDriveState({
          state: 'connected',
          label: `همگام با فایل ${res.fileName} (${nowStr})`,
        });
        if (ask) toast('✅ فایل همگام‌سازی OneDrive به‌روز شد');
      } catch (e: any) {
        if (e?.message === 'NO_HANDLE' || e?.message === 'NO_PERM') {
          setOneDriveState({ state: 'offline', label: '' });
          return;
        }
        setOneDriveState({ state: 'offline', label: '' });
        if (ask) toast('خطا در همگام‌سازی فایل');
      } finally {
        oneDriveSyncInFlightRef.current = false;
        const queued = oneDriveSyncQueuedRef.current;
        if (queued) {
          oneDriveSyncQueuedRef.current = null;
          setTimeout(() => {
            syncOneDriveNow(queued.ask);
          }, 80);
        }
      }
    },
    [flushLocalStorageNow, toast]
  );

  const scheduleExternalSyncs = useCallback(
    (isDeletion = false) => {
      const cfg = loadGistConfig();
      if (cfg.auto && cfg.token && cfg.gistId) {
        if (gistTimerRef.current) clearTimeout(gistTimerRef.current);
        gistTimerRef.current = setTimeout(() => {
          gistTimerRef.current = null;
          gistSyncNow(false);
        }, isDeletion ? 50 : 450);
      }
      if (oneDriveTimerRef.current) clearTimeout(oneDriveTimerRef.current);
      oneDriveTimerRef.current = setTimeout(() => {
        oneDriveTimerRef.current = null;
        syncOneDriveNow(false);
      }, 350);
    },
    [gistSyncNow, syncOneDriveNow]
  );

  const commitNextData = useCallback(
    (
      next: AppData,
      opts?: { pushHistory?: boolean; syncCloud?: boolean; immediateStorage?: boolean }
    ) => {
      const pushHistory = opts?.pushHistory !== false;
      const syncCloud = opts?.syncCloud !== false;
      const prevDelCount = Object.keys(appDataRef.current.deletedLog || {}).length;
      const nextDelCount = Object.keys(next.deletedLog || {}).length;
      const isDeletion = nextDelCount > prevDelCount;
      const immediate = Boolean(opts?.immediateStorage) || nextDelCount !== prevDelCount;

      if (pushHistory) {
        historyUndoRef.current.push(cloneHistorySlice(appDataRef.current));
        if (historyUndoRef.current.length > 35) historyUndoRef.current.shift();
        historyRedoRef.current = [];
        setHistoryMeta({
          undo: historyUndoRef.current.length,
          redo: 0,
        });
      }
      mutationSeqRef.current++;
      appDataRef.current = next;
      setAppData(next);
      if (immediate) flushLocalStorageNow(next);
      else scheduleLocalStorage(next);
      if (syncCloud) {
        cloudRef.current?.scheduleSync();
        scheduleExternalSyncs(isDeletion);
      }
    },
    [flushLocalStorageNow, scheduleExternalSyncs, scheduleLocalStorage]
  );

  const mutate = useCallback(
    (
      fn: (draft: AppData) => void,
      opts?: { pushHistory?: boolean; syncCloud?: boolean; immediateStorage?: boolean }
    ) => {
      const draft = structuredClone(appDataRef.current);
      fn(draft);
      const norm = pruneDeletedItems(normalizeAppData(draft));
      commitNextData(norm, opts);
    },
    [commitNextData]
  );

  const replaceAppData = useCallback(
    (next: AppData, opts?: { pushHistory?: boolean; syncCloud?: boolean }) => {
      commitNextData(pruneDeletedItems(normalizeAppData(next)), {
        ...opts,
        immediateStorage: true,
      });
    },
    [commitNextData]
  );

  const undo = useCallback(() => {
    if (!historyUndoRef.current.length) return;
    const prevSlice = historyUndoRef.current.pop()!;
    historyRedoRef.current.push(cloneHistorySlice(appDataRef.current));
    const restored = normalizeAppData({
      ...appDataRef.current,
      ...prevSlice,
    });
    setHistoryMeta({
      undo: historyUndoRef.current.length,
      redo: historyRedoRef.current.length,
    });
    commitNextData(restored, { pushHistory: false, syncCloud: true });
    toast('بازگشت به قبل ↩️');
  }, [commitNextData, toast]);

  const redo = useCallback(() => {
    if (!historyRedoRef.current.length) return;
    const nextSlice = historyRedoRef.current.pop()!;
    historyUndoRef.current.push(cloneHistorySlice(appDataRef.current));
    const restored = normalizeAppData({
      ...appDataRef.current,
      ...nextSlice,
    });
    setHistoryMeta({
      undo: historyUndoRef.current.length,
      redo: historyRedoRef.current.length,
    });
    commitNextData(restored, { pushHistory: false, syncCloud: true });
    toast('انجام مجدد ↪️');
  }, [commitNextData, toast]);

  const parseAndApplyTakeoutHistory = useCallback(
    (jsonText: string): number => {
      try {
        const ids = extractTakeoutIds(jsonText);
        if (!ids.length) return 0;
        mutate(
          d => {
            for (const id of ids) d.watchProgress[id] = 100;
          },
          { pushHistory: false }
        );
        return ids.length;
      } catch {
        return 0;
      }
    },
    [mutate]
  );

  const refreshMissingPlaylistsMeta = useCallback(
    async (force: boolean) => {
      if (playlistMetaBusyRef.current) return;
      const targets = (appDataRef.current.playlists || []).filter(
        p => force || (!p.metaOk && (p.metaTry || 0) < 2)
      );
      if (!targets.length) {
        if (force) toast('پلی‌لیستی برای به‌روزرسانی نیست');
        return;
      }
      playlistMetaBusyRef.current = true;
      if (force) toast('⏳ در حال گرفتن نام و تصویر پلی‌لیست‌ها ...');
      let ok = 0;
      const updates = new Map<
        string,
        { title?: string; thumb?: string; count?: number | null; channel?: string; metaOk?: boolean; metaTry: number }
      >();
      await Promise.all(
        targets.map(async p => {
          const nextTry = (p.metaTry || 0) + 1;
          const m = await fetchPlaylistMeta(p.id);
          if (m) {
            updates.set(p.id, {
              title: m.title && !p.titleEdited ? m.title : undefined,
              thumb: m.thumb || undefined,
              count: m.count !== undefined ? m.count : undefined,
              channel: m.channel || undefined,
              metaOk: true,
              metaTry: nextTry,
            });
            ok++;
          } else {
            updates.set(p.id, { metaTry: nextTry });
          }
        })
      );
      playlistMetaBusyRef.current = false;
      mutate(
        d => {
          d.playlists.forEach(p => {
            const u = updates.get(p.id);
            if (!u) return;
            p.metaTry = u.metaTry;
            if (u.title) p.title = u.title;
            if (u.thumb) p.thumb = u.thumb;
            if (u.count !== undefined) p.count = u.count;
            if (u.channel) p.channel = u.channel;
            if (u.metaOk) p.metaOk = true;
          });
        },
        { pushHistory: false }
      );
      if (force) {
        toast(
          ok
            ? `✅ اطلاعات ${ok} پلی‌لیست آمد`
            : 'نام/تصویر گرفته نشد؛ در تنظیمات کلید YouTube API بگذار یا با ✏️ دستی تغییر بده'
        );
      }
    },
    [mutate, toast]
  );

  // Sync theme, lang, cardSize, selecting-mode to documentElement & body
  useEffect(() => {
    document.documentElement.classList.toggle('light-mode', !darkMode);
    document.body.classList.toggle('light-mode', !darkMode);
    try {
      localStorage.setItem(STORAGE_DARK_KEY, String(darkMode));
    } catch {}
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'en' ? 'ltr' : 'rtl';
    document.body.dir = lang === 'en' ? 'ltr' : 'rtl';
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {}
  }, [lang]);

  useEffect(() => {
    document.documentElement.style.setProperty('--card-min-width', `${cardSize}px`);
    try {
      localStorage.setItem(STORAGE_CARD_SIZE_KEY, String(cardSize));
    } catch {}
  }, [cardSize]);

  useEffect(() => {
    document.body.classList.toggle('selecting-mode', selectedIds.size > 0);
  }, [selectedIds.size]);

  useEffect(() => {
    const onUnload = () => {
      if (saveTimerRef.current) flushLocalStorageNow();
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
    };
  }, [flushLocalStorageNow]);

  // Init Firebase Cloud Sync + OneDrive + Gist + Background History Sync
  useEffect(() => {
    const ctrl = new FirebaseCloudController(
      () => appDataRef.current,
      cloudData => {
        appDataRef.current = cloudData;
        setAppData(cloudData);
        scheduleLocalStorage(cloudData);
      },
      st => setCloudStatus(st),
      msg => toast(msg)
    );
    cloudRef.current = ctrl;
    ctrl.start();
    refreshGistUi();
    getOneDriveHandle().then(h => {
      if (h) {
        setOneDriveConnected(true);
        setOneDriveStatusText(`☁️ متصل به فایل: ${h.name || 'OneDrive Sync JSON'}`);
        setOneDriveState({ state: 'connected', label: `همگام با فایل ${h.name || 'OneDrive'}` });
      }
    });

    const bgTimer = setTimeout(() => {
      readLinkedHistory(false).then(txt => {
        if (txt) parseAndApplyTakeoutHistory(txt);
      });
      if (appDataRef.current.playlists.some(p => !p.metaOk)) {
        refreshMissingPlaylistsMeta(false);
      }
      const gistCfg = loadGistConfig();
      if (gistCfg.auto && gistCfg.token && gistCfg.gistId) {
        gistSyncNow(false);
      }
      const otaCfg = loadOtaConfig();
      if (otaCfg.autoCheck && otaCfg.repo.trim()) {
        checkGitHubOtaUpdate({
          repo: otaCfg.repo,
          branch: otaCfg.branch,
          token: otaCfg.token,
        })
          .then(res => {
            if (!res.updateAvailable) return;
            if (res.hasPrebuiltHtml) {
              return downloadAndSaveOtaUpdate({
                repo: otaCfg.repo,
                branch: otaCfg.branch,
                token: otaCfg.token,
              }).then(() => {
                toast('🆕 نسخه جدید دریافت و ذخیره شد — در باز شدن بعدی یا با ریلود فعال می‌شود');
              });
            }
            toast('🆕 نسخه جدید در GitHub پیدا شد — از تب تنظیمات بررسی کنید');
          })
          .catch(() => {});
      }
    }, 300);

    return () => {
      clearTimeout(bgTimer);
      ctrl.dispose();
    };
  }, [
    gistSyncNow,
    parseAndApplyTakeoutHistory,
    refreshGistUi,
    refreshMissingPlaylistsMeta,
    scheduleLocalStorage,
    toast,
  ]);

  useEffect(() => {
    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel('ym_sync_bc');
        bc.onmessage = ev => {
          if (ev?.data?.sender && ev.data.sender === tabInstanceIdRef.current) return;
          if (ev?.data?.type === 'factory-reset') {
            const fresh = normalizeAppData({});
            appDataRef.current = fresh;
            setAppData(fresh);
            setActiveTabState('import');
            setArchiveCat('all');
            setArchiveChannelFilter('all');
            setActiveChannelCat('all');
            setCatManagerScope('video');
            setViewModeState('large');
            setFilterPinned(false);
            setDarkMode(true);
            setLang('fa');
            setCardSizeState(280);
            setSelectedIds(new Set());
            setCollapsedBatches(new Set());
            setGlobalSearchViewQuery(null);
            setModal({ type: 'none' });
            refreshGistUi();
            setOneDriveConnected(false);
            setOneDriveStatusText('');
            setOneDriveState({ state: 'offline', label: '' });
            return;
          }
          if (ev?.data?.type === 'data-updated' && ev.data.sender) {
            try {
              const raw = localStorage.getItem(STORAGE_DATA_KEY);
              if (raw) {
                const incoming = pruneDeletedItems(normalizeAppData(JSON.parse(raw)));
                appDataRef.current = incoming;
                setAppData(incoming);
              }
            } catch {}
          }
        };
      }
    } catch {}

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_DATA_KEY && e.newValue) {
        try {
          const incoming = pruneDeletedItems(normalizeAppData(JSON.parse(e.newValue)));
          appDataRef.current = incoming;
          setAppData(incoming);
        } catch {}
      }
    };

    const pullOnWake = () => {
      const cfg = loadGistConfig();
      if (document.visibilityState === 'hidden') {
        if (gistTimerRef.current && cfg.auto && cfg.token && cfg.gistId) {
          clearTimeout(gistTimerRef.current);
          gistTimerRef.current = null;
          gistSyncNow(false);
        }
        return;
      }
      cloudRef.current?.pullLatestFromCloud();
      if (cfg.auto && cfg.token && cfg.gistId) {
        gistSyncNow(false);
      }
    };

    const flushPendingGistOnHide = () => {
      if (gistTimerRef.current) {
        const cfg = loadGistConfig();
        if (cfg.auto && cfg.token && cfg.gistId) {
          clearTimeout(gistTimerRef.current);
          gistTimerRef.current = null;
          gistSyncNow(false);
        }
      }
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', pullOnWake);
    window.addEventListener('pagehide', flushPendingGistOnHide);
    document.addEventListener('visibilitychange', pullOnWake);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        const cfg = loadGistConfig();
        if (cfg.auto && cfg.token && cfg.gistId) gistSyncNow(false);
      }
    }, 10000);

    return () => {
      try { bc?.close(); } catch {}
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', pullOnWake);
      window.removeEventListener('pagehide', flushPendingGistOnHide);
      document.removeEventListener('visibilitychange', pullOnWake);
      clearInterval(interval);
    };
  }, [gistSyncNow]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'TEXTAREA' ||
          (target.tagName === 'INPUT' &&
            /^(text|search|number|url|password|)$/i.test((target as HTMLInputElement).type || '')) ||
          target.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyK') {
        e.preventDefault();
        setModal({ type: 'global-search' });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing) {
        if (e.code === 'KeyZ') {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
          return;
        }
        if (e.code === 'KeyY') {
          e.preventDefault();
          redo();
          return;
        }
      }
      if (e.key === 'Escape') {
        if (modal.type !== 'none') {
          e.stopPropagation();
          setModal({ type: 'none' });
          return;
        }
        if (sidebarOpen) {
          setSidebarOpen(false);
          return;
        }
        if (selectedIds.size > 0) {
          setSelectedIds(new Set());
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [modal.type, redo, selectedIds.size, sidebarOpen, undo]);

  const setActiveTab = useCallback((tab: TabId) => {
    setActiveTabState(tab);
    setSelectedIds(new Set());
    try {
      localStorage.setItem(STORAGE_TAB_KEY, tab);
    } catch {}
  }, []);

  const openCategoryManagerInSettings = useCallback(() => {
    setActiveTab('categories');
    setSidebarOpen(false);
    setCatMgrScrollTick(n => n + 1);
  }, [setActiveTab]);

  const setViewMode = useCallback((m: ViewMode) => {
    setViewModeState(m);
    try {
      localStorage.setItem(STORAGE_VIEW_KEY, m);
    } catch {}
  }, []);

  const toggleFilterPinned = useCallback(() => {
    setFilterPinned(prev => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_FILTER_PINNED_KEY, String(next));
      } catch {}
      return next;
    });
  }, []);

  const toggleDarkMode = useCallback(() => setDarkMode(d => !d), []);
  const toggleLang = useCallback(() => setLang(l => (l === 'fa' ? 'en' : 'fa')), []);
  const setCardSize = useCallback((px: number) => {
    const clamped = Math.max(160, Math.min(400, Math.round(px)));
    setCardSizeState(clamped);
  }, []);
  const stepCardSize = useCallback((delta: number) => {
    setCardSizeState(prev => Math.max(160, Math.min(400, prev + delta)));
  }, []);

  const toggleSelection = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectIds = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  }, []);

  const deselectIds = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
  }, []);

  const deselectAll = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const toggleBatch = useCallback((batchKey: string) => {
    setCollapsedBatches(prev => {
      const next = new Set(prev);
      if (next.has(batchKey)) next.delete(batchKey);
      else next.add(batchKey);
      try {
        localStorage.setItem(STORAGE_COLLAPSED_BATCHES, JSON.stringify([...next]));
      } catch {}
      return next;
    });
  }, []);

  const closeModal = useCallback(() => setModal({ type: 'none' }), []);
  const openModal = useCallback((m: ActiveModal) => setModal(m), []);

  const savedMap = useMemo(() => {
    const m = new Map<string, VideoItem>();
    for (const v of appData.savedVideos) m.set(v.id, v);
    return m;
  }, [appData.savedVideos]);

  const previewMap = useMemo(() => {
    const m = new Map<string, VideoItem>();
    for (const v of appData.previewQueue) m.set(v.id, v);
    return m;
  }, [appData.previewQueue]);

  const queuedSet = useMemo(() => {
    const s = new Set<string>();
    for (const q of appData.queues) {
      for (const it of q.items) s.add(it.id);
    }
    return s;
  }, [appData.queues]);

  const categoryCounts = useMemo(
    () => computeCategoryCounts(appData.savedVideos),
    [appData.savedVideos]
  );

  const activeQueueObj = useMemo(
    () => appData.queues.find(q => q.id === appData.activeQueue) || appData.queues[0],
    [appData.queues, appData.activeQueue]
  );

  const colOf = useCallback(
    (cat: string) => appData.categoryColors?.[cat] || '#555555',
    [appData.categoryColors]
  );
  const iconOf = useCallback(
    (cat: string) => appData.categoryIcons?.[cat] || '📁',
    [appData.categoryIcons]
  );
  const chColOf = useCallback(
    (cat: string) => appData.channelCategoryColors?.[cat] || '#555555',
    [appData.channelCategoryColors]
  );
  const chIconOf = useCallback(
    (cat: string) => appData.channelCategoryIcons?.[cat] || '📡',
    [appData.channelCategoryIcons]
  );

  const findVideoAny = useCallback(
    (id: string): VideoItem | undefined => {
      const s = savedMap.get(id);
      if (s) return s;
      const p = previewMap.get(id);
      if (p) return p;
      for (const q of appData.queues) {
        const hit = q.items.find(x => x.id === id);
        if (hit) return hit;
      }
      return undefined;
    },
    [appData.queues, previewMap, savedMap]
  );

  const savePreviewVideo = useCallback(
    (id: string) => {
      const nowMs = getServerNowMs();
      mutate(d => {
        const idx = d.previewQueue.findIndex(v => v.id === id);
        if (idx === -1) return;
        const pv = d.previewQueue[idx];
        const cats = previewCats(pv, d.lastCategory || 'عمومی');
        for (const c of cats) {
          if (!d.categories.includes(c)) d.categories.push(c);
        }
        d.lastCategory = cats[0] || 'عمومی';
        const prevDel = Math.max(d.deletedLog['v:' + id] || 0, d.deletedLog['pv:' + id] || 0);
        const readdIso = safeReaddIso(prevDel, 0, nowMs);
        delete d.deletedLog['v:' + id];
        delete d.deletedLog['pv:' + id];
        const exIdx = d.savedVideos.findIndex(v => v.id === id);
        if (exIdx >= 0) {
          const ex = d.savedVideos[exIdx];
          setVideoCats(ex, cats);
          stampCatsUpdated(ex, nowMs);
          ex.addedAt = readdIso;
          if (!ex.channel && pv.channel) ex.channel = pv.channel;
          if (!ex.channelUrl && pv.channelUrl) ex.channelUrl = pv.channelUrl;
          if (typeof pv.viewCount === 'number' && typeof ex.viewCount !== 'number') {
            ex.viewCount = pv.viewCount;
          }
        } else {
          const nv: VideoItem = {
            ...pv,
            thumbnail: pv.thumbnail || getVideoThumbUrl(id, 'mq'),
            addedAt: readdIso,
          };
          setVideoCats(nv, cats);
          stampCatsUpdated(nv, nowMs);
          d.savedVideos.push(nv);
        }
        d.previewQueue.splice(idx, 1);
      });
      setSelectedIds(prev => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      toast('✅ ویدیو در آرشیو ذخیره شد', true);
    },
    [mutate, toast]
  );

  const savePreviewVideoWithCats = useCallback(
    (id: string, rawCats: string[]) => {
      const cleanCats = [...new Set((rawCats || []).map(c => c.trim()).filter(Boolean))];
      let chosenLabel = cleanCats[0] || appDataRef.current.lastCategory || 'عمومی';
      const nowMs = getServerNowMs();
      mutate(d => {
        const idx = d.previewQueue.findIndex(v => v.id === id);
        const cats = cleanCats.length ? cleanCats : [d.lastCategory || 'عمومی'];
        chosenLabel = cats[0];
        for (const c of cats) {
          if (!d.categories.includes(c)) d.categories.push(c);
        }
        d.lastCategory = cats[0] || 'عمومی';
        const prevDel = Math.max(d.deletedLog['v:' + id] || 0, d.deletedLog['pv:' + id] || 0);
        const readdIso = safeReaddIso(prevDel, 0, nowMs);
        delete d.deletedLog['v:' + id];
        delete d.deletedLog['pv:' + id];

        const pv = idx >= 0 ? d.previewQueue[idx] : undefined;
        const exIdx = d.savedVideos.findIndex(v => v.id === id);
        if (exIdx >= 0) {
          const ex = d.savedVideos[exIdx];
          setVideoCats(ex, cats);
          stampCatsUpdated(ex, nowMs);
          ex.addedAt = readdIso;
          if (pv) {
            if (!ex.channel && pv.channel) ex.channel = pv.channel;
            if (!ex.channelUrl && pv.channelUrl) ex.channelUrl = pv.channelUrl;
            if (typeof pv.viewCount === 'number' && typeof ex.viewCount !== 'number') {
              ex.viewCount = pv.viewCount;
            }
          }
        } else if (pv) {
          const nv: VideoItem = {
            ...pv,
            thumbnail: pv.thumbnail || getVideoThumbUrl(id, 'mq'),
            addedAt: readdIso,
          };
          setVideoCats(nv, cats);
          stampCatsUpdated(nv, nowMs);
          d.savedVideos.push(nv);
        }
        if (idx >= 0) d.previewQueue.splice(idx, 1);
      }, { immediateStorage: true });
      setSelectedIds(prev => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      toast(`✅ به «${chosenLabel}» اضافه و از پیش‌نمایش پاک شد`, true);
    },
    [mutate, toast]
  );

  const trashVideo = useCallback(
    (id: string, source: 'saved' | 'preview') => {
      const nowMs = getServerNowMs();
      mutate(
        d => {
          if (source === 'preview') {
            const pv = d.previewQueue.find(v => v.id === id);
            d.deletedLog['pv:' + id] = computeDeletionTs(pv, d.deletedLog['pv:' + id], nowMs);
            d.previewQueue = d.previewQueue.filter(v => v.id !== id);
          } else {
            const sv = d.savedVideos.find(v => v.id === id);
            const pv = d.previewQueue.find(v => v.id === id);
            d.deletedLog['v:' + id] = Math.max(
              computeDeletionTs(sv, d.deletedLog['v:' + id], nowMs),
              pv ? computeDeletionTs(pv, 0, nowMs) : 0
            );
            d.savedVideos = d.savedVideos.filter(v => v.id !== id);
            d.previewQueue = d.previewQueue.filter(v => v.id !== id);
            for (const q of d.queues) {
              for (const x of q.items) {
                if (x.id === id) {
                  const qiKey = 'qi:' + q.id + ':' + id;
                  d.deletedLog[qiKey] = computeDeletionTs({ addedAt: queueItemTsStr(x) }, d.deletedLog[qiKey], nowMs);
                }
              }
              q.items = q.items.filter(x => x.id !== id);
            }
          }
        },
        { immediateStorage: true }
      );
      setSelectedIds(prev => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      toast(source === 'preview' ? 'از پیش‌نمایش حذف شد' : 'از آرشیو حذف شد', true);
    },
    [mutate, toast]
  );

  const toggleWatch = useCallback(
    (id: string) => {
      mutate(
        d => {
          d.watchProgress[id] = d.watchProgress[id] === 100 ? 0 : 100;
        },
        { pushHistory: false }
      );
    },
    [mutate]
  );

  const setWatchProgress = useCallback(
    (id: string, pct: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      mutate(
        d => {
          d.watchProgress[id] = clamped;
        },
        { pushHistory: false }
      );
    },
    [mutate]
  );

  const changePriority = useCallback(
    (id: string, delta: number) => {
      const nowMs = getServerNowMs();
      mutate(d => {
        for (const v of d.savedVideos) {
          if (v.id === id) {
            v.priority = (v.priority || 0) + delta;
            stampItemUpdated(v, nowMs);
          }
        }
        for (const v of d.previewQueue) {
          if (v.id === id) {
            v.priority = (v.priority || 0) + delta;
            stampItemUpdated(v, nowMs);
          }
        }
        for (const q of d.queues) {
          for (const v of q.items) {
            if (v.id === id) {
              v.priority = (v.priority || 0) + delta;
              stampItemUpdated(v, nowMs);
            }
          }
        }
      });
    },
    [mutate]
  );

  const changeVideoPrimaryCategory = useCallback(
    (id: string, cat: string) => {
      if (!cat) return;
      const nowMs = getServerNowMs();
      mutate(d => {
        if (!d.categories.includes(cat)) d.categories.push(cat);
        d.lastCategory = cat;
        const sv = d.savedVideos.find(v => v.id === id);
        if (sv) {
          setVideoCats(sv, [cat]);
          stampCatsUpdated(sv, nowMs);
        }
        const pv = d.previewQueue.find(v => v.id === id);
        if (pv) {
          setPreviewCats(pv, [cat], d.categories);
          stampCatsUpdated(pv, nowMs);
        }
      });
      toast(`به گروه «${cat}» منتقل شد`, true);
    },
    [mutate, toast]
  );

  const setVideoCategoriesList = useCallback(
    (id: string, mode: 'saved' | 'preview', cats: string[]) => {
      const nowMs = getServerNowMs();
      mutate(d => {
        if (mode === 'saved') {
          const sv = d.savedVideos.find(v => v.id === id);
          if (sv) {
            setVideoCats(sv, cats);
            stampCatsUpdated(sv, nowMs);
            d.lastCategory = videoCats(sv)[0];
          }
        } else {
          const pv = d.previewQueue.find(v => v.id === id);
          if (pv) {
            const final = setPreviewCats(pv, cats, d.categories);
            stampCatsUpdated(pv, nowMs);
            d.lastCategory = final[0];
          }
        }
      });
    },
    [mutate]
  );

  const addCategory = useCallback(
    (kind: 'video' | 'channel', name: string, color?: string, icon?: string): boolean => {
      const clean = name.trim();
      if (!clean) return false;
      const existingList =
        kind === 'video' ? appDataRef.current.categories : appDataRef.current.channelCategories;
      if (existingList.includes(clean)) {
        toast('این نام از قبل وجود دارد');
        return false;
      }
      mutate(d => {
        if (kind === 'video') {
          d.categories.push(clean);
          d.categoryColors[clean] = color || '#555555';
          d.categoryIcons[clean] = icon || '📁';
          d.lastCategory = clean;
        } else {
          d.channelCategories.push(clean);
          d.channelCategoryColors[clean] = color || '#555555';
          d.channelCategoryIcons[clean] = icon || '📡';
          d.lastChannelCategory = clean;
        }
      });
      return true;
    },
    [mutate, toast]
  );

  const updateCategoryMeta = useCallback(
    (
      kind: 'video' | 'channel',
      oldName: string,
      newName: string,
      color: string,
      icon: string,
      opts?: { silent?: boolean }
    ): boolean => {
      const cleanNew = newName.trim();
      if (!cleanNew) return false;
      const list =
        kind === 'video' ? appDataRef.current.categories : appDataRef.current.channelCategories;
      if (oldName === 'عمومی' && cleanNew !== 'عمومی') {
        toast('نام گروه پیش‌فرض «عمومی» قابل تغییر نیست');
        return false;
      }
      if (cleanNew !== oldName && list.includes(cleanNew)) {
        toast('گروه با این نام از قبل وجود دارد');
        return false;
      }
      const nowMs = getServerNowMs();
      mutate(d => {
        if (kind === 'video') {
          if (cleanNew !== oldName) {
            d.categories = d.categories.map(c => (c === oldName ? cleanNew : c));
            delete d.categoryColors[oldName];
            delete d.categoryIcons[oldName];
            for (const v of d.savedVideos) {
              if (videoCats(v).includes(oldName)) {
                setVideoCats(
                  v,
                  videoCats(v).map(c => (c === oldName ? cleanNew : c))
                );
                stampCatsUpdated(v, nowMs);
              }
            }
            for (const pv of d.previewQueue) {
              if (Array.isArray(pv.categories) && pv.categories.includes(oldName)) {
                setPreviewCats(
                  pv,
                  pv.categories.map(c => (c === oldName ? cleanNew : c)),
                  d.categories
                );
                stampCatsUpdated(pv, nowMs);
              } else if (pv.category === oldName) {
                pv.category = cleanNew;
                stampCatsUpdated(pv, nowMs);
              }
            }
            if (d.lastCategory === oldName) d.lastCategory = cleanNew;
          }
          d.categoryColors[cleanNew] = color;
          d.categoryIcons[cleanNew] = icon || '📁';
        } else {
          if (cleanNew !== oldName) {
            d.channelCategories = d.channelCategories.map(c => (c === oldName ? cleanNew : c));
            delete d.channelCategoryColors[oldName];
            delete d.channelCategoryIcons[oldName];
            for (const ch of d.channels) {
              if (videoCats(ch).includes(oldName)) {
                setVideoCats(
                  ch,
                  videoCats(ch).map(c => (c === oldName ? cleanNew : c))
                );
                stampCatsUpdated(ch, nowMs);
              }
            }
            if (d.lastChannelCategory === oldName) d.lastChannelCategory = cleanNew;
          }
          d.channelCategoryColors[cleanNew] = color;
          d.channelCategoryIcons[cleanNew] = icon || '📡';
        }
      });
      if (kind === 'video' && archiveCat === oldName && cleanNew !== oldName) {
        setArchiveCat(cleanNew);
      }
      if (kind === 'channel' && activeChannelCat === oldName && cleanNew !== oldName) {
        setActiveChannelCat(cleanNew);
      }
      if (!opts?.silent) toast('✅ دسته‌بندی ویرایش شد', true);
      return true;
    },
    [activeChannelCat, archiveCat, mutate, toast]
  );

  const deleteCategories = useCallback(
    (kind: 'video' | 'channel', names: string[]) => {
      const toRemove = names.filter(n => n !== 'عمومی');
      if (!toRemove.length) {
        toast('گروه «عمومی» قابل حذف نیست');
        return;
      }
      const rmSet = new Set(toRemove);
      const nowMs = getServerNowMs();
      mutate(d => {
        if (kind === 'video') {
          d.categories = d.categories.filter(c => !rmSet.has(c));
          for (const c of toRemove) {
            delete d.categoryColors[c];
            delete d.categoryIcons[c];
          }
          for (const v of d.savedVideos) {
            if (videoCats(v).some(c => rmSet.has(c))) {
              const kept = videoCats(v).filter(c => !rmSet.has(c));
              setVideoCats(v, kept.length ? kept : ['عمومی']);
              stampCatsUpdated(v, nowMs);
            }
          }
          for (const pv of d.previewQueue) {
            if (previewCats(pv).some(c => rmSet.has(c))) {
              const kept = previewCats(pv).filter(c => !rmSet.has(c));
              setPreviewCats(pv, kept.length ? kept : ['عمومی'], d.categories);
              stampCatsUpdated(pv, nowMs);
            }
          }
          if (rmSet.has(d.lastCategory)) d.lastCategory = 'عمومی';
        } else {
          d.channelCategories = d.channelCategories.filter(c => !rmSet.has(c));
          for (const c of toRemove) {
            delete d.channelCategoryColors[c];
            delete d.channelCategoryIcons[c];
          }
          for (const ch of d.channels) {
            if (videoCats(ch).some(c => rmSet.has(c))) {
              const kept = videoCats(ch).filter(c => !rmSet.has(c));
              setVideoCats(ch, kept.length ? kept : ['عمومی']);
              stampCatsUpdated(ch, nowMs);
            }
          }
          if (rmSet.has(d.lastChannelCategory)) d.lastChannelCategory = 'عمومی';
        }
      });
      if (kind === 'video' && rmSet.has(archiveCat)) setArchiveCat('all');
      if (kind === 'channel' && rmSet.has(activeChannelCat)) setActiveChannelCat('all');
      toast(`${toRemove.length} دسته حذف شد`, true);
    },
    [activeChannelCat, archiveCat, mutate, toast]
  );

  const reorderCategories = useCallback(
    (kind: 'video' | 'channel', fromIdx: number, toIdx: number) => {
      if (fromIdx === toIdx) return;
      mutate(d => {
        if (kind === 'video') {
          d.categories = reorderListItem(d.categories, fromIdx, toIdx);
        } else {
          d.channelCategories = reorderListItem(d.channelCategories, fromIdx, toIdx);
        }
      });
    },
    [mutate]
  );

  // Restored App 1: distinct bulk Move (replace groups) vs bulk Add (append group)
  const bulkCatAction = useCallback(
    (cat: string, mode: 'move' | 'add') => {
      const targetCat = cat.trim();
      if (!targetCat || !selectedIds.size) return;
      const ids = new Set(selectedIds);
      let count = 0;
      const nowMs = getServerNowMs();
      mutate(d => {
        if (!d.categories.includes(targetCat)) d.categories.push(targetCat);
        d.lastCategory = targetCat;
        const remainPv: VideoItem[] = [];
        for (const pv of d.previewQueue) {
          if (!ids.has(pv.id)) {
            remainPv.push(pv);
            continue;
          }
          const prevDel = Math.max(d.deletedLog['v:' + pv.id] || 0, d.deletedLog['pv:' + pv.id] || 0);
          const itemIso = safeReaddIso(prevDel, 0, nowMs);
          delete d.deletedLog['v:' + pv.id];
          delete d.deletedLog['pv:' + pv.id];
          const exSv = d.savedVideos.find(v => v.id === pv.id);
          if (exSv) {
            setVideoCats(exSv, mode === 'add' ? [...videoCats(exSv), targetCat] : [targetCat]);
            stampCatsUpdated(exSv, nowMs);
            exSv.addedAt = itemIso;
          } else {
            const nv: VideoItem = {
              ...pv,
              thumbnail: pv.thumbnail || getVideoThumbUrl(pv.id, 'mq'),
              addedAt: itemIso,
            };
            const baseCats = mode === 'add' ? [...previewCats(pv, targetCat), targetCat] : [targetCat];
            setVideoCats(nv, baseCats);
            stampCatsUpdated(nv, nowMs);
            d.savedVideos.push(nv);
          }
          count++;
        }
        d.previewQueue = remainPv;
        for (const sv of d.savedVideos) {
          if (!ids.has(sv.id)) continue;
          if (!d.previewQueue.some(x => x.id === sv.id)) {
            const prevDel = d.deletedLog['v:' + sv.id] || 0;
            if (prevDel) {
              sv.addedAt = safeReaddIso(prevDel, 0, nowMs);
              delete d.deletedLog['v:' + sv.id];
            }
            setVideoCats(sv, mode === 'add' ? [...videoCats(sv), targetCat] : [targetCat]);
            stampCatsUpdated(sv, nowMs);
            count++;
          }
        }
      });
      setSelectedIds(new Set());
      toast(
        mode === 'add'
          ? `${count} ویدیو به «${targetCat}» اضافه شد`
          : `${count} ویدیو به «${targetCat}» منتقل شد`,
        true
      );
    },
    [mutate, selectedIds, toast]
  );

  const bulkMoveCategory = useCallback(
    (cat: string) => bulkCatAction(cat, 'move'),
    [bulkCatAction]
  );

  const bulkAddCategory = useCallback(
    (cat: string) => bulkCatAction(cat, 'add'),
    [bulkCatAction]
  );

  const bulkSavePreviewToArchive = useCallback(
    (cat?: string) => {
      if (!selectedIds.size) return;
      const ids = new Set(selectedIds);
      const fallback = (cat || appDataRef.current.lastCategory || 'عمومی').trim() || 'عمومی';
      let count = 0;
      const nowMs = getServerNowMs();
      mutate(d => {
        const remain: VideoItem[] = [];
        for (const pv of d.previewQueue) {
          if (!ids.has(pv.id)) {
            remain.push(pv);
            continue;
          }
          const prevDel = Math.max(d.deletedLog['v:' + pv.id] || 0, d.deletedLog['pv:' + pv.id] || 0);
          const itemIso = safeReaddIso(prevDel, 0, nowMs);
          delete d.deletedLog['v:' + pv.id];
          delete d.deletedLog['pv:' + pv.id];
          const cats = previewCats(pv, fallback);
          for (const c of cats) {
            if (!d.categories.includes(c)) d.categories.push(c);
          }
          d.lastCategory = cats[0] || fallback;
          const exIdx = d.savedVideos.findIndex(v => v.id === pv.id);
          if (exIdx >= 0) {
            const ex = d.savedVideos[exIdx];
            setVideoCats(ex, [...videoCats(ex), ...cats]);
            stampCatsUpdated(ex, nowMs);
            ex.addedAt = itemIso;
          } else {
            const nv: VideoItem = {
              ...pv,
              thumbnail: pv.thumbnail || getVideoThumbUrl(pv.id, 'mq'),
              addedAt: itemIso,
            };
            setVideoCats(nv, cats);
            stampCatsUpdated(nv, nowMs);
            d.savedVideos.push(nv);
          }
          count++;
        }
        d.previewQueue = remain;
      });
      setSelectedIds(new Set());
      toast(`✅ ${count} ویدیو در آرشیو ذخیره شد`, true);
    },
    [mutate, selectedIds, toast]
  );

  const bulkDeleteVideos = useCallback(() => {
    if (!selectedIds.size) return;
    const ids = new Set(selectedIds);
    const nowMs = getServerNowMs();
    mutate(
      d => {
        for (const id of ids) {
          const sv = d.savedVideos.find(v => v.id === id);
          if (sv) d.deletedLog['v:' + id] = computeDeletionTs(sv, d.deletedLog['v:' + id], nowMs);
          const pv = d.previewQueue.find(v => v.id === id);
          if (pv) d.deletedLog['pv:' + id] = computeDeletionTs(pv, d.deletedLog['pv:' + id], nowMs);
        }
        d.savedVideos = d.savedVideos.filter(v => !ids.has(v.id));
        d.previewQueue = d.previewQueue.filter(v => !ids.has(v.id));
        for (const q of d.queues) {
          for (const x of q.items) {
            if (ids.has(x.id)) {
              const qiKey = 'qi:' + q.id + ':' + x.id;
              d.deletedLog[qiKey] = computeDeletionTs({ addedAt: queueItemTsStr(x) }, d.deletedLog[qiKey], nowMs);
            }
          }
          q.items = q.items.filter(x => !ids.has(x.id));
        }
      },
      { immediateStorage: true }
    );
    setSelectedIds(new Set());
    toast(`${ids.size} مورد حذف شد`, true);
  }, [mutate, selectedIds, toast]);

  const bulkAddToQueue = useCallback(
    (queueId: string) => {
      if (!selectedIds.size) return;
      const ids = [...selectedIds];
      const nowMs = getServerNowMs();
      let addedCount = 0;
      mutate(d => {
        const targetQ = d.queues.find(q => q.id === queueId) || d.queues[0];
        if (!targetQ) return;
        const exist = new Set(targetQ.items.map(x => x.id));
        const lookup = new Map<string, VideoItem>();
        for (const v of d.savedVideos) lookup.set(v.id, v);
        for (const v of d.previewQueue) if (!lookup.has(v.id)) lookup.set(v.id, v);
        let offset = 0;
        for (const id of ids) {
          if (exist.has(id)) continue;
          const v = lookup.get(id);
          if (v) {
            const qiKey = 'qi:' + targetQ.id + ':' + id;
            const prevDel = Math.max(d.deletedLog[qiKey] || 0, d.deletedLog['q:' + targetQ.id] || 0);
            delete d.deletedLog[qiKey];
            const copy = structuredClone(v);
            copy.queuedAt = safeReaddIso(prevDel, offset++, nowMs);
            targetQ.items.push(copy);
            exist.add(id);
            addedCount++;
          }
        }
      });
      setSelectedIds(new Set());
      const qName = appDataRef.current.queues.find(q => q.id === queueId)?.name || 'صف';
      toast(`به «${qName}» اضافه شد (${addedCount})`, true);
    },
    [mutate, selectedIds, toast]
  );

  const bulkRemoveFromActiveQueue = useCallback(() => {
    if (!selectedIds.size) return;
    const ids = new Set(selectedIds);
    const nowMs = getServerNowMs();
    mutate(
      d => {
        const q = d.queues.find(x => x.id === d.activeQueue) || d.queues[0];
        if (!q) return;
        for (const item of q.items) {
          if (ids.has(item.id)) {
            const qiKey = 'qi:' + q.id + ':' + item.id;
            d.deletedLog[qiKey] = computeDeletionTs({ addedAt: queueItemTsStr(item) }, d.deletedLog[qiKey], nowMs);
          }
        }
        q.items = q.items.filter(v => !ids.has(v.id));
      },
      { immediateStorage: true }
    );
    setSelectedIds(new Set());
    toast('موارد انتخاب‌شده از صف حذف شدند', true);
  }, [mutate, selectedIds, toast]);

  // Restored App 1: Bulk Copy Links with Fallback Modal
  const bulkCopyLinks = useCallback(async () => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    const urls = ids.map(id => {
      if (activeTab === 'playlists') return `https://www.youtube.com/playlist?list=${id}`;
      const v = findVideoAny(id);
      if (v?.short) return `https://www.youtube.com/shorts/${id}`;
      return `https://www.youtube.com/watch?v=${id}`;
    });
    const text = urls.join('\n');
    const ok = await copyTextWithFallback(text);
    if (ok) {
      toast(`📋 ${urls.length} لینک در کلیپ‌بورد کپی شد`);
    } else {
      setModal({ type: 'copy-fallback', text });
    }
  }, [activeTab, findVideoAny, selectedIds, toast]);

  // Restored App 1: Open Selected Tabs
  const openSelectedTabs = useCallback(() => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    let opened = 0;
    for (const id of ids) {
      const href =
        activeTab === 'playlists'
          ? `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`
          : `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
      const a = document.createElement('a');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      opened++;
    }
    if (opened > 1) {
      toast(`🚀 درخواست باز شدن ${opened} تب ارسال شد (در صورت باز شدن فقط ۱ تب، مجوز Pop-up را در مرورگر فعال کنید)`);
    }
  }, [activeTab, selectedIds, toast]);

  const setVideoQueuesList = useCallback(
    (id: string, queueIds: string[]) => {
      const v = findVideoAny(id);
      if (!v) return;
      const targetSet = new Set(queueIds);
      const nowMs = getServerNowMs();
      mutate(
        d => {
          let offset = 0;
          for (const q of d.queues) {
            const idx = q.items.findIndex(x => x.id === id);
            const qiKey = 'qi:' + q.id + ':' + id;
            if (targetSet.has(q.id) && idx === -1) {
              const prevDel = Math.max(d.deletedLog[qiKey] || 0, d.deletedLog['q:' + q.id] || 0);
              delete d.deletedLog[qiKey];
              const copy = structuredClone(v);
              copy.queuedAt = safeReaddIso(prevDel, offset++, nowMs);
              q.items.push(copy);
            } else if (!targetSet.has(q.id) && idx >= 0) {
              const item = q.items[idx];
              d.deletedLog[qiKey] = computeDeletionTs({ addedAt: queueItemTsStr(item) }, d.deletedLog[qiKey], nowMs);
              q.items.splice(idx, 1);
            }
          }
        },
        { immediateStorage: true }
      );
    },
    [findVideoAny, mutate]
  );

  const setActiveQueueId = useCallback(
    (id: string) => {
      mutate(
        d => {
          d.activeQueue = id;
        },
        { pushHistory: false }
      );
    },
    [mutate]
  );

  const createQueue = useCallback(
    (name: string) => {
      const clean = name.trim();
      if (!clean) return;
      mutate(d => {
        const q: WatchQueue = {
          id: 'q' + Date.now(),
          name: clean,
          items: [],
          createdAt: new Date(getServerNowMs()).toISOString(),
        };
        delete d.deletedLog['q:' + q.id];
        d.queues.push(q);
        d.activeQueue = q.id;
      });
      toast(`صف «${clean}» ساخته شد`, true);
    },
    [mutate, toast]
  );

  const renameActiveQueue = useCallback(
    (name: string) => {
      const clean = name.trim();
      if (!clean) return;
      mutate(d => {
        const q = d.queues.find(x => x.id === d.activeQueue) || d.queues[0];
        if (q) q.name = clean;
      });
    },
    [mutate]
  );

  const deleteActiveQueue = useCallback(() => {
    const nowMs = getServerNowMs();
    mutate(
      d => {
        if (d.queues.length <= 1) return;
        const targetQ = d.queues.find(x => x.id === d.activeQueue);
        if (targetQ) {
          const qKey = 'q:' + targetQ.id;
          let maxItemTs = 0;
          for (const item of targetQ.items || []) {
            const its = Date.parse(queueItemTsStr(item)) || 0;
            if (its > maxItemTs) maxItemTs = its;
            const qiKey = 'qi:' + targetQ.id + ':' + item.id;
            d.deletedLog[qiKey] = computeDeletionTs({ addedAt: queueItemTsStr(item) }, d.deletedLog[qiKey], nowMs);
          }
          d.deletedLog[qKey] = Math.max(
            computeDeletionTs({ addedAt: targetQ.createdAt }, d.deletedLog[qKey], nowMs),
            maxItemTs + 1000
          );
        }
        d.queues = d.queues.filter(x => x.id !== d.activeQueue);
        d.activeQueue = d.queues[0].id;
      },
      { immediateStorage: true }
    );
    toast('صف حذف شد', true);
  }, [mutate, toast]);

  const removeFromActiveQueue = useCallback(
    (index: number) => {
      const nowMs = getServerNowMs();
      mutate(
        d => {
          const q = d.queues.find(x => x.id === d.activeQueue) || d.queues[0];
          if (!q || index < 0 || index >= q.items.length) return;
          const item = q.items[index];
          if (item?.id) {
            const qiKey = 'qi:' + q.id + ':' + item.id;
            d.deletedLog[qiKey] = computeDeletionTs({ addedAt: queueItemTsStr(item) }, d.deletedLog[qiKey], nowMs);
          }
          q.items.splice(index, 1);
        },
        { immediateStorage: true }
      );
    },
    [mutate]
  );

  const reorderActiveQueue = useCallback(
    (fromIdx: number, toIdx: number) => {
      if (fromIdx === toIdx) return;
      mutate(d => {
        const q = d.queues.find(x => x.id === d.activeQueue) || d.queues[0];
        if (!q || fromIdx < 0 || fromIdx >= q.items.length) return;
        const [item] = q.items.splice(fromIdx, 1);
        q.items.splice(toIdx, 0, item);
      });
    },
    [mutate]
  );

  const registerPlaylist = useCallback(
    (id: string, fetched?: { title?: string; videos: Array<{ id: string }> }): PlaylistItem => {
      let result: PlaylistItem = {
        id,
        url: 'https://www.youtube.com/playlist?list=' + id,
        title: fetched?.title || 'Playlist ' + id,
        addedAt: new Date().toISOString(),
        count: fetched ? fetched.videos.length : null,
        priority: 0,
        thumb: fetched?.videos?.[0] ? getVideoThumbUrl(fetched.videos[0].id, 'mq') : '',
        importedAt: fetched ? new Date().toISOString() : undefined,
      };
      mutate(d => {
        const prevDel = d.deletedLog['pl:' + id] || 0;
        const itemIso = safeReaddIso(prevDel);
        delete d.deletedLog['pl:' + id];
        let p = d.playlists.find(x => x.id === id);
        if (!p) {
          p = { ...result, addedAt: itemIso };
          d.playlists.push(p);
        } else {
          p.addedAt = itemIso;
          if (fetched) {
            if (fetched.title) p.title = fetched.title;
            p.count = fetched.videos.length;
            if (fetched.videos[0]) p.thumb = getVideoThumbUrl(fetched.videos[0].id, 'mq');
            p.importedAt = new Date().toISOString();
          }
        }
        result = { ...p };
      });
      return result;
    },
    [mutate]
  );

  const cloudSignIn = useCallback(async () => {
    await cloudRef.current?.signIn();
  }, []);

  const cloudSignOut = useCallback(async () => {
    await cloudRef.current?.signOut();
  }, []);

  const cloudSyncNow = useCallback(async (showToast = true) => {
    await cloudRef.current?.syncNow(showToast);
  }, []);

  const linkOneDriveFile = useCallback(async () => {
    try {
      await linkOneDriveHandle();
      await syncOneDriveNow(true);
    } catch (e: any) {
      if (e?.message === 'UNSUPPORTED') {
        toast('این مرورگر اتصال مستقیم فایل را ندارد (در ویندوز از Chrome/Edge استفاده کنید یا از Export/Smart Merge کمک بگیرید)');
      } else if (e?.name !== 'AbortError') {
        toast('اتصال فایل انجام نشد');
      }
    }
  }, [syncOneDriveNow, toast]);

  const linkHistory = useCallback(async () => {
    try {
      const txt = await linkHistoryFile();
      if (txt) {
        const n = parseAndApplyTakeoutHistory(txt);
        toast(n ? `تاریخچه همگام شد (${n} مورد)` : 'تاریخچه همگام شد');
      }
    } catch (e: any) {
      if (e?.message === 'UNSUPPORTED' || e?.name !== 'AbortError') {
        toast('این مرورگر اتصال فایل را پشتیبانی نمی‌کند (Chrome/Edge لازم است).');
      }
    }
  }, [parseAndApplyTakeoutHistory, toast]);

  const syncHistoryNow = useCallback(
    async (ask = true) => {
      const txt = await readLinkedHistory(ask);
      if (txt) {
        const n = parseAndApplyTakeoutHistory(txt);
        if (ask) toast(n ? `تاریخچه همگام شد (${n} مورد)` : 'تاریخچه همگام شد');
      }
    },
    [parseAndApplyTakeoutHistory, toast]
  );

  const quickSyncAll = useCallback(async () => {
    const hasFirebase = Boolean(cloudRef.current?.isSignedIn());
    const gistCfg = loadGistConfig();
    const hasGist = Boolean(gistCfg.token);
    const hasOneDrive = Boolean(await getOneDriveHandle());
    if (!hasFirebase && !hasGist && !hasOneDrive) {
      toast('ابتدا در تب تنظیمات یکی از روش‌های همگام‌سازی (گوگل، GitHub Gist یا OneDrive) را متصل کنید');
      setActiveTab('settings');
      return;
    }
    setSyncingQuick(true);
    try {
      const tasks: Promise<any>[] = [];
      if (hasFirebase) tasks.push(cloudSyncNow(false));
      if (hasGist) tasks.push(gistSyncNow(false));
      if (hasOneDrive) tasks.push(syncOneDriveNow(false));
      const res = await Promise.allSettled(tasks);
      const anyFailed = res.some(r => r.status === 'rejected');
      toast(anyFailed ? 'همگام‌سازی با خطا مواجه شد' : '✅ همگام‌سازی فوری انجام شد');
    } finally {
      setSyncingQuick(false);
    }
  }, [cloudSyncNow, gistSyncNow, setActiveTab, syncOneDriveNow, toast]);

  const syncStates = useMemo(
    () => ({
      firebase: {
        state: cloudStatus.state,
        label: cloudStatus.shortLabel,
      } as SyncStateEntry,
      gist: gistState,
      oneDrive: oneDriveState,
    }),
    [cloudStatus.shortLabel, cloudStatus.state, gistState, oneDriveState]
  );

  const fallbackTitleCandidates = useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const v of appData.previewQueue) {
      if (v?.id && isFallbackVideoTitle(v.title, v.id) && !seen.has(v.id)) {
        seen.add(v.id);
        ids.push(v.id);
      }
    }
    for (const v of appData.savedVideos) {
      if (v?.id && isFallbackVideoTitle(v.title, v.id) && !seen.has(v.id)) {
        seen.add(v.id);
        ids.push(v.id);
      }
    }
    return ids;
  }, [appData.previewQueue, appData.savedVideos]);

  useEffect(() => {
    if (!isHttpOrigin()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const pending = fallbackTitleCandidates
      .filter(id => !titleRepairAttemptedRef.current.has(id))
      .slice(0, 30);
    if (!pending.length) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      for (const id of pending) titleRepairAttemptedRef.current.add(id);
      try {
        const metaMap = await fetchVideosMetaSmart(pending);
        if (cancelled || !metaMap.size) return;
        const patchMap = new Map<
          string,
          { title?: string; channel?: string; channelUrl?: string; viewCount?: number }
        >();
        metaMap.forEach((info, id) => {
          const hasRealTitle = Boolean(info.title && !isFallbackVideoTitle(info.title, id));
          if (!hasRealTitle && !info.channel && typeof info.viewCount !== 'number') return;
          patchMap.set(id, {
            title: hasRealTitle ? info.title : undefined,
            channel: info.channel || undefined,
            channelUrl: info.channelUrl || undefined,
            viewCount: typeof info.viewCount === 'number' ? info.viewCount : undefined,
          });
        });
        if (!patchMap.size) return;

        const cur = appDataRef.current;
        const wouldApply = [...cur.previewQueue, ...cur.savedVideos].some(item => {
          const p = patchMap.get(item.id);
          if (!p) return false;
          return (
            Boolean(p.title && isFallbackVideoTitle(item.title, item.id)) ||
            Boolean(p.channel && !item.channel) ||
            (typeof p.viewCount === 'number' && typeof item.viewCount !== 'number')
          );
        });
        if (!wouldApply) return;

        const nowMs = getServerNowMs();
        mutate(
          d => {
            const applyPatch = (item: VideoItem) => {
              const p = patchMap.get(item.id);
              if (!p) return;
              let touched = false;
              if (p.title && isFallbackVideoTitle(item.title, item.id)) {
                item.title = p.title;
                touched = true;
              }
              if (p.channel && !item.channel) {
                item.channel = p.channel;
                if (p.channelUrl && !item.channelUrl) item.channelUrl = p.channelUrl;
                touched = true;
              }
              if (typeof p.viewCount === 'number' && typeof item.viewCount !== 'number') {
                item.viewCount = p.viewCount;
                touched = true;
              }
              if (touched) stampItemUpdated(item, nowMs);
            };
            d.previewQueue.forEach(applyPatch);
            d.savedVideos.forEach(applyPatch);
            d.queues.forEach(q => q.items.forEach(applyPatch));
          },
          { pushHistory: false }
        );
      } catch {}
    }, 850);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [fallbackTitleCandidates, mutate]);

  const factoryReset = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (gistTimerRef.current) {
      clearTimeout(gistTimerRef.current);
      gistTimerRef.current = null;
    }
    if (oneDriveTimerRef.current) {
      clearTimeout(oneDriveTimerRef.current);
      oneDriveTimerRef.current = null;
    }
    gistSyncQueuedRef.current = null;
    oneDriveSyncQueuedRef.current = null;

    if (cloudRef.current?.isSignedIn()) {
      try {
        await cloudRef.current.signOut();
      } catch {}
    }

    try {
      const allKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) allKeys.push(k);
      }
      for (const k of collectFactoryResetKeys(allKeys)) {
        localStorage.removeItem(k);
      }
    } catch {}

    await clearLocalFileSyncHandles();
    await clearOtaCache();

    const fresh = normalizeAppData({});
    historyUndoRef.current = [];
    historyRedoRef.current = [];
    setHistoryMeta({ undo: 0, redo: 0 });
    titleRepairAttemptedRef.current.clear();
    appDataRef.current = fresh;
    setAppData(fresh);
    setActiveTabState('import');
    setArchiveCat('all');
    setArchiveChannelFilter('all');
    setActiveChannelCat('all');
    setCatManagerScope('video');
    setViewModeState('large');
    setFilterPinned(false);
    setDarkMode(true);
    setLang('fa');
    setCardSizeState(280);
    setSidebarOpen(false);
    setSelectedIds(new Set());
    setCollapsedBatches(new Set());
    setGlobalSearchViewQuery(null);
    setGistStatusText('');
    setGistState({ state: 'offline', label: '' });
    setOneDriveConnected(false);
    setOneDriveStatusText('');
    setOneDriveState({ state: 'offline', label: '' });
    setModal({ type: 'none' });

    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel('ym_sync_bc');
        bc.postMessage({
          type: 'factory-reset',
          sender: tabInstanceIdRef.current,
          ts: Date.now(),
        });
        bc.close();
      }
    } catch {}

    toast('✅ ریست فکتوری انجام شد — برنامه مثل بار اول خالی و آماده است');
  }, [toast]);

  const value: LibraryContextValue = {
    appData,
    activeTab,
    setActiveTab,
    openCategoryManagerInSettings,
    catMgrScrollTick,
    archiveCat,
    setArchiveCat,
    archiveChannelFilter,
    setArchiveChannelFilter,
    activeChannelCat,
    setActiveChannelCat,
    catManagerScope,
    setCatManagerScope,
    viewMode,
    setViewMode,
    filterPinned,
    toggleFilterPinned,
    darkMode,
    toggleDarkMode,
    lang,
    toggleLang,
    cardSize,
    setCardSize,
    stepCardSize,
    sidebarOpen,
    setSidebarOpen,
    selectedIds,
    toggleSelection,
    selectIds,
    deselectIds,
    deselectAll,
    collapsedBatches,
    toggleBatch,
    modal,
    closeModal,
    openModal,
    toastMsg,
    toast,
    dismissToast,
    canUndo: historyMeta.undo > 0,
    canRedo: historyMeta.redo > 0,
    undo,
    redo,
    savedMap,
    previewMap,
    queuedSet,
    categoryCounts,
    activeQueueObj,
    colOf,
    iconOf,
    chColOf,
    chIconOf,
    mutate,
    replaceAppData,
    savePreviewVideo,
    savePreviewVideoWithCats,
    trashVideo,
    toggleWatch,
    setWatchProgress,
    changePriority,
    changeVideoPrimaryCategory,
    setVideoCategoriesList,
    addCategory,
    updateCategoryMeta,
    deleteCategories,
    reorderCategories,
    bulkMoveCategory,
    bulkAddCategory,
    bulkSavePreviewToArchive,
    bulkDeleteVideos,
    bulkAddToQueue,
    bulkRemoveFromActiveQueue,
    bulkCopyLinks,
    openSelectedTabs,
    setVideoQueuesList,
    setActiveQueueId,
    createQueue,
    renameActiveQueue,
    deleteActiveQueue,
    removeFromActiveQueue,
    reorderActiveQueue,
    findVideoAny,
    registerPlaylist,
    refreshMissingPlaylistsMeta,
    parseAndApplyTakeoutHistory,
    cloudStatus,
    syncStates,
    cloudSignIn,
    cloudSignOut,
    cloudSyncNow,
    gistStatusText,
    refreshGistUi,
    gistSyncNow,
    oneDriveStatusText,
    oneDriveConnected,
    linkOneDriveFile,
    syncOneDriveNow,
    linkHistory,
    syncHistoryNow,
    quickSyncAll,
    syncingQuick,
    factoryReset,
    globalSearchViewQuery,
    setGlobalSearchViewQuery,
  };

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
};

export function useLibrary(): LibraryContextValue {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error('useLibrary must be used within LibraryProvider');
  return ctx;
}

export { mergeLibraryStates };
export type { ChannelItem };
