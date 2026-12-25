import { VID_QUERY_RE } from '../core/parsers';
import type { ChannelItem, VideoItem } from '../core/types';
import { decodeHtml, getVideoThumbUrl, isFallbackVideoTitle } from '../core/utils';
import {
  buildYoutubeChannelUrl,
  parseChannelPageMeta,
  type DownloadOption,
} from '../ytHelpers';

export const INVID_MIRRORS = [
  'https://inv.nadeko.net',
  'https://yewtu.be',
  'https://invidious.nerdvpn.de',
];

export const PIPED_MIRRORS = [
  'https://pipedapi.kavin.rocks',
  'https://api.piped.private.coffee',
  'https://pipedapi.tokhmi.xyz',
];

export function getStoredApiKey(): string {
  try {
    return (localStorage.getItem('ymApiKey') || '').trim();
  } catch {
    return '';
  }
}

export function setStoredApiKey(key: string): void {
  try {
    localStorage.setItem('ymApiKey', key.trim());
  } catch {}
}

export function getStoredDlEndpoint(): string {
  try {
    return (localStorage.getItem('ymDlEndpoint') || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setStoredDlEndpoint(url: string): void {
  try {
    localStorage.setItem('ymDlEndpoint', url.trim().replace(/\/+$/, ''));
  } catch {}
}

export function getStoredYtCookie(): string {
  try {
    return (localStorage.getItem('ymYtCookie') || '').trim();
  } catch {
    return '';
  }
}

export function setStoredYtCookie(cookie: string): void {
  try {
    const clean = cookie.trim();
    if (clean) localStorage.setItem('ymYtCookie', clean);
    else localStorage.removeItem('ymYtCookie');
  } catch {}
}

export function isHttpOrigin(): boolean {
  return typeof location !== 'undefined' && /^https?:$/i.test(location.protocol);
}

export async function jget(url: string, ms = 12000): Promise<any> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

export async function jpost(url: string, body: unknown, ms = 18000): Promise<any> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: c.signal,
    });
    if (!r.ok) throw new Error(String(r.status));
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

export interface VideoMetaHit {
  id: string;
  title: string;
  channel: string;
  channelUrl: string;
  viewCount?: number;
}

export async function fetchVideosMetaApiBatch(
  ids: string[],
  onChunkDone?: (done: number) => void
): Promise<Map<string, VideoMetaHit>> {
  const key = getStoredApiKey();
  const map = new Map<string, VideoMetaHit>();
  if (!key || !ids.length) return map;
  for (let i = 0; i < ids.length; i += 50) {
    const slice = ids.slice(i, i + 50);
    try {
      const d = await jget(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${slice.join(',')}&key=${encodeURIComponent(key)}`,
        12000
      );
      (d.items || []).forEach((it: any) => {
        const s = it.snippet || {};
        const st = it.statistics || {};
        const vc = st.viewCount != null ? Number(st.viewCount) : undefined;
        map.set(it.id, {
          id: it.id,
          title: s.title || '',
          channel: s.channelTitle || '',
          channelUrl: s.channelId ? `https://www.youtube.com/channel/${s.channelId}` : '',
          viewCount: vc != null && Number.isFinite(vc) && vc >= 0 ? vc : undefined,
        });
      });
    } catch {
      // continue to next slice / fallback
    }
    if (onChunkDone) onChunkDone(Math.min(i + slice.length, ids.length));
  }
  return map;
}

export async function fetchVideosMetaServerBatch(
  ids: string[],
  onChunkDone?: (done: number) => void
): Promise<Map<string, VideoMetaHit>> {
  const map = new Map<string, VideoMetaHit>();
  if (!isHttpOrigin() || !ids.length) return map;
  for (let i = 0; i < ids.length; i += 10) {
    const slice = ids.slice(i, i + 10);
    try {
      const d = await jpost('/api/yt-videos-batch', { ids: slice }, 30000);
      const items = d?.items || {};
      for (const id of slice) {
        const hit = items[id];
        if (hit && (hit.title || hit.channel || typeof hit.viewCount === 'number')) {
          const cleanTitle = hit.title && !isFallbackVideoTitle(hit.title, id) ? hit.title : '';
          map.set(id, {
            id,
            title: cleanTitle,
            channel: hit.channel || '',
            channelUrl: hit.channelUrl || '',
            viewCount:
              typeof hit.viewCount === 'number' && Number.isFinite(hit.viewCount) && hit.viewCount >= 0
                ? hit.viewCount
                : undefined,
          });
        }
      }
    } catch {
      // fallback to individual fetches
    }
    if (onChunkDone) onChunkDone(Math.min(i + slice.length, ids.length));
  }
  return map;
}

async function fetchVideoPublicStats(id: string): Promise<Partial<VideoMetaHit> | null> {
  if (isHttpOrigin()) {
    try {
      const d = await jget(`/api/yt-video?id=${encodeURIComponent(id)}`, 8000);
      if (d && (d.title || d.channel || typeof d.viewCount === 'number')) return d;
    } catch {}
  }
  try {
    return await Promise.any(
      INVID_MIRRORS.map(async base => {
        const d = await jget(`${base}/api/v1/videos/${id}`, 4200);
        if (!d || (!d.title && !d.author && typeof d.viewCount !== 'number')) {
          throw new Error('empty');
        }
        return {
          title: d.title || '',
          channel: d.author || '',
          channelUrl: d.authorId ? `https://www.youtube.com/channel/${d.authorId}` : '',
          viewCount:
            typeof d.viewCount === 'number' && Number.isFinite(d.viewCount) && d.viewCount >= 0
              ? d.viewCount
              : undefined,
        };
      })
    );
  } catch {}

  try {
    return await Promise.any(
      PIPED_MIRRORS.map(async base => {
        const d = await jget(`${base}/streams/${id}`, 4200);
        if (!d || (!d.title && !d.uploader && typeof d.views !== 'number')) {
          throw new Error('empty');
        }
        return {
          title: d.title || '',
          channel: d.uploader || '',
          channelUrl: d.uploaderUrl ? `https://www.youtube.com${d.uploaderUrl}` : '',
          viewCount:
            typeof d.views === 'number' && Number.isFinite(d.views) && d.views >= 0
              ? d.views
              : undefined,
        };
      })
    );
  } catch {}

  return null;
}

export async function fetchVideoInfo(
  id: string,
  opts?: { withViews?: boolean }
): Promise<VideoItem> {
  const thumbnail = getVideoThumbUrl(id, 'mq');
  const wantViews = Boolean(opts?.withViews);

  if (getStoredApiKey()) {
    const m = await fetchVideosMetaApiBatch([id]);
    const hit = m.get(id);
    if (hit && hit.title && !isFallbackVideoTitle(hit.title, id)) {
      return {
        id,
        title: hit.title,
        channel: hit.channel || '',
        channelUrl: hit.channelUrl || '',
        viewCount: hit.viewCount,
        thumbnail,
        priority: 0,
      };
    }
  }

  let serverPartial: Partial<VideoItem> | null = null;
  if (isHttpOrigin()) {
    try {
      const d = await jget(`/api/yt-video?id=${encodeURIComponent(id)}`, 8500);
      if (d) {
        const realTitle = d.title && !isFallbackVideoTitle(d.title, id) ? decodeHtml(d.title) : '';
        const srvItem: VideoItem = {
          id,
          title: realTitle,
          channel: decodeHtml(d.channel || ''),
          channelUrl: d.channelUrl || '',
          viewCount:
            typeof d.viewCount === 'number' && Number.isFinite(d.viewCount) && d.viewCount >= 0
              ? d.viewCount
              : undefined,
          thumbnail,
          priority: 0,
        };
        if (realTitle && (!wantViews || srvItem.channel || typeof srvItem.viewCount === 'number')) {
          return srvItem;
        }
        serverPartial = srvItem;
      }
    } catch {}
  }

  const url = `https://www.youtube.com/watch?v=${id}`;
  let baseInfo: VideoItem | null =
    serverPartial && (serverPartial.title || serverPartial.channel || typeof serverPartial.viewCount === 'number')
      ? {
          id,
          title: serverPartial.title || '',
          channel: serverPartial.channel || '',
          channelUrl: serverPartial.channelUrl || '',
          viewCount: serverPartial.viewCount,
          thumbnail,
          priority: 0,
        }
      : null;

  if (!baseInfo || isFallbackVideoTitle(baseInfo.title, id) || !baseInfo.channel) {
    for (const ep of [
      `https://noembed.com/embed?url=${encodeURIComponent(url)}`,
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`,
    ]) {
      try {
        const data = await jget(ep, 6500);
        if (data && data.title && !isFallbackVideoTitle(data.title, id)) {
          if (!baseInfo) {
            baseInfo = {
              id,
              title: decodeHtml(data.title),
              channel: decodeHtml(data.author_name || ''),
              channelUrl: data.author_url || '',
              thumbnail,
              priority: 0,
            };
          } else {
            if (isFallbackVideoTitle(baseInfo.title, id)) baseInfo.title = decodeHtml(data.title);
            if (!baseInfo.channel && data.author_name) baseInfo.channel = decodeHtml(data.author_name);
            if (!baseInfo.channelUrl && data.author_url) baseInfo.channelUrl = data.author_url;
          }
          break;
        }
      } catch {}
    }
  }

  if (wantViews || !baseInfo || isFallbackVideoTitle(baseInfo.title, id) || !baseInfo.channel) {
    const pub = await fetchVideoPublicStats(id);
    if (pub) {
      const pubTitle = pub.title && !isFallbackVideoTitle(pub.title, id) ? decodeHtml(pub.title) : '';
      if (!baseInfo) {
        baseInfo = {
          id,
          title: pubTitle || `Video (ID: ${id})`,
          channel: decodeHtml(pub.channel || ''),
          channelUrl: pub.channelUrl || '',
          thumbnail,
          priority: 0,
        };
      } else {
        if (isFallbackVideoTitle(baseInfo.title, id) && pubTitle) baseInfo.title = pubTitle;
        if (!baseInfo.channel && pub.channel) baseInfo.channel = decodeHtml(pub.channel);
        if (!baseInfo.channelUrl && pub.channelUrl) baseInfo.channelUrl = pub.channelUrl;
      }
      if (typeof pub.viewCount === 'number' && typeof baseInfo.viewCount !== 'number') {
        baseInfo.viewCount = pub.viewCount;
      }
    }
  }

  if (baseInfo && !baseInfo.title) {
    baseInfo.title = `Video (ID: ${id})`;
  }

  return (
    baseInfo || {
      id,
      title: `Video (ID: ${id})`,
      channel: '',
      channelUrl: '',
      thumbnail,
      priority: 0,
    }
  );
}

/**
 * Fetches metadata for multiple videos as fast as possible:
 * 1) YouTube Data API batch (50/req) if API key is configured
 * 2) Backend `/api/yt-videos-batch` (10/req, cached + 6 server workers)
 * 3) Concurrent per-video fallback for any remaining misses
 */
export async function fetchVideosMetaSmart(
  ids: string[],
  onProgress?: (done: number, total: number) => void
): Promise<Map<string, VideoItem>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  const out = new Map<string, VideoItem>();
  if (!uniq.length) return out;
  const total = uniq.length;
  let remaining = uniq.slice();
  let doneCount = 0;

  const report = (n: number) => {
    doneCount = Math.min(total, n);
    if (onProgress) onProgress(doneCount, total);
  };
  report(0);

  if (getStoredApiKey()) {
    const apiMap = await fetchVideosMetaApiBatch(remaining, n => report(n));
    const nextRem: string[] = [];
    for (const id of remaining) {
      const hit = apiMap.get(id);
      if (hit && hit.title && !isFallbackVideoTitle(hit.title, id)) {
        out.set(id, {
          id,
          title: decodeHtml(hit.title),
          channel: decodeHtml(hit.channel || ''),
          channelUrl: hit.channelUrl || '',
          viewCount: hit.viewCount,
          thumbnail: getVideoThumbUrl(id, 'mq'),
          priority: 0,
        });
      } else {
        nextRem.push(id);
      }
    }
    remaining = nextRem;
    report(out.size);
  }

  if (remaining.length && isHttpOrigin()) {
    const srvMap = await fetchVideosMetaServerBatch(remaining, n => report(out.size + n));
    const nextRem: string[] = [];
    for (const id of remaining) {
      const hit = srvMap.get(id);
      if (hit && (hit.title || hit.channel || typeof hit.viewCount === 'number')) {
        const cleanTitle = hit.title && !isFallbackVideoTitle(hit.title, id) ? decodeHtml(hit.title) : '';
        out.set(id, {
          id,
          title: cleanTitle,
          channel: decodeHtml(hit.channel || ''),
          channelUrl: hit.channelUrl || '',
          viewCount: hit.viewCount,
          thumbnail: getVideoThumbUrl(id, 'mq'),
          priority: 0,
        });
        // If viewCount or real title is still missing, also try client fallback
        if (!cleanTitle || typeof hit.viewCount !== 'number') {
          nextRem.push(id);
        }
      } else {
        nextRem.push(id);
      }
    }
    remaining = nextRem;
    report(out.size);
  }

  if (remaining.length) {
    let idx = 0;
    const worker = async () => {
      while (idx < remaining.length) {
        const id = remaining[idx++];
        const info = await fetchVideoInfo(id, { withViews: true });
        const prev = out.get(id);
        if (prev) {
          const prevOk = prev.title && !isFallbackVideoTitle(prev.title, id);
          const infoOk = info.title && !isFallbackVideoTitle(info.title, id);
          out.set(id, {
            ...prev,
            title: prevOk ? prev.title : infoOk ? info.title : prev.title || info.title,
            channel: prev.channel || info.channel,
            channelUrl: prev.channelUrl || info.channelUrl,
            viewCount:
              typeof prev.viewCount === 'number'
                ? prev.viewCount
                : typeof info.viewCount === 'number'
                  ? info.viewCount
                  : undefined,
          });
        } else {
          out.set(id, info);
        }
        report(out.size);
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, remaining.length) }, worker));
  }

  for (const [id, item] of out.entries()) {
    if (!item.title) {
      item.title = `Video (ID: ${id})`;
    }
  }

  report(total);
  return out;
}

export interface PlaylistFetchedVideo {
  id: string;
  title: string;
  channel: string;
  channelUrl: string;
  viewCount?: number;
}

export interface PlaylistFetchResult {
  title: string;
  videos: PlaylistFetchedVideo[];
}

async function plViaApi(id: string, key: string): Promise<PlaylistFetchResult> {
  const out: PlaylistFetchResult = { title: '', videos: [] };
  try {
    try {
      const m = await jget(
        `https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=${encodeURIComponent(id)}&key=${encodeURIComponent(key)}`
      );
      out.title = m.items?.[0]?.snippet?.title || '';
    } catch {}
    let tok = '';
    do {
      const d = await jget(
        `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(id)}&key=${encodeURIComponent(key)}${tok ? '&pageToken=' + encodeURIComponent(tok) : ''}`,
        15000
      );
      (d.items || []).forEach((it: any) => {
        const s = it.snippet || {};
        const vid = s.resourceId?.videoId;
        if (!vid || /^(Private|Deleted) video$/i.test(s.title || '')) return;
        out.videos.push({
          id: vid,
          title: s.title || `Video (ID: ${vid})`,
          channel: s.videoOwnerChannelTitle || s.channelTitle || '',
          channelUrl: s.videoOwnerChannelId
            ? `https://www.youtube.com/channel/${s.videoOwnerChannelId}`
            : '',
        });
      });
      tok = d.nextPageToken || '';
    } while (tok);
    if (out.videos.length) {
      const stats = await fetchVideosMetaApiBatch(out.videos.map(v => v.id));
      out.videos.forEach(v => {
        const hit = stats.get(v.id);
        if (hit && typeof hit.viewCount === 'number') v.viewCount = hit.viewCount;
      });
    }
  } catch (e: any) {
    throw new Error('API:' + (e?.message || e));
  }
  return out;
}

async function plViaPublic(id: string): Promise<PlaylistFetchResult> {
  for (const base of PIPED_MIRRORS) {
    try {
      const d = await jget(`${base}/playlists/${encodeURIComponent(id)}`, 15000);
      const vids: PlaylistFetchedVideo[] = [];
      const add = (a: any[]) =>
        (a || []).forEach(s => {
          const m = (s.url || '').match(VID_QUERY_RE);
          if (m) {
            vids.push({
              id: m[1],
              title: decodeHtml(s.title || `Video (ID: ${m[1]})`),
              channel: decodeHtml(s.uploaderName || ''),
              channelUrl: s.uploaderUrl ? 'https://www.youtube.com' + s.uploaderUrl : '',
              viewCount:
                typeof s.views === 'number' && Number.isFinite(s.views) && s.views >= 0
                  ? s.views
                  : undefined,
            });
          }
        });
      add(d.relatedStreams);
      let np = d.nextpage;
      let g = 0;
      while (np && g++ < 60) {
        const n = await jget(
          `${base}/nextpage/playlists/${encodeURIComponent(id)}?nextpage=${encodeURIComponent(np)}`,
          15000
        );
        add(n.relatedStreams);
        np = n.nextpage;
      }
      if (vids.length) return { title: decodeHtml(d.name || ''), videos: vids };
    } catch {}
  }

  for (const base of INVID_MIRRORS) {
    try {
      const vids: PlaylistFetchedVideo[] = [];
      let title = '';
      for (let p = 1; p <= 60; p++) {
        const d = await jget(`${base}/api/v1/playlists/${encodeURIComponent(id)}?page=${p}`, 15000);
        title = title || decodeHtml(d.title || '');
        const arr = d.videos || [];
        if (!arr.length) break;
        arr.forEach((s: any) => {
          if (s.videoId) {
            vids.push({
              id: s.videoId,
              title: decodeHtml(s.title || `Video (ID: ${s.videoId})`),
              channel: decodeHtml(s.author || ''),
              channelUrl: s.authorId ? `https://www.youtube.com/channel/${s.authorId}` : '',
              viewCount:
                typeof s.viewCount === 'number' && Number.isFinite(s.viewCount) && s.viewCount >= 0
                  ? s.viewCount
                  : undefined,
            });
          }
        });
        if (d.videoCount != null && vids.length >= d.videoCount) break;
      }
      if (vids.length) return { title, videos: vids };
    } catch {}
  }
  throw new Error('NO_SOURCE');
}

export async function fetchPlaylistData(id: string): Promise<PlaylistFetchResult> {
  const key = getStoredApiKey();
  let d: PlaylistFetchResult | null = null;
  let apiErr: unknown = null;
  if (key) {
    try {
      d = await plViaApi(id, key);
    } catch (e) {
      apiErr = e;
    }
  }
  if (!d || !d.videos.length) {
    try {
      d = await plViaPublic(id);
    } catch (e) {
      throw apiErr || e;
    }
  }
  const m = new Map<string, PlaylistFetchedVideo>();
  d.videos.forEach(v => {
    if (!m.has(v.id)) m.set(v.id, v);
  });
  d.videos = [...m.values()];
  if (!d.videos.length) throw new Error('EMPTY');
  return d;
}

export function playlistErrorText(e: unknown): string {
  const m = String((e as any)?.message || e);
  if (m === 'NO_SOURCE') {
    return 'سرورهای عمومی جواب ندادند. در تنظیمات یک کلید YouTube Data API (رایگان) وارد کن.';
  }
  if (m.startsWith('API:')) {
    return `خطای YouTube API (${m.slice(4)}): کلید یا دسترسی پلی‌لیست را بررسی کن (پلی‌لیست خصوصی خوانده نمی‌شود).`;
  }
  if (m === 'EMPTY') return 'پلی‌لیست خالی است یا خوانده نشد.';
  return 'خطا: ' + m;
}

export async function fetchPlaylistMeta(
  id: string
): Promise<{ title: string; thumb: string; count?: number | null; channel?: string } | null> {
  const url = 'https://www.youtube.com/playlist?list=' + id;
  const key = getStoredApiKey();
  if (key) {
    try {
      const m = await jget(
        `https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&id=${encodeURIComponent(id)}&key=${encodeURIComponent(key)}`
      );
      const it = m.items?.[0];
      if (it) {
        const t = it.snippet?.thumbnails || {};
        return {
          title: it.snippet.title,
          thumb: (t.maxres || t.standard || t.high || t.medium || t.default || {}).url || '',
          count: it.contentDetails ? it.contentDetails.itemCount : null,
          channel: it.snippet.channelTitle,
        };
      }
    } catch {}
  }
  for (const u of [
    'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url),
    'https://noembed.com/embed?url=' + encodeURIComponent(url),
  ]) {
    try {
      const m = await jget(u, 7000);
      if (m && m.title && !/^Playlist /.test(m.title)) {
        return {
          title: m.title,
          thumb: m.thumbnail_url || '',
          channel: m.author_name || '',
        };
      }
    } catch {}
  }
  for (const b of PIPED_MIRRORS) {
    try {
      const d = await jget(`${b}/playlists/${encodeURIComponent(id)}`, 8500);
      if (d && d.name) {
        return {
          title: d.name,
          thumb: d.thumbnailUrl || '',
          count: typeof d.videos === 'number' ? d.videos : null,
          channel: d.uploader || '',
        };
      }
    } catch {}
  }
  return null;
}

export async function resolveChannelMeta(
  ch: Pick<ChannelItem, 'channelId' | 'handle' | 'name' | 'url'>
): Promise<{ channelId: string; name: string; thumb: string; url: string } | null> {
  const key = getStoredApiKey();
  const rawUrl = String(ch.url || '').trim();
  const derivedCid =
    String(ch.channelId || '').trim() ||
    (rawUrl.match(/youtube\.com\/channel\/(UC[\w-]{10,})/i)?.[1] ?? '');
  const derivedHandle =
    String(ch.handle || '').trim() ||
    (rawUrl.match(/youtube\.com\/(@[^/?#\s]+)/i)?.[1] ?? '');
  const handleClean = derivedHandle.replace(/^@+/, '');
  const ytPage = buildYoutubeChannelUrl({
    channelId: derivedCid,
    handle: derivedHandle,
    url: rawUrl,
  });

  if (key) {
    try {
      if (derivedCid || handleClean) {
        const q = derivedCid
          ? `id=${encodeURIComponent(derivedCid)}`
          : `forHandle=${encodeURIComponent(handleClean)}`;
        const d = await jget(
          `https://www.googleapis.com/youtube/v3/channels?part=snippet&${q}&key=${encodeURIComponent(key)}`,
          9000
        );
        const it = d.items?.[0];
        if (it) {
          return {
            channelId: it.id,
            name: decodeHtml(it.snippet.title || ''),
            thumb: (it.snippet.thumbnails?.high || it.snippet.thumbnails?.medium || it.snippet.thumbnails?.default || {}).url || '',
            url: `https://www.youtube.com/channel/${it.id}`,
          };
        }
      } else if (ch.name) {
        const sr = await jget(
          `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&maxResults=1&q=${encodeURIComponent(ch.name)}&key=${encodeURIComponent(key)}`,
          9000
        );
        const hit = sr.items?.[0];
        if (hit?.snippet) {
          const cid = hit.id?.channelId || hit.snippet.channelId || '';
          return {
            channelId: cid,
            name: decodeHtml(hit.snippet.title || ch.name),
            thumb: (hit.snippet.thumbnails?.high || hit.snippet.thumbnails?.medium || hit.snippet.thumbnails?.default || {}).url || '',
            url: cid ? `https://www.youtube.com/channel/${cid}` : '',
          };
        }
      }
    } catch {}
  }

  if (isHttpOrigin()) {
    try {
      const params = new URLSearchParams();
      if (derivedCid) params.set('channelId', derivedCid);
      if (derivedHandle) params.set('handle', derivedHandle);
      if (ytPage) params.set('url', ytPage);
      if (ch.name) params.set('q', ch.name);
      if ([...params.keys()].length) {
        const d = await jget(`/api/yt-channel?${params.toString()}`, 12000);
        if (d && (d.thumb || d.channelId)) {
          return {
            channelId: d.channelId || derivedCid || '',
            name: decodeHtml(d.name || ''),
            thumb: String(d.thumb || '').startsWith('//') ? 'https:' + d.thumb : d.thumb || '',
            url: d.url || ytPage || rawUrl,
          };
        }
      }
    } catch {}
  }

  if (derivedCid || derivedHandle) {
    const chPath = derivedCid
      ? `/channel/${encodeURIComponent(derivedCid)}`
      : `/@${encodeURIComponent(handleClean)}`;
    for (const base of PIPED_MIRRORS) {
      try {
        const d = await jget(`${base}${chPath}`, 5500);
        if (d && (d.avatarUrl || d.name)) {
          const av = String(d.avatarUrl || '');
          return {
            channelId: d.id || derivedCid || '',
            name: decodeHtml(d.name || ''),
            thumb: av.startsWith('//') ? 'https:' + av : av,
            url: d.id ? `https://www.youtube.com/channel/${d.id}` : ytPage || rawUrl,
          };
        }
      } catch {}
    }
  }

  if (derivedCid) {
    for (const base of INVID_MIRRORS) {
      try {
        const d = await jget(`${base}/api/v1/channels/${encodeURIComponent(derivedCid)}`, 5500);
        const th =
          Array.isArray(d?.authorThumbnails) && d.authorThumbnails.length
            ? d.authorThumbnails[d.authorThumbnails.length - 1].url || d.authorThumbnails[0].url || ''
            : '';
        if (d && (th || d.author)) {
          return {
            channelId: d.authorId || derivedCid,
            name: decodeHtml(d.author || ''),
            thumb: th.startsWith('//') ? 'https:' + th : th,
            url: `https://www.youtube.com/channel/${d.authorId || derivedCid}`,
          };
        }
      } catch {}
    }
  }

  if (ytPage) {
    try {
      const proxyRes = await jget(
        `https://api.allorigins.win/get?url=${encodeURIComponent(ytPage)}`,
        8500
      );
      const parsed = proxyRes?.contents ? parseChannelPageMeta(proxyRes.contents, ytPage) : null;
      if (parsed && parsed.thumb) return parsed;
    } catch {}
  }

  return null;
}

export interface ChannelRecentVideo {
  id: string;
  title: string;
  channel: string;
  channelUrl: string;
  viewCount?: number;
  publishedAt: string;
  thumbnail: string;
}

export async function fetchChannelRecentVideos(ch: ChannelItem): Promise<ChannelRecentVideo[]> {
  const key = getStoredApiKey();
  let cid = ch.channelId || '';
  if (key && (cid || ch.handle)) {
    try {
      if (!cid && ch.handle) {
        const cRes = await jget(
          `https://www.googleapis.com/youtube/v3/channels?part=contentDetails,snippet&forHandle=${encodeURIComponent(ch.handle.replace(/^@/, ''))}&key=${encodeURIComponent(key)}`,
          9000
        );
        if (cRes.items?.[0]) cid = cRes.items[0].id;
      }
      if (cid && cid.startsWith('UC')) {
        const uploadsId = 'UU' + cid.slice(2);
        const plRes = await jget(
          `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=10&playlistId=${encodeURIComponent(uploadsId)}&key=${encodeURIComponent(key)}`,
          10000
        );
        const items: ChannelRecentVideo[] = (plRes.items || [])
          .map((it: any) => {
            const s = it.snippet || {};
            const vid = s.resourceId?.videoId;
            if (!vid) return null;
            return {
              id: vid,
              title: s.title || '',
              channel: ch.name || s.channelTitle || '',
              channelUrl: ch.url || `https://www.youtube.com/channel/${cid}`,
              publishedAt: s.publishedAt || '',
              thumbnail: getVideoThumbUrl(vid, 'mq'),
            };
          })
          .filter(Boolean) as ChannelRecentVideo[];
        if (items.length) return items;
      }
    } catch {}
  }

  if (cid || ch.handle) {
    const chPath = cid
      ? `/channel/${encodeURIComponent(cid)}`
      : `/${encodeURIComponent(ch.handle.startsWith('@') ? ch.handle : '@' + ch.handle)}`;
    for (const base of PIPED_MIRRORS) {
      try {
        const d = await jget(`${base}${chPath}`, 9500);
        if (d && Array.isArray(d.relatedStreams) && d.relatedStreams.length) {
          return d.relatedStreams
            .slice(0, 12)
            .map((s: any) => {
              const m = (s.url || '').match(VID_QUERY_RE);
              if (!m) return null;
              return {
                id: m[1],
                title: s.title || '',
                channel: ch.name || d.name || '',
                channelUrl: ch.url || '',
                viewCount: typeof s.views === 'number' && s.views >= 0 ? s.views : undefined,
                publishedAt: s.uploaded ? new Date(s.uploaded).toISOString() : '',
                thumbnail: s.thumbnail || getVideoThumbUrl(m[1], 'mq'),
              };
            })
            .filter(Boolean) as ChannelRecentVideo[];
        }
      } catch {}
    }
  }

  if (cid) {
    for (const base of INVID_MIRRORS) {
      try {
        const d = await jget(`${base}/api/v1/channels/${encodeURIComponent(cid)}/videos`, 9500);
        const arr = Array.isArray(d) ? d : d?.videos || [];
        if (arr.length) {
          return arr.slice(0, 12).map((s: any) => ({
            id: s.videoId,
            title: s.title || '',
            channel: ch.name || s.author || '',
            channelUrl: ch.url || `https://www.youtube.com/channel/${cid}`,
            viewCount:
              typeof s.viewCount === 'number' && s.viewCount >= 0 ? s.viewCount : undefined,
            publishedAt: s.published ? new Date(s.published * 1000).toISOString() : '',
            thumbnail: getVideoThumbUrl(s.videoId, 'mq'),
          }));
        }
      } catch {}
    }
  }
  return [];
}

export async function fetchYtFormatsServer(
  id: string,
  cookie?: string
): Promise<{
  id: string;
  title?: string;
  author?: string;
  options: DownloadOption[];
  dlTicket?: string;
  errorCode?: string;
  error?: string;
  reason?: string;
} | null> {
  if (!isHttpOrigin()) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 18000);
  try {
    const res = await fetch('/api/yt-formats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, cookie: (cookie || '').trim() }),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (!data) return null;
    return {
      id,
      title: data.title,
      author: data.author,
      options: Array.isArray(data.options) ? data.options : [],
      dlTicket: typeof data.dlTicket === 'string' ? data.dlTicket : undefined,
      errorCode: data.errorCode,
      error: data.error,
      reason: data.reason,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCobaltUrl(
  endpoint: string,
  videoUrl: string,
  quality: string,
  audioOnly: boolean
): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: videoUrl,
        videoQuality: quality || '1080',
        downloadMode: audioOnly ? 'audio' : 'auto',
        audioFormat: 'mp3',
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return '';
    const d = await res.json();
    return d?.url || d?.picker?.[0]?.url || '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

function formatDlBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.round(bytes / 1024) + ' KB';
}

export async function fetchPublicStreamLinks(
  id: string
): Promise<Array<{ label: string; url: string }>> {
  const out: Array<{ label: string; url: string }> = [];
  for (const base of PIPED_MIRRORS) {
    try {
      const d = await jget(`${base}/streams/${encodeURIComponent(id)}`, 5500);
      if (d && (Array.isArray(d.videoStreams) || Array.isArray(d.audioStreams))) {
        const vids = (d.videoStreams || [])
          .filter((s: any) => s && s.url && !s.videoOnly)
          .slice(0, 6);
        vids.forEach((s: any) => {
          out.push({
            label: `🎬 ${s.quality || 'MP4'} (${s.format || 'MP4'})${s.contentLength ? ' · ' + formatDlBytes(s.contentLength) : ''}`,
            url: s.url,
          });
        });
        const aud = (d.audioStreams || []).find((s: any) => s && s.url);
        if (aud) {
          out.push({
            label: `🎵 فقط صدا (${aud.bitrate ? Math.round(aud.bitrate / 1000) + 'k' : 'Audio'})`,
            url: aud.url,
          });
        }
        if (out.length) return out;
      }
    } catch {}
  }
  for (const base of INVID_MIRRORS) {
    try {
      const d = await jget(`${base}/api/v1/videos/${encodeURIComponent(id)}`, 5500);
      if (d && Array.isArray(d.formatStreams)) {
        d.formatStreams
          .filter((s: any) => s && s.url)
          .forEach((s: any) => {
            out.push({
              label: `🎬 ${s.qualityLabel || s.quality || 'MP4'} (${s.container || 'MP4'})`,
              url: s.url,
            });
          });
        if (out.length) return out;
      }
    } catch {}
  }
  return out;
}
