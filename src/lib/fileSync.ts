import type { AppData } from '../core/types';
import {
  computeLibraryFingerprint,
  extractKnownItemsSnapshot,
  mergeLibraryStates,
  normalizeAppData,
  pruneDeletedItems,
  reconcileGistSyncState,
  type GistKnownItemsSnapshot,
} from '../core/sync';

const GIST_META_PREFIX = 'ymGhMeta_';
const SERVER_CLOCK_OFFSET_KEY = 'ymGhClockOffsetMs';

interface StoredGistMeta {
  etag: string;
  updatedAt: string;
  syncedFingerprint: string;
  knownItems: GistKnownItemsSnapshot;
}

export function getServerClockOffsetMs(): number {
  try {
    const n = Number(localStorage.getItem(SERVER_CLOCK_OFFSET_KEY) || '0');
    if (Number.isFinite(n) && Math.abs(n) < 7 * 24 * 60 * 60 * 1000) return n;
  } catch {}
  return 0;
}

export function getServerNowMs(): number {
  return Date.now() + getServerClockOffsetMs();
}

function updateServerClockOffsetFromIso(iso?: string): void {
  if (!iso) return;
  const serverMs = Date.parse(iso);
  if (!Number.isFinite(serverMs) || serverMs <= 0) return;
  try {
    const offset = Math.round(serverMs - Date.now());
    if (Math.abs(offset) < 7 * 24 * 60 * 60 * 1000) {
      localStorage.setItem(SERVER_CLOCK_OFFSET_KEY, String(offset));
    }
  } catch {}
}

function loadGistMeta(gistId: string): StoredGistMeta | null {
  if (!gistId) return null;
  try {
    const raw = localStorage.getItem(GIST_META_PREFIX + gistId);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.knownItems) {
      return parsed as StoredGistMeta;
    }
  } catch {}
  return null;
}

function saveGistMeta(gistId: string, meta: StoredGistMeta): void {
  if (!gistId) return;
  try {
    localStorage.setItem(GIST_META_PREFIX + gistId, JSON.stringify(meta));
  } catch {}
}

export const idb = (m: 'get' | 'put', k: string, v?: any): Promise<any> =>
  new Promise((res, rej) => {
    const r = indexedDB.open('ymfs', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('s');
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const st = r.result.transaction('s', m === 'get' ? 'readonly' : 'readwrite').objectStore('s');
      const q = m === 'get' ? st.get(k) : st.put(v, k);
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    };
  });

export async function clearLocalFileSyncHandles(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    await new Promise<void>(resolve => {
      const r = indexedDB.open('ymfs', 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains('s')) r.result.createObjectStore('s');
      };
      r.onerror = () => resolve();
      r.onsuccess = () => {
        try {
          const db = r.result;
          if (db.objectStoreNames.contains('s')) {
            const tx = db.transaction('s', 'readwrite');
            tx.objectStore('s').clear();
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => {
              db.close();
              resolve();
            };
          } else {
            db.close();
            resolve();
          }
        } catch {
          resolve();
        }
      };
    });
  } catch {}
  try {
    await new Promise<void>(resolve => {
      const del = indexedDB.deleteDatabase('ymfs');
      del.onsuccess = () => resolve();
      del.onerror = () => resolve();
      del.onblocked = () => resolve();
    });
  } catch {}
}

export async function linkHistoryFile(): Promise<string | null> {
  const picker = (window as any).showOpenFilePicker;
  if (typeof picker !== 'function') {
    throw new Error('UNSUPPORTED');
  }
  const [h] = await picker({
    types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
  });
  await idb('put', 'hist', h);
  return readLinkedHistory(true);
}

export async function readLinkedHistory(ask: boolean): Promise<string | null> {
  try {
    const h = await idb('get', 'hist');
    if (!h) return null;
    let p = await h.queryPermission({ mode: 'read' });
    if (p !== 'granted') {
      if (!ask) return null;
      p = await h.requestPermission({ mode: 'read' });
    }
    if (p !== 'granted') return null;
    return await (await h.getFile()).text();
  } catch {
    return null;
  }
}

export async function getOneDriveHandle(): Promise<any | null> {
  try {
    return (await idb('get', 'oneDriveSync')) || null;
  } catch {
    return null;
  }
}

export async function linkOneDriveHandle(): Promise<any> {
  const picker = (window as any).showOpenFilePicker;
  if (typeof picker !== 'function') {
    throw new Error('UNSUPPORTED');
  }
  const [h] = await picker({
    types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
  });
  await idb('put', 'oneDriveSync', h);
  return h;
}

export async function syncWithOneDriveHandle(
  currentData: AppData | (() => AppData),
  ask: boolean
): Promise<{ mergedData: AppData | null; fileName: string }> {
  const resolveLocal = () =>
    pruneDeletedItems(normalizeAppData(typeof currentData === 'function' ? currentData() : currentData));
  const h = await idb('get', 'oneDriveSync');
  if (!h) throw new Error('NO_HANDLE');
  let p = await h.queryPermission({ mode: 'readwrite' });
  if (p !== 'granted') {
    if (!ask) throw new Error('NO_PERM');
    p = await h.requestPermission({ mode: 'readwrite' });
  }
  if (p !== 'granted') throw new Error('NO_PERM');

  const fileText = await (await h.getFile()).text();
  const latestLocal = resolveLocal();
  let nextData: AppData = latestLocal;
  let mergedData: AppData | null = null;
  if (fileText && fileText.trim()) {
    try {
      const remote = JSON.parse(fileText);
      if (
        remote &&
        (Array.isArray(remote.savedVideos) ||
          Array.isArray(remote.previewQueue) ||
          Array.isArray(remote.channels))
      ) {
        nextData = pruneDeletedItems(mergeLibraryStates(latestLocal, remote));
        mergedData = nextData;
      }
    } catch {}
  }

  const w = await h.createWritable();
  await w.write(JSON.stringify(nextData, null, 2));
  await w.close();
  return { mergedData, fileName: h.name || 'OneDrive Sync JSON' };
}

export interface GistConfig {
  token: string;
  gistId: string;
  auto: boolean;
}

export function loadGistConfig(): GistConfig {
  try {
    return {
      token: localStorage.getItem('ymGhToken') || '',
      gistId: localStorage.getItem('ymGhGistId') || '',
      auto: localStorage.getItem('ymGhAuto') === 'true',
    };
  } catch {
    return { token: '', gistId: '', auto: false };
  }
}

export function saveGistConfig(token: string, gistId: string, auto?: boolean): void {
  try {
    localStorage.setItem('ymGhToken', token.trim());
    localStorage.setItem('ymGhGistId', gistId.trim());
    if (typeof auto === 'boolean') {
      localStorage.setItem('ymGhAuto', String(auto));
    }
  } catch {}
}

function isValidRemotePayload(remote: any): boolean {
  return Boolean(
    remote &&
      typeof remote === 'object' &&
      (Array.isArray(remote.savedVideos) ||
        Array.isArray(remote.previewQueue) ||
        Array.isArray(remote.channels) ||
        (remote.deletedLog && typeof remote.deletedLog === 'object'))
  );
}

export async function syncWithGithubGist(
  currentData: AppData | (() => AppData),
  tokenInput?: string,
  gistIdInput?: string,
  opts?: { getMutationSeq?: () => number; forceFull?: boolean }
): Promise<{
  gistId: string;
  mergedData: AppData | null;
  notModified?: boolean;
  mutatedDuringPatch?: boolean;
}> {
  const resolveLocal = () =>
    pruneDeletedItems(normalizeAppData(typeof currentData === 'function' ? currentData() : currentData));
  const getSeq = opts?.getMutationSeq;
  const cfg = loadGistConfig();
  const tok = (tokenInput !== undefined ? tokenInput : cfg.token).trim();
  let gid = (gistIdInput !== undefined ? gistIdInput : cfg.gistId).trim();
  if (!tok) throw new Error('NO_TOKEN');

  localStorage.setItem('ymGhToken', tok);
  if (gid) localStorage.setItem('ymGhGistId', gid);

  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + tok,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };

  let dataToPush: AppData = resolveLocal();
  let mergedData: AppData | null = null;
  let mutatedDuringPatch = false;

  if (gid) {
    const gistUrl = `https://api.github.com/gists/${encodeURIComponent(gid)}`;
    const storedMeta = loadGistMeta(gid);
    const initialSeq = getSeq ? getSeq() : 0;
    const initialFingerprint = computeLibraryFingerprint(dataToPush);
    const hasLocalChanges =
      Boolean(opts?.forceFull) || !storedMeta || storedMeta.syncedFingerprint !== initialFingerprint;

    let getHeaders: Record<string, string> = headers;
    if (!hasLocalChanges && storedMeta?.etag) {
      getHeaders = { ...headers, 'If-None-Match': storedMeta.etag };
    }

    let res = await fetch(gistUrl, { headers: getHeaders, cache: 'no-store' });
    if (res.status === 304) {
      const seqAfter304 = getSeq ? getSeq() : 0;
      const latestNow = resolveLocal();
      if (seqAfter304 === initialSeq && computeLibraryFingerprint(latestNow) === initialFingerprint) {
        return { gistId: gid, mergedData: null, notModified: true };
      }
      // Local mutated right while 304 poll was in flight — fetch full body fresh
      res = await fetch(gistUrl, { headers, cache: 'no-store' });
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);

    const resEtag = res.headers.get('etag') || '';
    const g = await res.json();
    const remoteUpdatedAt = String(g?.updated_at || '');
    const fileObj = g.files && (g.files['ym-backup.json'] || Object.values(g.files)[0]);

    let rawContent = typeof fileObj?.content === 'string' ? fileObj.content : '';
    if (fileObj?.truncated && fileObj?.raw_url) {
      try {
        const rawRes = await fetch(fileObj.raw_url, { cache: 'no-store' });
        if (rawRes.ok) rawContent = await rawRes.text();
      } catch {}
    }

    let remoteObj: any = null;
    if (rawContent) {
      try {
        const parsed = JSON.parse(rawContent);
        if (isValidRemotePayload(parsed)) {
          remoteObj = parsed;
        }
      } catch {}
    }

    let seqAtMerge = getSeq ? getSeq() : 0;
    let latestLocal = resolveLocal();
    let needsRemoteWrite = true;

    if (remoteObj) {
      const rec = reconcileGistSyncState(
        latestLocal,
        remoteObj,
        storedMeta?.knownItems || null,
        getServerNowMs()
      );
      dataToPush = rec.merged;
      mergedData = rec.merged;
      needsRemoteWrite = rec.needsRemoteWrite;
    } else {
      dataToPush = latestLocal;
      needsRemoteWrite = true;
    }

    if (!needsRemoteWrite) {
      saveGistMeta(gid, {
        etag: resEtag || storedMeta?.etag || '',
        updatedAt: remoteUpdatedAt || storedMeta?.updatedAt || '',
        syncedFingerprint: computeLibraryFingerprint(dataToPush),
        knownItems: extractKnownItemsSnapshot(dataToPush),
      });
      return { gistId: gid, mergedData };
    }

    // Re-check if user mutated locally during async GET/raw_url before sending PATCH
    if (getSeq && getSeq() !== seqAtMerge) {
      seqAtMerge = getSeq();
      latestLocal = resolveLocal();
      if (remoteObj) {
        const rec2 = reconcileGistSyncState(
          latestLocal,
          remoteObj,
          storedMeta?.knownItems || null,
          getServerNowMs()
        );
        dataToPush = rec2.merged;
        mergedData = rec2.merged;
      } else {
        dataToPush = latestLocal;
      }
    }

    const patchRes = await fetch(gistUrl, {
      method: 'PATCH',
      headers,
      cache: 'no-store',
      body: JSON.stringify({ files: { 'ym-backup.json': { content: JSON.stringify(dataToPush) } } }),
    });
    if (!patchRes.ok) throw new Error('PATCH ' + patchRes.status);

    const patchEtag = patchRes.headers.get('etag') || resEtag;
    let patchedUpdatedAt = remoteUpdatedAt;
    try {
      const patchedJson = await patchRes.json();
      if (patchedJson?.updated_at) {
        patchedUpdatedAt = String(patchedJson.updated_at);
        updateServerClockOffsetFromIso(patchedUpdatedAt);
      }
    } catch {}

    mutatedDuringPatch = Boolean(getSeq && getSeq() !== seqAtMerge);
    if (!mutatedDuringPatch) {
      saveGistMeta(gid, {
        etag: patchEtag,
        updatedAt: patchedUpdatedAt,
        syncedFingerprint: computeLibraryFingerprint(dataToPush),
        knownItems: extractKnownItemsSnapshot(dataToPush),
      });
    }
  } else {
    const seqAtCreate = getSeq ? getSeq() : 0;
    dataToPush = resolveLocal();
    const postRes = await fetch('https://api.github.com/gists', {
      method: 'POST',
      headers,
      cache: 'no-store',
      body: JSON.stringify({
        description: 'YouTube Manager Private Sync',
        public: false,
        files: { 'ym-backup.json': { content: JSON.stringify(dataToPush) } },
      }),
    });
    if (!postRes.ok) throw new Error('POST ' + postRes.status);
    const postEtag = postRes.headers.get('etag') || '';
    const created = await postRes.json();
    gid = created.id;
    localStorage.setItem('ymGhGistId', gid);
    if (created?.updated_at) {
      updateServerClockOffsetFromIso(String(created.updated_at));
    }
    mutatedDuringPatch = Boolean(getSeq && getSeq() !== seqAtCreate);
    if (!mutatedDuringPatch) {
      saveGistMeta(gid, {
        etag: postEtag,
        updatedAt: String(created?.updated_at || ''),
        syncedFingerprint: computeLibraryFingerprint(dataToPush),
        knownItems: extractKnownItemsSnapshot(dataToPush),
      });
    }
  }

  return { gistId: gid, mergedData, mutatedDuringPatch };
}

export function exportLibraryJson(appData: AppData, filenamePrefix = 'YM_v2.1'): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(appData, null, 2)], { type: 'application/json' })
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filenamePrefix}_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareLibraryJson(appData: AppData): Promise<'shared' | 'downloaded' | 'aborted'> {
  const fname = `YM_sync_${new Date().toISOString().slice(0, 10)}.json`;
  const jsonStr = JSON.stringify(appData, null, 2);
  try {
    const file = new File([jsonStr], fname, { type: 'application/json' });
    if ((navigator as any).canShare && (navigator as any).canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: 'YouTube Manager Sync',
        text: 'فایل همگام‌سازی YouTube Manager',
      });
      return 'shared';
    }
  } catch (e: any) {
    if (e?.name === 'AbortError') return 'aborted';
  }
  exportLibraryJson(appData, 'YM_sync');
  return 'downloaded';
}

export async function copyTextWithFallback(txt: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(txt);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = txt;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  } catch {
    return false;
  }
}
