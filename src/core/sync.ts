import type { AppData } from './types';
import { isFallbackVideoTitle, previewCats, setPreviewCats, setVideoCats, videoCats } from './utils';

function parseIsoMs(s?: string | null): number {
  if (!s) return 0;
  const ms = Date.parse(String(s));
  return Number.isFinite(ms) ? ms : 0;
}

function maxIsoStr(a?: string, b?: string): string | undefined {
  const am = parseIsoMs(a);
  const bm = parseIsoMs(b);
  if (!am && !bm) return undefined;
  return am >= bm ? a : b;
}

function canonCatsStr(cats: string[]): string {
  return JSON.stringify([...new Set(cats.filter(Boolean))].sort());
}

function previewCatsCanon(pv: { categories?: string[]; category?: string } | null | undefined): string {
  if (!pv) return '';
  if (Array.isArray(pv.categories) && pv.categories.length) {
    return canonCatsStr(pv.categories);
  }
  if (pv.category) return canonCatsStr([pv.category]);
  return '';
}

export function normalizeAppData(data?: Partial<AppData> | Record<string, any>): AppData {
  const d: any = data && typeof data === 'object' ? data : {};
  if (!d.version) d.version = '2.1';
  if (!Array.isArray(d.savedVideos)) d.savedVideos = [];
  if (!Array.isArray(d.categories) || !d.categories.length) d.categories = ['عمومی'];
  if (!d.categories.includes('عمومی')) d.categories.unshift('عمومی');
  if (!d.categoryColors || typeof d.categoryColors !== 'object') d.categoryColors = { 'عمومی': '#555555' };
  if (!d.categoryColors['عمومی']) d.categoryColors['عمومی'] = '#555555';
  if (!d.categoryIcons || typeof d.categoryIcons !== 'object') d.categoryIcons = { 'عمومی': '📁' };
  if (!d.categoryIcons['عمومی']) d.categoryIcons['عمومی'] = '📁';
  if (!d.lastCategory || !d.categories.includes(d.lastCategory)) d.lastCategory = 'عمومی';
  if (!d.watchProgress || typeof d.watchProgress !== 'object') d.watchProgress = {};
  if (!Array.isArray(d.previewQueue)) d.previewQueue = [];
  if (!Array.isArray(d.watchQueue)) d.watchQueue = [];
  if (!Array.isArray(d.playlists)) d.playlists = [];

  if (!Array.isArray(d.queues) || !d.queues.length) {
    d.queues = [{ id: 'qmain', name: 'صف اصلی', items: d.watchQueue }];
  }
  d.watchQueue = [];
  if (!d.queues.some((q: any) => q.id === d.activeQueue)) {
    d.activeQueue = d.queues[0].id;
  }

  if (!Array.isArray(d.channels)) d.channels = [];
  if (!Array.isArray(d.channelCategories) || !d.channelCategories.length) d.channelCategories = ['عمومی'];
  if (!d.channelCategories.includes('عمومی')) d.channelCategories.unshift('عمومی');
  if (!d.channelCategoryColors || typeof d.channelCategoryColors !== 'object') d.channelCategoryColors = { 'عمومی': '#555555' };
  if (!d.channelCategoryColors['عمومی']) d.channelCategoryColors['عمومی'] = '#555555';
  if (!d.channelCategoryIcons || typeof d.channelCategoryIcons !== 'object') d.channelCategoryIcons = { 'عمومی': '📡' };
  if (!d.channelCategoryIcons['عمومی']) d.channelCategoryIcons['عمومی'] = '📡';
  if (!d.lastChannelCategory || !d.channelCategories.includes(d.lastChannelCategory)) d.lastChannelCategory = 'عمومی';

  if (!d.deletedLog || typeof d.deletedLog !== 'object' || Array.isArray(d.deletedLog)) d.deletedLog = {};
  const delEntries = Object.entries(d.deletedLog)
    .filter(([k, ts]) => typeof k === 'string' && k && Number.isFinite(Number(ts)) && Number(ts) > 0)
    .map(([k, ts]) => [k, Math.round(Number(ts))] as [string, number]);
  if (delEntries.length > 10000) {
    delEntries.sort((a, b) => b[1] - a[1]);
    delEntries.length = 10000;
  }
  d.deletedLog = Object.fromEntries(delEntries);

  const cleanViews = (obj: any) => {
    if (obj && obj.viewCount != null && typeof obj.viewCount !== 'boolean') {
      const n = Number(obj.viewCount);
      if (Number.isFinite(n) && n >= 0) obj.viewCount = Math.round(n);
      else delete obj.viewCount;
    }
  };

  for (let i = 0; i < d.savedVideos.length; i++) {
    const v = d.savedVideos[i];
    if (v.priority === undefined) v.priority = 0;
    if (!Array.isArray(v.categories) || !v.categories.length) {
      v.categories = [v.category || 'عمومی'];
    }
    v.category = v.categories[0];
    cleanViews(v);
  }
  for (let i = 0; i < d.previewQueue.length; i++) {
    const pv = d.previewQueue[i];
    if (pv.priority === undefined) pv.priority = 0;
    if (Array.isArray(pv.categories) && pv.categories.length) {
      pv.category = pv.categories[0];
    }
    cleanViews(pv);
  }
  for (let i = 0; i < d.channels.length; i++) {
    const ch = d.channels[i];
    if (!ch.id) ch.id = 'ch_' + i;
    if (ch.priority === undefined) ch.priority = 0;
    if (!Array.isArray(ch.categories) || !ch.categories.length) {
      ch.categories = [ch.category || 'عمومی'];
    }
    ch.category = ch.categories[0];
  }
  for (let i = 0; i < d.queues.length; i++) {
    const items = d.queues[i].items;
    if (!Array.isArray(items)) {
      d.queues[i].items = [];
      continue;
    }
    for (let j = 0; j < items.length; j++) {
      if (items[j].priority === undefined) items[j].priority = 0;
      cleanViews(items[j]);
    }
  }
  return d as AppData;
}

export function chunkArray<T>(arr: T[], size = 60): T[][] {
  const out: T[][] = [];
  const n = Math.max(1, size || 60);
  for (let i = 0; i < arr.length; i += n) {
    out.push(arr.slice(i, i + n));
  }
  return out;
}

export function sanitizeSyncItem(obj: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  const keys = Object.keys(obj || {});
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const val = obj[k];
    if (val === undefined) continue;
    if (typeof val === 'string') {
      out[k] = val.slice(0, 600);
    } else if (Array.isArray(val)) {
      out[k] = val.slice(0, 50).map(x => String(x).slice(0, 80));
    } else if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
      out[k] = val;
    }
  }
  return out;
}

export function buildSyncPayload(data: Partial<AppData>, ownerId: string, syncRevision: number) {
  const d = normalizeAppData(JSON.parse(JSON.stringify(data || {})));
  const cats = d.categories.slice(0, 200).map(c => String(c).slice(0, 80));
  const catSet = new Set(cats);
  const colors: Record<string, string> = {};
  const icons: Record<string, string> = {};
  cats.forEach(c => {
    if (d.categoryColors[c]) colors[c] = String(d.categoryColors[c]).slice(0, 20);
    if (d.categoryIcons[c]) icons[c] = String(d.categoryIcons[c]).slice(0, 16);
  });
  const queuesMeta = d.queues.slice(0, 100).map(q => ({
    id: String(q.id || '').slice(0, 128),
    name: String(q.name || 'صف').slice(0, 100),
    ...(q.createdAt ? { createdAt: String(q.createdAt).slice(0, 60) } : {}),
  }));

  const chCats = d.channelCategories.slice(0, 200).map(c => String(c).slice(0, 80));
  const chColors: Record<string, string> = {};
  const chIcons: Record<string, string> = {};
  chCats.forEach(c => {
    if (d.channelCategoryColors[c]) chColors[c] = String(d.channelCategoryColors[c]).slice(0, 20);
    if (d.channelCategoryIcons[c]) chIcons[c] = String(d.channelCategoryIcons[c]).slice(0, 16);
  });

  const meta = {
    ownerId: String(ownerId),
    version: String(d.version || '2.1').slice(0, 20),
    categories: cats.length ? cats : ['عمومی'],
    categoryColors: colors,
    categoryIcons: icons,
    channelCategories: chCats.length ? chCats : ['عمومی'],
    channelCategoryColors: chColors,
    channelCategoryIcons: chIcons,
    lastCategory: String(catSet.has(d.lastCategory) ? d.lastCategory : 'عمومی').slice(0, 80),
    activeQueue: String(d.activeQueue || queuesMeta[0]?.id || '').slice(0, 128),
    queuesMeta,
    syncRevision: Number(syncRevision) || 1,
  };

  const buckets: Array<{ bucketId: string; doc: Record<string, any> }> = [];
  const pushKind = (kind: string, items: any[], queueId: string) => {
    const chunks = chunkArray(items.map(sanitizeSyncItem), 200);
    for (let i = 0; i < chunks.length; i++) {
      const safeQ = queueId ? String(queueId).replace(/[^a-zA-Z0-9_-]/g, '_') : '';
      const bucketId = safeQ ? `${kind}_${safeQ}_${i}` : `${kind}_${i}`;
      buckets.push({
        bucketId: bucketId.slice(0, 128),
        doc: {
          ownerId: String(ownerId),
          kind,
          bucketIndex: i,
          queueId: String(queueId || '').slice(0, 128),
          items: chunks[i],
          progressMap: {},
        },
      });
    }
  };

  pushKind('saved', d.savedVideos, '');
  pushKind('preview', d.previewQueue, '');
  pushKind('playlists', d.playlists, '');
  pushKind('channels', d.channels, '');
  for (let i = 0; i < d.queues.length; i++) {
    pushKind('queues', d.queues[i].items || [], d.queues[i].id);
  }

  const delItems = Object.entries(d.deletedLog || {}).map(([id, ts]) => ({
    id: String(id).slice(0, 140),
    ts: Number(ts) || 0,
  }));
  if (delItems.length) pushKind('deleted', delItems, '');

  const progKeys = Object.keys(d.watchProgress || {});
  for (let i = 0; i < progKeys.length; i += 1500) {
    const sliceKeys = progKeys.slice(i, i + 1500);
    const pm: Record<string, number> = {};
    for (let j = 0; j < sliceKeys.length; j++) {
      const k = sliceKeys[j];
      const v = Number(d.watchProgress[k]);
      if (k && !Number.isNaN(v)) pm[String(k).slice(0, 40)] = Math.max(0, Math.min(100, Math.round(v)));
    }
    const bi = Math.floor(i / 1500);
    buckets.push({
      bucketId: `progress_${bi}`,
      doc: {
        ownerId: String(ownerId),
        kind: 'progress',
        bucketIndex: bi,
        queueId: '',
        items: [],
        progressMap: pm,
      },
    });
  }

  return { meta, buckets };
}

export function reconstructAppDataFromCloud(metaDoc: Record<string, any> | null, bucketDocs: Array<Record<string, any>>): AppData {
  const m = metaDoc || {};
  const out: any = {
    version: m.version || '2.1',
    categories: Array.isArray(m.categories) && m.categories.length ? m.categories.slice() : ['عمومی'],
    categoryColors: { ...(m.categoryColors || { 'عمومی': '#555555' }) },
    categoryIcons: { ...(m.categoryIcons || { 'عمومی': '📁' }) },
    channelCategories: Array.isArray(m.channelCategories) && m.channelCategories.length ? m.channelCategories.slice() : ['عمومی'],
    channelCategoryColors: { ...(m.channelCategoryColors || { 'عمومی': '#555555' }) },
    channelCategoryIcons: { ...(m.channelCategoryIcons || { 'عمومی': '📡' }) },
    lastCategory: m.lastCategory || 'عمومی',
    activeQueue: m.activeQueue || '',
    savedVideos: [],
    previewQueue: [],
    playlists: [],
    channels: [],
    watchProgress: {},
    deletedLog: {},
    queues:
      Array.isArray(m.queuesMeta) && m.queuesMeta.length
        ? m.queuesMeta.map((q: any) => ({
            id: q.id,
            name: q.name,
            items: [],
            ...(q.createdAt ? { createdAt: q.createdAt } : {}),
          }))
        : [{ id: 'qmain', name: 'صف اصلی', items: [] }],
  };

  const sorted = (bucketDocs || []).slice().sort((a, b) => (a.bucketIndex || 0) - (b.bucketIndex || 0));
  const queueMap = new Map<string, any>(out.queues.map((q: any) => [q.id, q]));

  for (let i = 0; i < sorted.length; i++) {
    const b = sorted[i];
    if (!b) continue;
    if (b.kind === 'saved' && Array.isArray(b.items)) out.savedVideos.push(...b.items);
    else if (b.kind === 'preview' && Array.isArray(b.items)) out.previewQueue.push(...b.items);
    else if (b.kind === 'playlists' && Array.isArray(b.items)) out.playlists.push(...b.items);
    else if (b.kind === 'channels' && Array.isArray(b.items)) out.channels.push(...b.items);
    else if (b.kind === 'deleted' && Array.isArray(b.items)) {
      for (let j = 0; j < b.items.length; j++) {
        const it = b.items[j];
        if (it && it.id && Number(it.ts) > 0) out.deletedLog[it.id] = Number(it.ts);
      }
    } else if (b.kind === 'progress' && b.progressMap && typeof b.progressMap === 'object') {
      Object.assign(out.watchProgress, b.progressMap);
    } else if (b.kind === 'queues' && Array.isArray(b.items)) {
      let targetQ = queueMap.get(b.queueId);
      if (!targetQ) {
        targetQ = { id: b.queueId || 'q_' + i, name: 'صف', items: [] };
        out.queues.push(targetQ);
        queueMap.set(targetQ.id, targetQ);
      }
      targetQ.items.push(...b.items);
    }
  }
  const norm = normalizeAppData(out);
  return pruneDeletedItems(norm);
}

export function computeDeletionTs(
  item?: { addedAt?: string; extractedAt?: string } | null,
  existingDelTs = 0,
  nowOverrideMs?: number
): number {
  const itemTs = Date.parse((item && (item.addedAt || item.extractedAt)) || '') || 0;
  const now =
    typeof nowOverrideMs === 'number' && Number.isFinite(nowOverrideMs)
      ? Math.max(Date.now(), nowOverrideMs)
      : Date.now();
  return Math.max(now, itemTs + 1000, (Number(existingDelTs) || 0) + 1);
}

export function safeReaddIso(prevDelTs = 0, offsetMs = 0, nowOverrideMs?: number): string {
  const now =
    typeof nowOverrideMs === 'number' && Number.isFinite(nowOverrideMs)
      ? Math.max(Date.now(), nowOverrideMs)
      : Date.now();
  const ts = Math.max(
    now + offsetMs,
    (Number(prevDelTs) || 0) + 1000 + offsetMs
  );
  return new Date(ts).toISOString();
}

export function queueItemTsStr(item?: { queuedAt?: string; addedAt?: string; extractedAt?: string } | null): string {
  return String((item && (item.queuedAt || item.addedAt || item.extractedAt)) || '');
}

function isQueueItemDeletedByLog(
  delLog: Record<string, number>,
  queueId: string,
  item: any
): boolean {
  if (!item?.id) return true;
  const vDel = delLog['v:' + item.id] || 0;
  const baseTs = Date.parse(String(item.addedAt || item.extractedAt || '')) || 0;
  const qTs = Date.parse(queueItemTsStr(item)) || 0;
  if (vDel && vDel >= Math.max(baseTs, qTs)) return true;
  const qiDel = delLog['qi:' + queueId + ':' + item.id] || 0;
  if (qiDel && qiDel >= qTs) return true;
  return false;
}

function isQueueDeletedByLog(delLog: Record<string, number>, q: any): boolean {
  const qDel = delLog['q:' + q.id] || 0;
  if (!qDel) return false;
  const createdTs = Date.parse(String(q.createdAt || '')) || 0;
  let maxItemTs = 0;
  for (const it of q.items || []) {
    const t = Date.parse(queueItemTsStr(it)) || 0;
    if (t > maxItemTs) maxItemTs = t;
  }
  return qDel >= Math.max(createdTs, maxItemTs);
}

export function pruneDeletedItems(data: AppData): AppData {
  const delLog = data.deletedLog || {};
  const isDeleted = (key: string, item: any, extraKey?: string) => {
    const delTs = Math.max(delLog[key] || 0, extraKey ? delLog[extraKey] || 0 : 0);
    if (!delTs) return false;
    const itemTs = Date.parse((item && (item.addedAt || item.extractedAt)) || '') || 0;
    return delTs >= itemTs;
  };

  data.savedVideos = (data.savedVideos || []).filter(v => !isDeleted('v:' + v.id, v));
  const savedSet = new Set(data.savedVideos.map(v => v.id));
  data.previewQueue = (data.previewQueue || []).filter(
    v => !savedSet.has(v.id) && !isDeleted('v:' + v.id, v, 'pv:' + v.id)
  );
  data.playlists = (data.playlists || []).filter(p => !isDeleted('pl:' + p.id, p));
  data.channels = (data.channels || []).filter(ch => !isDeleted('ch:' + ch.id, ch));
  data.queues = (data.queues || []).filter(q => !isQueueDeletedByLog(delLog, q));
  if (!data.queues.length) {
    data.queues = [{ id: 'qmain', name: 'صف اصلی', items: [] }];
  }
  if (!data.queues.some(q => q.id === data.activeQueue)) {
    data.activeQueue = data.queues[0].id;
  }
  for (const q of data.queues) {
    q.items = (q.items || []).filter(x => !isQueueItemDeletedByLog(delLog, q.id, x));
  }
  return data;
}

export function mergeTombstones(target: AppData, source?: Partial<AppData> | null): AppData {
  const out = normalizeAppData(target);
  const srcLog = source?.deletedLog;
  if (srcLog && typeof srcLog === 'object') {
    for (const [k, rawTs] of Object.entries(srcLog)) {
      const ts = Number(rawTs) || 0;
      if (ts > (out.deletedLog[k] || 0)) {
        out.deletedLog[k] = ts;
      }
    }
  }
  return pruneDeletedItems(normalizeAppData(out));
}

export function reorderListItem<T>(list: T[], fromIdx: number, toIdx: number): T[] {
  if (
    !Array.isArray(list) ||
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= list.length ||
    toIdx >= list.length
  ) {
    return Array.isArray(list) ? list.slice() : [];
  }
  const copy = list.slice();
  const [item] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, item);
  return copy;
}

export function mergeLibraryStates(localData: Partial<AppData>, cloudData: Partial<AppData>): AppData {
  const a = normalizeAppData(JSON.parse(JSON.stringify(localData || {})));
  const b = normalizeAppData(JSON.parse(JSON.stringify(cloudData || {})));
  const merged = normalizeAppData(JSON.parse(JSON.stringify(b)));

  const delLog: Record<string, number> = { ...(merged.deletedLog || {}) };
  for (const [k, ts] of Object.entries(a.deletedLog || {})) {
    if (ts > (delLog[k] || 0)) delLog[k] = ts;
  }
  merged.deletedLog = delLog;

  const isDeleted = (key: string, item: any, extraKey?: string) => {
    const delTs = Math.max(delLog[key] || 0, extraKey ? delLog[extraKey] || 0 : 0);
    if (!delTs) return false;
    const itemTs = Date.parse((item && (item.addedAt || item.extractedAt)) || '') || 0;
    return delTs >= itemTs;
  };

  const catSet = new Set(merged.categories);
  for (let i = 0; i < a.categories.length; i++) {
    const c = a.categories[i];
    if (!catSet.has(c)) {
      catSet.add(c);
      merged.categories.push(c);
    }
    if (!merged.categoryColors[c] && a.categoryColors[c]) merged.categoryColors[c] = a.categoryColors[c];
    if (!merged.categoryIcons[c] && a.categoryIcons[c]) merged.categoryIcons[c] = a.categoryIcons[c];
  }

  const chCatSet = new Set(merged.channelCategories);
  for (let i = 0; i < a.channelCategories.length; i++) {
    const c = a.channelCategories[i];
    if (!chCatSet.has(c)) {
      chCatSet.add(c);
      merged.channelCategories.push(c);
    }
    if (!merged.channelCategoryColors[c] && a.channelCategoryColors[c]) {
      merged.channelCategoryColors[c] = a.channelCategoryColors[c];
    }
    if (!merged.channelCategoryIcons[c] && a.channelCategoryIcons[c]) {
      merged.channelCategoryIcons[c] = a.channelCategoryIcons[c];
    }
  }

  merged.savedVideos = merged.savedVideos.filter(v => !isDeleted('v:' + v.id, v));
  const savedMap = new Map(merged.savedVideos.map(v => [v.id, v]));
  for (let i = 0; i < a.savedVideos.length; i++) {
    const v = a.savedVideos[i];
    if (isDeleted('v:' + v.id, v)) continue;
    if (!savedMap.has(v.id)) {
      merged.savedVideos.push(v);
      savedMap.set(v.id, v);
    } else {
      const ex = savedMap.get(v.id)!;
      const exCatTs = parseIsoMs(ex.catsUpdatedAt);
      const vCatTs = parseIsoMs(v.catsUpdatedAt);
      if (exCatTs === 0 && vCatTs === 0) {
        setVideoCats(ex, [...videoCats(ex), ...videoCats(v)]);
      } else if (vCatTs >= exCatTs) {
        setVideoCats(ex, videoCats(v));
        ex.catsUpdatedAt = v.catsUpdatedAt || ex.catsUpdatedAt;
      }
      const exUpdTs = Math.max(parseIsoMs(ex.updatedAt), exCatTs);
      const vUpdTs = Math.max(parseIsoMs(v.updatedAt), vCatTs);
      if (isFallbackVideoTitle(ex.title, ex.id) && v.title && !isFallbackVideoTitle(v.title, v.id)) {
        ex.title = v.title;
      } else if (vUpdTs > exUpdTs && v.title && !isFallbackVideoTitle(v.title, v.id)) {
        ex.title = v.title;
      }
      if (vUpdTs > exUpdTs && v.priority !== undefined) {
        ex.priority = v.priority;
      }
      const nextUpd = maxIsoStr(ex.updatedAt, v.updatedAt);
      if (nextUpd) ex.updatedAt = nextUpd;
      if (!ex.channel && v.channel) ex.channel = v.channel;
      if (!ex.channelUrl && v.channelUrl) ex.channelUrl = v.channelUrl;
      if (typeof v.viewCount === 'number' && (typeof ex.viewCount !== 'number' || v.viewCount > ex.viewCount)) {
        ex.viewCount = v.viewCount;
      }
    }
  }

  merged.previewQueue = merged.previewQueue.filter(
    v => !savedMap.has(v.id) && !isDeleted('v:' + v.id, v, 'pv:' + v.id)
  );
  const prevMap = new Map(merged.previewQueue.map(v => [v.id, v]));
  for (let i = 0; i < a.previewQueue.length; i++) {
    const v = a.previewQueue[i];
    if (savedMap.has(v.id) || isDeleted('v:' + v.id, v, 'pv:' + v.id)) continue;
    if (!prevMap.has(v.id)) {
      merged.previewQueue.push(v);
      prevMap.set(v.id, v);
    } else {
      const ex = prevMap.get(v.id)!;
      const exCatTs = parseIsoMs(ex.catsUpdatedAt);
      const vCatTs = parseIsoMs(v.catsUpdatedAt);
      if (exCatTs > 0 || vCatTs > 0) {
        if (vCatTs >= exCatTs) {
          if (Array.isArray(v.categories) && v.categories.length) {
            setPreviewCats(ex, v.categories);
          } else if (v.category) {
            ex.category = v.category;
            delete ex.categories;
          } else {
            delete ex.categories;
            delete ex.category;
          }
          ex.catsUpdatedAt = v.catsUpdatedAt || ex.catsUpdatedAt;
        }
      } else if ((Array.isArray(v.categories) && v.categories.length) || v.category) {
        if ((!Array.isArray(ex.categories) || !ex.categories.length) && !ex.category) {
          setPreviewCats(ex, previewCats(v));
        } else {
          setPreviewCats(ex, [...previewCats(ex), ...previewCats(v)]);
        }
      }
      const exUpdTs = Math.max(parseIsoMs(ex.updatedAt), exCatTs);
      const vUpdTs = Math.max(parseIsoMs(v.updatedAt), vCatTs);
      if (isFallbackVideoTitle(ex.title, ex.id) && v.title && !isFallbackVideoTitle(v.title, v.id)) {
        ex.title = v.title;
      } else if (vUpdTs > exUpdTs && v.title && !isFallbackVideoTitle(v.title, v.id)) {
        ex.title = v.title;
      }
      if (vUpdTs > exUpdTs && v.priority !== undefined) {
        ex.priority = v.priority;
      }
      const nextUpd = maxIsoStr(ex.updatedAt, v.updatedAt);
      if (nextUpd) ex.updatedAt = nextUpd;
      if (!ex.channel && v.channel) ex.channel = v.channel;
      if (!ex.channelUrl && v.channelUrl) ex.channelUrl = v.channelUrl;
      if (typeof v.viewCount === 'number' && (typeof ex.viewCount !== 'number' || v.viewCount > ex.viewCount)) {
        ex.viewCount = v.viewCount;
      }
    }
  }

  merged.playlists = merged.playlists.filter(p => !isDeleted('pl:' + p.id, p));
  const plSet = new Set(merged.playlists.map(p => p.id));
  for (let i = 0; i < a.playlists.length; i++) {
    const p = a.playlists[i];
    if (!isDeleted('pl:' + p.id, p) && !plSet.has(p.id)) {
      merged.playlists.push(p);
      plSet.add(p.id);
    }
  }

  merged.channels = merged.channels.filter(ch => !isDeleted('ch:' + ch.id, ch));
  const chMap = new Map(merged.channels.map(c => [c.id, c]));
  for (let i = 0; i < a.channels.length; i++) {
    const ch = a.channels[i];
    if (isDeleted('ch:' + ch.id, ch)) continue;
    if (!chMap.has(ch.id)) {
      merged.channels.push(ch);
      chMap.set(ch.id, ch);
    } else {
      const ex = chMap.get(ch.id)!;
      const exCatTs = parseIsoMs(ex.catsUpdatedAt);
      const chCatTs = parseIsoMs(ch.catsUpdatedAt);
      if (exCatTs === 0 && chCatTs === 0) {
        setVideoCats(ex, [...videoCats(ex), ...videoCats(ch)]);
      } else if (chCatTs >= exCatTs) {
        setVideoCats(ex, videoCats(ch));
        ex.catsUpdatedAt = ch.catsUpdatedAt || ex.catsUpdatedAt;
      }
      const exUpdTs = Math.max(parseIsoMs(ex.updatedAt), exCatTs);
      const chUpdTs = Math.max(parseIsoMs(ch.updatedAt), chCatTs);
      if (chUpdTs > exUpdTs) {
        if (ch.priority !== undefined) ex.priority = ch.priority;
        if (ch.name) ex.name = ch.name;
        if (ch.url) ex.url = ch.url;
        if (ch.thumb) ex.thumb = ch.thumb;
      }
      const nextUpd = maxIsoStr(ex.updatedAt, ch.updatedAt);
      if (nextUpd) ex.updatedAt = nextUpd;
      if (!ex.channelId && ch.channelId) ex.channelId = ch.channelId;
      if (!ex.handle && ch.handle) ex.handle = ch.handle;
      if (!ex.thumb && ch.thumb) ex.thumb = ch.thumb;
    }
  }

  for (const [k, val] of Object.entries(a.watchProgress)) {
    merged.watchProgress[k] = Math.max(merged.watchProgress[k] || 0, val || 0);
  }

  merged.queues = merged.queues
    .filter(q => !isQueueDeletedByLog(delLog, q))
    .map(q => ({
      ...q,
      items: (q.items || []).filter(x => !isQueueItemDeletedByLog(delLog, q.id, x)),
    }));
  const qMap = new Map(merged.queues.map(q => [q.id, q]));
  for (let i = 0; i < a.queues.length; i++) {
    const aq = a.queues[i];
    if (isQueueDeletedByLog(delLog, aq)) continue;
    const filteredItems = (aq.items || []).filter(x => !isQueueItemDeletedByLog(delLog, aq.id, x));
    const mq = qMap.get(aq.id);
    if (!mq) {
      const nextQ = { ...aq, items: filteredItems };
      merged.queues.push(nextQ);
      qMap.set(aq.id, nextQ);
    } else {
      if (!mq.createdAt && aq.createdAt) mq.createdAt = aq.createdAt;
      const itemById = new Map(mq.items.map(x => [x.id, x]));
      for (let j = 0; j < filteredItems.length; j++) {
        const candidate = filteredItems[j];
        const existing = itemById.get(candidate.id);
        if (!existing) {
          mq.items.push(candidate);
          itemById.set(candidate.id, candidate);
        } else {
          const exTs = Date.parse(queueItemTsStr(existing)) || 0;
          const candTs = Date.parse(queueItemTsStr(candidate)) || 0;
          if (candTs > exTs && candidate.queuedAt) {
            existing.queuedAt = candidate.queuedAt;
          }
        }
      }
    }
  }
  return pruneDeletedItems(normalizeAppData(merged));
}

export interface GistKnownItemsSnapshot {
  v: Record<string, string>;
  pv: Record<string, string>;
  pl: Record<string, string>;
  ch: Record<string, string>;
  q?: Record<string, string>;
  qi?: Record<string, string>;
  vCats?: Record<string, string>;
  pvCats?: Record<string, string>;
  chCats?: Record<string, string>;
  catList?: string[];
  chCatList?: string[];
  catMeta?: Record<string, string>;
  chCatMeta?: Record<string, string>;
}

function itemTimestampStr(item?: { addedAt?: string; extractedAt?: string } | null): string {
  return String((item && (item.addedAt || item.extractedAt)) || '');
}

export function extractKnownItemsSnapshot(data: Partial<AppData> | null | undefined): GistKnownItemsSnapshot {
  const d = normalizeAppData(data || {});
  const v: Record<string, string> = {};
  const pv: Record<string, string> = {};
  const pl: Record<string, string> = {};
  const ch: Record<string, string> = {};
  const q: Record<string, string> = {};
  const qi: Record<string, string> = {};
  const vCats: Record<string, string> = {};
  const pvCats: Record<string, string> = {};
  const chCats: Record<string, string> = {};
  for (const item of d.savedVideos) {
    if (item?.id) {
      v[item.id] = itemTimestampStr(item);
      vCats[item.id] = canonCatsStr(videoCats(item));
    }
  }
  for (const item of d.previewQueue) {
    if (item?.id) {
      pv[item.id] = itemTimestampStr(item);
      pvCats[item.id] = previewCatsCanon(item);
    }
  }
  for (const item of d.playlists) {
    if (item?.id) pl[item.id] = itemTimestampStr(item);
  }
  for (const item of d.channels) {
    if (item?.id) {
      ch[item.id] = itemTimestampStr(item);
      chCats[item.id] = canonCatsStr(videoCats(item));
    }
  }
  for (const queue of d.queues) {
    if (!queue?.id) continue;
    q[queue.id] = String(queue.createdAt || '');
    for (const item of queue.items || []) {
      if (item?.id) qi[`${queue.id}::${item.id}`] = queueItemTsStr(item);
    }
  }
  const catMeta: Record<string, string> = {};
  for (const c of d.categories) {
    catMeta[c] = `${d.categoryColors[c] || ''}|${d.categoryIcons[c] || ''}`;
  }
  const chCatMeta: Record<string, string> = {};
  for (const c of d.channelCategories) {
    chCatMeta[c] = `${d.channelCategoryColors[c] || ''}|${d.channelCategoryIcons[c] || ''}`;
  }
  return {
    v,
    pv,
    pl,
    ch,
    q,
    qi,
    vCats,
    pvCats,
    chCats,
    catList: d.categories.slice(),
    chCatList: d.channelCategories.slice(),
    catMeta,
    chCatMeta,
  };
}

function sortRecordKeys<T>(rec: Record<string, T> | undefined): Record<string, T> {
  const out: Record<string, T> = {};
  if (!rec || typeof rec !== 'object') return out;
  for (const k of Object.keys(rec).sort()) {
    out[k] = rec[k];
  }
  return out;
}

export function computeLibraryFingerprint(data: Partial<AppData> | null | undefined): string {
  const d = normalizeAppData(JSON.parse(JSON.stringify(data || {})));
  return JSON.stringify({
    savedVideos: d.savedVideos,
    previewQueue: d.previewQueue,
    playlists: d.playlists,
    channels: d.channels,
    queues: d.queues,
    categories: d.categories,
    categoryColors: sortRecordKeys(d.categoryColors),
    categoryIcons: sortRecordKeys(d.categoryIcons),
    channelCategories: d.channelCategories,
    channelCategoryColors: sortRecordKeys(d.channelCategoryColors),
    channelCategoryIcons: sortRecordKeys(d.channelCategoryIcons),
    lastCategory: d.lastCategory,
    lastChannelCategory: d.lastChannelCategory,
    activeQueue: d.activeQueue,
    watchProgress: sortRecordKeys(d.watchProgress),
    deletedLog: sortRecordKeys(d.deletedLog),
  });
}

export function reconcileGistSyncState(
  localData: Partial<AppData>,
  remoteData: Partial<AppData>,
  baseKnown?: GistKnownItemsSnapshot | null,
  nowMs?: number
): { merged: AppData; needsRemoteWrite: boolean } {
  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  const a = normalizeAppData(JSON.parse(JSON.stringify(localData || {})));
  const b = normalizeAppData(JSON.parse(JSON.stringify(remoteData || {})));
  const remoteBaselineFingerprint = computeLibraryFingerprint(b);

  const delLog: Record<string, number> = { ...(b.deletedLog || {}) };
  for (const [k, rawTs] of Object.entries(a.deletedLog || {})) {
    const ts = Number(rawTs) || 0;
    if (ts > (delLog[k] || 0)) delLog[k] = ts;
  }

  const aSavedIds = new Set(a.savedVideos.map(x => x.id));
  const aPreviewIds = new Set(a.previewQueue.map(x => x.id));
  const aPlaylistIds = new Set(a.playlists.map(x => x.id));
  const aChannelIds = new Set(a.channels.map(x => x.id));
  const aQueueIds = new Set(a.queues.map(q => q.id));
  const aQueueItemMap = new Map<string, Set<string>>();
  for (const q of a.queues) {
    aQueueItemMap.set(q.id, new Set((q.items || []).map(x => x.id)));
  }

  const bSavedIds = new Set(b.savedVideos.map(x => x.id));
  const bPreviewIds = new Set(b.previewQueue.map(x => x.id));
  const bPlaylistIds = new Set(b.playlists.map(x => x.id));
  const bChannelIds = new Set(b.channels.map(x => x.id));
  const bQueueIds = new Set(b.queues.map(q => q.id));
  const bQueueItemMap = new Map<string, Set<string>>();
  for (const q of b.queues) {
    bQueueItemMap.set(q.id, new Set((q.items || []).map(x => x.id)));
  }

  // Protect local deletions against clock-skewed remote timestamps:
  // If local explicitly deleted an item (or dropped it since baseKnown) AND remote still holds the exact
  // pre-existing base timestamp (or local has a tombstone with matching base item), bump tombstone above remote itemTs.
  const protectLocalDelete = (
    items: Array<{ id: string; addedAt?: string; extractedAt?: string }>,
    localPresentIds: Set<string>,
    keyPrefix: 'v:' | 'pv:' | 'pl:' | 'ch:',
    baseMap: Record<string, string> | undefined,
    extraPrefix?: 'v:'
  ) => {
    for (const item of items) {
      if (!item?.id || localPresentIds.has(item.id)) continue;
      const key = keyPrefix + item.id;
      const extraKey = extraPrefix ? extraPrefix + item.id : undefined;
      const hasLocalTombstone = Boolean(
        a.deletedLog[key] || (extraKey && a.deletedLog[extraKey])
      );
      const baseTsStr = baseMap && Object.prototype.hasOwnProperty.call(baseMap, item.id) ? baseMap[item.id] : undefined;
      const remoteTsStr = itemTimestampStr(item);
      const sameAsBase = baseTsStr !== undefined && baseTsStr === remoteTsStr;
      if (hasLocalTombstone && (sameAsBase || !remoteTsStr)) {
        const targetKey = extraKey && a.deletedLog[extraKey] && !a.deletedLog[key] ? extraKey : key;
        delLog[targetKey] = Math.max(delLog[targetKey] || 0, computeDeletionTs(item, a.deletedLog[targetKey] || 0, now));
      } else if (!hasLocalTombstone && sameAsBase) {
        delLog[key] = Math.max(delLog[key] || 0, computeDeletionTs(item, 0, now));
      }
    }
  };

  protectLocalDelete(b.savedVideos, aSavedIds, 'v:', baseKnown?.v);
  protectLocalDelete(b.previewQueue, aPreviewIds, 'pv:', baseKnown?.pv, 'v:');
  protectLocalDelete(b.playlists, aPlaylistIds, 'pl:', baseKnown?.pl);
  protectLocalDelete(b.channels, aChannelIds, 'ch:', baseKnown?.ch);

  // Protect local queue and queue-item deletions against clock-skewed remote timestamps
  for (const rq of b.queues) {
    if (!rq?.id) continue;
    if (!aQueueIds.has(rq.id)) {
      const qKey = 'q:' + rq.id;
      const hasTomb = Boolean(a.deletedLog[qKey]);
      const baseCreated = baseKnown?.q && Object.prototype.hasOwnProperty.call(baseKnown.q, rq.id) ? baseKnown.q[rq.id] : undefined;
      const remoteCreated = String(rq.createdAt || '');
      const sameAsBase = baseCreated !== undefined && baseCreated === remoteCreated;
      if ((hasTomb && (sameAsBase || !remoteCreated)) || (!hasTomb && sameAsBase)) {
        let maxItemTs = 0;
        for (const it of rq.items || []) {
          const ts = Date.parse(queueItemTsStr(it)) || 0;
          if (ts > maxItemTs) maxItemTs = ts;
        }
        delLog[qKey] = Math.max(
          delLog[qKey] || 0,
          computeDeletionTs({ addedAt: rq.createdAt }, a.deletedLog[qKey] || 0, now),
          maxItemTs + 1000
        );
      }
    }
    const localItemsInQ = aQueueItemMap.get(rq.id) || new Set<string>();
    for (const item of rq.items || []) {
      if (!item?.id || localItemsInQ.has(item.id)) continue;
      const qiKey = `qi:${rq.id}:${item.id}`;
      const vKey = `v:${item.id}`;
      const hasTomb = Boolean(a.deletedLog[qiKey] || a.deletedLog[vKey]);
      const mapKey = `${rq.id}::${item.id}`;
      const baseTsStr = baseKnown?.qi && Object.prototype.hasOwnProperty.call(baseKnown.qi, mapKey) ? baseKnown.qi[mapKey] : undefined;
      const remoteTsStr = queueItemTsStr(item);
      const sameAsBase = baseTsStr !== undefined && baseTsStr === remoteTsStr;
      if (hasTomb && (sameAsBase || !remoteTsStr)) {
        const targetKey = a.deletedLog[vKey] && !a.deletedLog[qiKey] ? vKey : qiKey;
        delLog[targetKey] = Math.max(
          delLog[targetKey] || 0,
          computeDeletionTs({ addedAt: remoteTsStr }, a.deletedLog[targetKey] || 0, now)
        );
      } else if (!hasTomb && sameAsBase) {
        delLog[qiKey] = Math.max(
          delLog[qiKey] || 0,
          computeDeletionTs({ addedAt: remoteTsStr }, 0, now)
        );
      }
    }
  }

  // Propagate remote deletions when an item existed in baseKnown and was removed from remote
  if (baseKnown) {
    const propagateRemoteDelete = (
      localItems: Array<{ id: string; addedAt?: string; extractedAt?: string }>,
      remotePresentIds: Set<string>,
      keyPrefix: 'v:' | 'pv:' | 'pl:' | 'ch:',
      baseMap: Record<string, string> | undefined,
      alsoSkipIfRemoteIds?: Set<string>
    ) => {
      if (!baseMap) return;
      for (const item of localItems) {
        if (!item?.id) continue;
        if (remotePresentIds.has(item.id)) continue;
        if (alsoSkipIfRemoteIds && alsoSkipIfRemoteIds.has(item.id)) continue;
        if (!Object.prototype.hasOwnProperty.call(baseMap, item.id)) continue;
        const baseTsStr = baseMap[item.id] || '';
        const localTsStr = itemTimestampStr(item);
        const baseMs = Date.parse(baseTsStr) || 0;
        const localMs = Date.parse(localTsStr) || 0;
        if (localTsStr === baseTsStr || localMs <= baseMs) {
          const key = keyPrefix + item.id;
          if (!delLog[key] || delLog[key] < localMs) {
            delLog[key] = Math.max(delLog[key] || 0, computeDeletionTs(item, delLog[key] || 0, now));
          }
        }
      }
    };

    propagateRemoteDelete(a.savedVideos, bSavedIds, 'v:', baseKnown.v);
    propagateRemoteDelete(a.previewQueue, bPreviewIds, 'pv:', baseKnown.pv, bSavedIds);
    propagateRemoteDelete(a.playlists, bPlaylistIds, 'pl:', baseKnown.pl);
    propagateRemoteDelete(a.channels, bChannelIds, 'ch:', baseKnown.ch);

    if (baseKnown.q) {
      for (const lq of a.queues) {
        if (!lq?.id || bQueueIds.has(lq.id)) continue;
        if (!Object.prototype.hasOwnProperty.call(baseKnown.q, lq.id)) continue;
        const baseCreatedStr = baseKnown.q[lq.id] || '';
        const localCreatedStr = String(lq.createdAt || '');
        const baseMs = Date.parse(baseCreatedStr) || 0;
        const localMs = Date.parse(localCreatedStr) || 0;
        if (localCreatedStr === baseCreatedStr || localMs <= baseMs) {
          const qKey = 'q:' + lq.id;
          let maxItemTs = 0;
          for (const it of lq.items || []) {
            const ts = Date.parse(queueItemTsStr(it)) || 0;
            if (ts > maxItemTs) maxItemTs = ts;
          }
          if (!delLog[qKey] || delLog[qKey] < Math.max(localMs, maxItemTs)) {
            delLog[qKey] = Math.max(
              delLog[qKey] || 0,
              computeDeletionTs({ addedAt: lq.createdAt }, delLog[qKey] || 0, now),
              maxItemTs + 1000
            );
          }
        }
      }
    }

    if (baseKnown.qi) {
      for (const lq of a.queues) {
        if (!lq?.id) continue;
        const remoteItemsInQ = bQueueItemMap.get(lq.id) || new Set<string>();
        for (const item of lq.items || []) {
          if (!item?.id || remoteItemsInQ.has(item.id)) continue;
          const mapKey = `${lq.id}::${item.id}`;
          if (!Object.prototype.hasOwnProperty.call(baseKnown.qi, mapKey)) continue;
          const baseTsStr = baseKnown.qi[mapKey] || '';
          const localTsStr = queueItemTsStr(item);
          const baseMs = Date.parse(baseTsStr) || 0;
          const localMs = Date.parse(localTsStr) || 0;
          if (localTsStr === baseTsStr || localMs <= baseMs) {
            const qiKey = `qi:${lq.id}:${item.id}`;
            if (!delLog[qiKey] || delLog[qiKey] < localMs) {
              delLog[qiKey] = Math.max(
                delLog[qiKey] || 0,
                computeDeletionTs({ addedAt: localTsStr }, delLog[qiKey] || 0, now)
              );
            }
          }
        }
      }
    }
  }

  a.deletedLog = { ...delLog };
  b.deletedLog = { ...delLog };

  const prunedA = pruneDeletedItems(a);
  const prunedB = pruneDeletedItems(b);

  // 3-way category reconciliation: ensure an uncheck/edit since baseKnown wins over an untouched stale side even under clock skew
  if (baseKnown) {
    const reconcileCatsList = <T extends { id: string; catsUpdatedAt?: string }>(
      localItems: T[],
      remoteItems: T[],
      baseMap: Record<string, string> | undefined,
      getCanon: (item: T) => string
    ) => {
      if (!baseMap) return;
      const remoteById = new Map(remoteItems.map(x => [x.id, x]));
      for (const localItem of localItems) {
        if (!localItem?.id || !Object.prototype.hasOwnProperty.call(baseMap, localItem.id)) continue;
        const remoteItem = remoteById.get(localItem.id);
        if (!remoteItem) continue;
        const baseCats = baseMap[localItem.id];
        const localCanon = getCanon(localItem);
        const remoteCanon = getCanon(remoteItem);
        if (localCanon === remoteCanon) continue;
        const localTs = parseIsoMs(localItem.catsUpdatedAt);
        const remoteTs = parseIsoMs(remoteItem.catsUpdatedAt);
        if (remoteCanon === baseCats && localCanon !== baseCats) {
          localItem.catsUpdatedAt = new Date(Math.max(now, localTs, remoteTs + 1)).toISOString();
        } else if (localCanon === baseCats && remoteCanon !== baseCats) {
          remoteItem.catsUpdatedAt = new Date(Math.max(now, remoteTs, localTs + 1)).toISOString();
        }
      }
    };

    reconcileCatsList(prunedA.channels, prunedB.channels, baseKnown.chCats, it => canonCatsStr(videoCats(it)));
    reconcileCatsList(prunedA.savedVideos, prunedB.savedVideos, baseKnown.vCats, it => canonCatsStr(videoCats(it)));
    reconcileCatsList(prunedA.previewQueue, prunedB.previewQueue, baseKnown.pvCats, previewCatsCanon);
  }

  const merged = pruneDeletedItems(mergeLibraryStates(prunedA, prunedB));

  // 3-way reconciliation for category lists, colors, and icons so renames, deletes, and style edits stick
  if (baseKnown) {
    const applyCatDefReconcile = (
      localList: string[],
      localColors: Record<string, string>,
      localIcons: Record<string, string>,
      remoteList: string[],
      remoteColors: Record<string, string>,
      remoteIcons: Record<string, string>,
      baseList: string[] | undefined,
      baseMeta: Record<string, string> | undefined,
      mergedList: string[],
      mergedColors: Record<string, string>,
      mergedIcons: Record<string, string>
    ) => {
      if (!baseList || !baseList.length) return { list: mergedList, colors: mergedColors, icons: mergedIcons };
      const baseSet = new Set(baseList);
      const localSet = new Set(localList);
      const remoteSet = new Set(remoteList);

      const deletedLocally = new Set<string>();
      const deletedRemotely = new Set<string>();
      for (const c of baseList) {
        if (c === 'عمومی') continue;
        if (!localSet.has(c) && remoteSet.has(c)) deletedLocally.add(c);
        if (!remoteSet.has(c) && localSet.has(c)) deletedRemotely.add(c);
      }

      const nextList: string[] = [];
      const localOrderChanged = JSON.stringify(localList) !== JSON.stringify(baseList);
      const sourcePrimary = localOrderChanged ? localList : remoteList;
      const sourceSecondary = localOrderChanged ? remoteList : localList;
      const seen = new Set<string>();
      const pushIfValid = (c: string) => {
        if (!c || seen.has(c)) return;
        if (c !== 'عمومی' && (deletedLocally.has(c) || deletedRemotely.has(c))) return;
        if (!baseSet.has(c) || localSet.has(c) || remoteSet.has(c)) {
          seen.add(c);
          nextList.push(c);
        }
      };
      for (const c of sourcePrimary) pushIfValid(c);
      for (const c of sourceSecondary) pushIfValid(c);
      if (!seen.has('عمومی')) nextList.unshift('عمومی');

      const nextColors: Record<string, string> = {};
      const nextIcons: Record<string, string> = {};
      for (const c of nextList) {
        const bMeta = baseMeta ? baseMeta[c] : undefined;
        const lCol = localColors[c] || '';
        const lIco = localIcons[c] || '';
        const rCol = remoteColors[c] || '';
        const rIco = remoteIcons[c] || '';
        const lMeta = `${lCol}|${lIco}`;
        const rMeta = `${rCol}|${rIco}`;
        if (bMeta !== undefined && rMeta === bMeta && lMeta !== bMeta) {
          if (lCol) nextColors[c] = lCol;
          if (lIco) nextIcons[c] = lIco;
        } else if (bMeta !== undefined && lMeta === bMeta && rMeta !== bMeta) {
          if (rCol) nextColors[c] = rCol;
          if (rIco) nextIcons[c] = rIco;
        } else {
          const col = lCol || rCol || mergedColors[c];
          const ico = lIco || rIco || mergedIcons[c];
          if (col) nextColors[c] = col;
          if (ico) nextIcons[c] = ico;
        }
      }
      return { list: nextList, colors: nextColors, icons: nextIcons };
    };

    const vidRes = applyCatDefReconcile(
      prunedA.categories,
      prunedA.categoryColors,
      prunedA.categoryIcons,
      prunedB.categories,
      prunedB.categoryColors,
      prunedB.categoryIcons,
      baseKnown.catList,
      baseKnown.catMeta,
      merged.categories,
      merged.categoryColors,
      merged.categoryIcons
    );
    merged.categories = vidRes.list;
    merged.categoryColors = vidRes.colors;
    merged.categoryIcons = vidRes.icons;
    if (!merged.categories.includes(merged.lastCategory)) merged.lastCategory = 'عمومی';

    const chRes = applyCatDefReconcile(
      prunedA.channelCategories,
      prunedA.channelCategoryColors,
      prunedA.channelCategoryIcons,
      prunedB.channelCategories,
      prunedB.channelCategoryColors,
      prunedB.channelCategoryIcons,
      baseKnown.chCatList,
      baseKnown.chCatMeta,
      merged.channelCategories,
      merged.channelCategoryColors,
      merged.channelCategoryIcons
    );
    merged.channelCategories = chRes.list;
    merged.channelCategoryColors = chRes.colors;
    merged.channelCategoryIcons = chRes.icons;
    if (!merged.channelCategories.includes(merged.lastChannelCategory)) merged.lastChannelCategory = 'عمومی';
  }

  const needsRemoteWrite = computeLibraryFingerprint(merged) !== remoteBaselineFingerprint;
  return { merged, needsRemoteWrite };
}

export const FACTORY_RESET_KEY_PREFIXES = ['youtubeManager', 'ym'] as const;

export function shouldClearKeyOnFactoryReset(key: string): boolean {
  const k = String(key || '');
  if (!k) return false;
  return FACTORY_RESET_KEY_PREFIXES.some(prefix => k.startsWith(prefix));
}

export function collectFactoryResetKeys(keys: string[]): string[] {
  const out: string[] = [];
  for (const k of keys) {
    if (shouldClearKeyOnFactoryReset(k)) out.push(k);
  }
  return out;
}
