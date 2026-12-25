import type { AppData, ChannelItem, PlaylistItem, SearchHit, VideoItem } from './types';
import { normSearchText, videoCats } from './utils';

export function parsePriorityFilter(pt: string): { exact?: number; min?: number; max?: number } | null {
  const s = String(pt || '').trim();
  if (!s) return null;
  const dashIdx = s.indexOf('-', s.startsWith('-') ? 1 : 0);
  if (dashIdx > 0) {
    const aStr = s.slice(0, dashIdx).trim();
    const bStr = s.slice(dashIdx + 1).trim();
    if (aStr === '' || bStr === '') return null;
    const a = Number(aStr);
    const b = Number(bStr);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  const exact = Number(s);
  if (Number.isNaN(exact)) return null;
  return { exact };
}

export function filterVideos<T extends Partial<VideoItem>>(
  list: T[],
  priText: string,
  status: string,
  watchProgress: Record<string, number>,
  typeFilter = 'all',
  channelFilter = 'all',
  queryText = ''
): T[] {
  const priRule = parsePriorityFilter(priText);
  const progMap = watchProgress || {};
  const tf = typeFilter || 'all';
  const cf = channelFilter && channelFilter !== 'all' ? normSearchText(channelFilter) : '';
  const q = normSearchText(queryText);
  const out: T[] = [];
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (tf === 'short' && !v.short) continue;
    if (tf === 'video' && v.short) continue;
    const id = v.id || '';
    if (status === 'watched' && progMap[id] !== 100) continue;
    if (status === 'unwatched' && (progMap[id] || 0) >= 100) continue;
    if (cf) {
      const ch = normSearchText(v.channel || '');
      if (ch !== cf) continue;
    }
    if (q) {
      const title = normSearchText(v.title || '');
      const ch = normSearchText(v.channel || '');
      if (!title.includes(q) && !ch.includes(q)) continue;
    }
    if (priRule) {
      const p = v.priority || 0;
      if (priRule.exact !== undefined) {
        if (p !== priRule.exact) continue;
      } else if (p < (priRule.min ?? -Infinity) || p > (priRule.max ?? Infinity)) {
        continue;
      }
    }
    out.push(v);
  }
  return out;
}

export function sortVideos<T extends Partial<VideoItem>>(list: T[], mode: string): T[] {
  const decorated = list.map((v, i) => ({
    v,
    i,
    t: Date.parse(v.extractedAt || v.addedAt || '') || 0,
    p: v.priority || 0,
    vw: typeof v.viewCount === 'number' && Number.isFinite(v.viewCount) && v.viewCount >= 0 ? v.viewCount : null,
  }));
  if (mode === 'priority_desc') {
    decorated.sort((x, y) => y.p - x.p || y.i - x.i);
  } else if (mode === 'priority_asc') {
    decorated.sort((x, y) => x.p - y.p || y.i - x.i);
  } else if (mode === 'views_desc') {
    decorated.sort((x, y) => {
      if (x.vw === null && y.vw === null) return y.t - x.t || y.i - x.i;
      if (x.vw === null) return 1;
      if (y.vw === null) return -1;
      return y.vw - x.vw || y.t - x.t || y.i - x.i;
    });
  } else if (mode === 'views_asc') {
    decorated.sort((x, y) => {
      if (x.vw === null && y.vw === null) return y.t - x.t || y.i - x.i;
      if (x.vw === null) return 1;
      if (y.vw === null) return -1;
      return x.vw - y.vw || y.t - x.t || y.i - x.i;
    });
  } else if (mode === 'oldest') {
    decorated.sort((x, y) => x.t - y.t || x.i - y.i);
  } else {
    decorated.sort((x, y) => y.t - x.t || y.i - x.i);
  }
  return decorated.map(x => x.v);
}

export type PreviewGroupingMode = 'auto' | 'flat' | 'by_day';

export function groupPreviewBatches<T extends { batch?: string }>(
  filteredVideos: T[],
  sort: string,
  groupingMode: PreviewGroupingMode = 'auto'
): Array<[string, T[]]> {
  if (!filteredVideos.length) return [];
  const flatByAuto =
    groupingMode === 'auto' &&
    (sort.startsWith('priority') || sort.startsWith('views'));
  if (groupingMode === 'flat' || flatByAuto) {
    return [['', filteredVideos]];
  }
  const map = new Map<string, T[]>();
  for (let i = 0; i < filteredVideos.length; i++) {
    const v = filteredVideos[i];
    const key = v.batch || 'old';
    const arr = map.get(key);
    if (arr) arr.push(v);
    else map.set(key, [v]);
  }
  return [...map.entries()];
}

export function filterPlaylists<T extends Partial<PlaylistItem>>(
  playlists: T[],
  opts?: { query?: string; priority?: string; status?: string; sort?: string }
): T[] {
  const q = normSearchText(opts?.query || '');
  const priRule = parsePriorityFilter(opts?.priority || '');
  const st = opts?.status || 'all';
  const so = opts?.sort || 'newest';
  const list: Array<{ p: T; i: number; t: number; pr: number }> = [];
  for (let i = 0; i < playlists.length; i++) {
    const p = playlists[i];
    if (q) {
      const title = normSearchText(p.title || '');
      const ch = normSearchText(p.channel || '');
      if (!title.includes(q) && !ch.includes(q)) continue;
    }
    if (st === 'imp' && !p.importedAt) continue;
    if (st === 'notimp' && p.importedAt) continue;
    if (priRule) {
      const pr = p.priority || 0;
      if (priRule.exact !== undefined) {
        if (pr !== priRule.exact) continue;
      } else if (pr < (priRule.min ?? -Infinity) || pr > (priRule.max ?? Infinity)) {
        continue;
      }
    }
    list.push({ p, i, t: Date.parse(p.addedAt || '') || 0, pr: p.priority || 0 });
  }
  if (so === 'oldest') list.sort((x, y) => x.t - y.t || x.i - y.i);
  else if (so === 'priority_desc') list.sort((x, y) => y.pr - x.pr || y.i - x.i);
  else if (so === 'priority_asc') list.sort((x, y) => x.pr - y.pr || y.i - y.i);
  else if (so === 'name') list.sort((x, y) => (x.p.title || '').localeCompare(y.p.title || '', 'fa'));
  else if (so === 'count') list.sort((x, y) => (y.p.count || 0) - (x.p.count || 0));
  else list.sort((x, y) => y.t - x.t || y.i - x.i);
  return list.map(x => x.p);
}

export function computeCategoryCounts(savedVideos: Array<{ categories?: string[]; category?: string }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 0; i < savedVideos.length; i++) {
    const cs = videoCats(savedVideos[i]);
    for (let j = 0; j < cs.length; j++) {
      counts.set(cs[j], (counts.get(cs[j]) || 0) + 1);
    }
  }
  return counts;
}

export type CategoryFilterMode = 'all' | 'nonempty' | 'empty' | 'has_preview';
export type CategorySortMode = 'manual' | 'count_desc' | 'total_desc' | 'count_asc' | 'alpha';

export function filterAndSortCategories(
  categories: string[],
  savedCounts: Map<string, number>,
  previewCounts: Map<string, number>,
  opts?: { query?: string; filter?: CategoryFilterMode; sort?: CategorySortMode }
): string[] {
  const q = normSearchText(opts?.query || '');
  const filter = opts?.filter || 'all';
  const sort = opts?.sort || 'manual';

  const list = (categories || [])
    .map((name, idx) => {
      const saved = savedCounts.get(name) || 0;
      const preview = previewCounts.get(name) || 0;
      return { name, idx, saved, preview, total: saved + preview };
    })
    .filter(item => {
      if (q && !normSearchText(item.name).includes(q)) return false;
      if (filter === 'nonempty') return item.total > 0;
      if (filter === 'empty') return item.total === 0;
      if (filter === 'has_preview') return item.preview > 0;
      return true;
    });

  if (sort === 'count_desc') {
    list.sort((a, b) => b.saved - a.saved || b.total - a.total || a.idx - b.idx);
  } else if (sort === 'total_desc') {
    list.sort((a, b) => b.total - a.total || b.saved - a.saved || a.idx - b.idx);
  } else if (sort === 'count_asc') {
    list.sort((a, b) => a.saved - b.saved || a.total - b.total || a.idx - b.idx);
  } else if (sort === 'alpha') {
    list.sort((a, b) => a.name.localeCompare(b.name, 'fa') || a.idx - b.idx);
  }
  return list.map(x => x.name);
}

export function computeChannelCounts(list: Array<{ channel?: string }>): Array<{ name: string; count: number }> {
  const map = new Map<string, number>();
  for (let i = 0; i < (list || []).length; i++) {
    const ch = String(list[i]?.channel || '').trim();
    if (!ch) continue;
    map.set(ch, (map.get(ch) || 0) + 1);
  }
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fa'))
    .map(([name, count]) => ({ name, count }));
}

export function filterChannels<T extends Partial<ChannelItem>>(
  channels: T[],
  opts?: { category?: string; query?: string; sort?: string }
): T[] {
  const cat = opts?.category || 'all';
  const q = normSearchText(opts?.query || '');
  const sort = opts?.sort || 'newest';
  const list: Array<{ c: T; i: number; t: number; pr: number }> = [];
  for (let i = 0; i < (channels || []).length; i++) {
    const c = channels[i];
    const cats = videoCats(c);
    if (cat !== 'all' && !cats.includes(cat)) continue;
    if (q) {
      const nm = normSearchText(c.name || '');
      const h = normSearchText(c.handle || '');
      if (!nm.includes(q) && !h.includes(q)) continue;
    }
    list.push({ c, i, t: Date.parse(c.addedAt || '') || 0, pr: c.priority || 0 });
  }
  if (sort === 'name') list.sort((x, y) => (x.c.name || '').localeCompare(y.c.name || '', 'fa'));
  else if (sort === 'priority_desc') list.sort((x, y) => y.pr - x.pr || y.i - x.i);
  else list.sort((x, y) => y.t - x.t || y.i - x.i);
  return list.map(x => x.c);
}

export function searchLibraryAll(data: Partial<AppData> | null | undefined, query: string): SearchHit[] {
  const q = normSearchText(query);
  if (!q) return [];
  const d = data || {};
  const out: SearchHit[] = [];
  const seenVid = new Set<string>();

  const matchVideo = (v: VideoItem, kind: 'saved' | 'preview' | 'queue', whereLabel: string, extra: string) => {
    const title = normSearchText(v.title || '');
    const ch = normSearchText(v.channel || '');
    const id = String(v.id || '').toLowerCase();
    if (!title.includes(q) && !ch.includes(q) && !id.includes(q)) return;
    const score = title.startsWith(q) ? 3 : title.includes(q) ? 2 : 1;
    out.push({ kind, item: v, whereLabel, extra: extra || '', score });
  };

  const saved = Array.isArray(d.savedVideos) ? d.savedVideos : [];
  for (let i = 0; i < saved.length; i++) {
    seenVid.add(saved[i].id);
    matchVideo(saved[i], 'saved', '📁 آرشیو', videoCats(saved[i]).join('، '));
  }
  const prev = Array.isArray(d.previewQueue) ? d.previewQueue : [];
  for (let i = 0; i < prev.length; i++) {
    matchVideo(prev[i], 'preview', '📝 پیش‌نمایش', prev[i].batch || '');
  }
  const queues = Array.isArray(d.queues) ? d.queues : [];
  for (let i = 0; i < queues.length; i++) {
    const qObj = queues[i];
    const items = Array.isArray(qObj.items) ? qObj.items : [];
    for (let j = 0; j < items.length; j++) {
      if (!seenVid.has(items[j].id)) {
        matchVideo(items[j], 'queue', '📺 صف', qObj.name || '');
      }
    }
  }
  const pls = Array.isArray(d.playlists) ? d.playlists : [];
  for (let i = 0; i < pls.length; i++) {
    const p = pls[i];
    if (normSearchText(p.title || '').includes(q) || normSearchText(p.channel || '').includes(q)) {
      out.push({ kind: 'playlist', item: p, whereLabel: '📃 پلی‌لیست', extra: '', score: 1 });
    }
  }
  const chs = Array.isArray(d.channels) ? d.channels : [];
  for (let i = 0; i < chs.length; i++) {
    const c = chs[i];
    if (normSearchText(c.name || '').includes(q) || normSearchText(c.handle || '').includes(q)) {
      out.push({ kind: 'channel', item: c, whereLabel: '📡 کانال', extra: videoCats(c).join('، '), score: 1 });
    }
  }

  out.sort((a, b) => b.score - a.score);
  return out;
}
