export interface RawYtFormat {
  itag: number;
  qualityLabel?: string;
  mimeType?: string;
  hasVideo?: boolean;
  hasAudio?: boolean;
  bitrate?: number;
  contentLength?: number;
  approxDurationMs?: number;
}

export interface DownloadOption {
  key: string;
  kind: 'video' | 'audio';
  mode: 'direct' | 'mux' | 'mp3';
  quality: string;
  ext: 'mp4' | 'm4a' | 'mp3' | 'webm';
  itag: number;
  audioItag?: number;
  sizeBytes?: number;
  sizeLabel: string;
  label: string;
  isDefaultRecommended?: boolean;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
  return bytes + ' B';
}

export function safeDownloadFilename(title: string, ext: string): string {
  const cleaned =
    String(title || 'youtube-video')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90) || 'youtube-video';
  return `${cleaned}.${ext}`;
}

export function safeAsciiFilename(title: string, ext: string): string {
  const cleaned =
    String(title || 'youtube-video')
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 80) || 'youtube-video';
  return `${cleaned}.${ext}`;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
};

export function decodeHtmlEntities(s: string): string {
  return String(s || '').replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g,
    (full, ent: string) => {
      if (ent[0] === '#') {
        const isHex = ent[1] === 'x' || ent[1] === 'X';
        const code = parseInt(ent.slice(isHex ? 2 : 1), isHex ? 16 : 10);
        if (code === 160) return ' ';
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code);
          } catch {
            return full;
          }
        }
        return full;
      }
      const mapped = NAMED_HTML_ENTITIES[ent.toLowerCase()];
      return mapped !== undefined ? mapped : full;
    }
  );
}

/**
 * Normalizes a YouTube thumbnail URL (turns protocol-relative URLs into https://).
 */
export function normalizeThumbUrl(raw: unknown): string {
  const s = decodeHtmlEntities(String(raw || '')).trim();
  if (!s) return '';
  if (s.startsWith('//')) return 'https:' + s;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

/**
 * Picks the highest-resolution valid URL from a YouTube thumbnails/sources array.
 */
export function pickBestThumbnailUrl(arr: unknown): string {
  if (!Array.isArray(arr) || !arr.length) return '';
  let bestUrl = '';
  let bestScore = -1;
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as { url?: unknown; width?: unknown; height?: unknown };
    const url = normalizeThumbUrl(obj.url);
    if (!url) continue;
    const w = typeof obj.width === 'number' && Number.isFinite(obj.width) ? obj.width : 0;
    const h = typeof obj.height === 'number' && Number.isFinite(obj.height) ? obj.height : 0;
    const sizeMatch = url.match(/[=/]s(\d{2,4})(?:[-/?]|$)/i);
    const urlDim = sizeMatch ? Number(sizeMatch[1]) : 0;
    const score = Math.max(w * h, urlDim * urlDim, w, urlDim);
    if (score > bestScore || (score === bestScore && url.length >= bestUrl.length)) {
      bestScore = score;
      bestUrl = url;
    }
  }
  return bestUrl;
}

/**
 * Safely builds a canonical YouTube channel URL without percent-encoding the leading '@'.
 */
export function buildYoutubeChannelUrl(input: {
  channelId?: string;
  handle?: string;
  url?: string;
}): string {
  const rawCid = String(input.channelId || '').trim();
  if (/^UC[A-Za-z0-9_-]{10,40}$/.test(rawCid)) {
    return `https://www.youtube.com/channel/${encodeURIComponent(rawCid)}`;
  }

  const rawHandle = String(input.handle || '').trim();
  if (rawHandle && !/[/?#\s\\]/.test(rawHandle)) {
    const clean = rawHandle.replace(/^@+/, '');
    if (clean) {
      if (rawHandle.startsWith('@')) {
        return `https://www.youtube.com/@${encodeURIComponent(clean)}`;
      }
      // Preserve explicit /c/ or /user/ when provided via url
      if (input.url) {
        const um = String(input.url).match(/youtube\.com\/(c|user)\/([^/?#\s]+)/i);
        if (um) {
          let seg = um[2];
          try { seg = decodeURIComponent(seg); } catch {}
          return `https://www.youtube.com/${um[1].toLowerCase()}/${encodeURIComponent(seg)}`;
        }
      }
      return `https://www.youtube.com/@${encodeURIComponent(clean)}`;
    }
  }

  const rawUrl = String(input.url || '').trim();
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
      const host = parsed.hostname.toLowerCase();
      if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
        const mCid = parsed.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{10,40})(?:\/|$)/);
        if (mCid) return `https://www.youtube.com/channel/${encodeURIComponent(mCid[1])}`;
        const mAt = parsed.pathname.match(/^\/@([^/?#\s]+)(?:\/|$)/);
        if (mAt) {
          let h = mAt[1];
          try { h = decodeURIComponent(h); } catch {}
          return `https://www.youtube.com/@${encodeURIComponent(h)}`;
        }
        const mCU = parsed.pathname.match(/^\/(c|user)\/([^/?#\s]+)(?:\/|$)/i);
        if (mCU) {
          let seg = mCU[2];
          try { seg = decodeURIComponent(seg); } catch {}
          return `https://www.youtube.com/${mCU[1].toLowerCase()}/${encodeURIComponent(seg)}`;
        }
      }
    } catch {
      // ignore invalid URL
    }
  }

  return '';
}

/**
 * Normalizes either a standard HTTP Cookie header (`SID=...; HSID=...`) or a
 * pasted Netscape `cookies.txt` block into a single safe Cookie header string.
 */
export function normalizeCookieHeader(raw?: string): string {
  const text = String(raw || '').trim();
  if (!text) return '';

  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const looksNetscape = lines.some(
    l => l.startsWith('# Netscape') || l.startsWith('# HTTP Cookie') || l.split('\t').length >= 7
  );

  if (looksNetscape) {
    const pairs: string[] = [];
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      const parts = line.split('\t');
      if (parts.length < 7) continue;
      const domain = (parts[0] || '').toLowerCase();
      if (domain && !domain.includes('youtube.com')) continue;
      const name = (parts[5] || '').replace(/[\r\n;=]/g, '').trim();
      const val = (parts[6] || '').replace(/[\r\n\u0000-\u001f]/g, '').trim();
      if (name && val !== undefined) pairs.push(`${name}=${val}`);
    }
    return pairs.join('; ').slice(0, 32000);
  }

  return text
    .replace(/^cookie:\s*/i, '')
    .replace(/[\r\n\u0000-\u001f]+/g, '; ')
    .replace(/;\s*;+/g, '; ')
    .replace(/[;\s]+$/g, '')
    .trim()
    .slice(0, 32000);
}

/**
 * Extracts exact numeric view count from YouTube watch HTML across quoted,
 * unquoted, interactionCount, and renderer JSON shapes.
 */
export function parseViewCountFromHtml(html: string): number | undefined {
  if (!html) return undefined;
  const patterns: RegExp[] = [
    /itemprop=["']interactionCount["'][^>]*content=["']([\d,]+)["']/i,
    /content=["']([\d,]+)["'][^>]*itemprop=["']interactionCount["']/i,
    /"viewCount"\s*:\s*"([\d,]+)"/,
    /"viewCount"\s*:\s*(\d+)/,
    /"originalViewCount"\s*:\s*"?([\d,]+)"?/,
    /"videoViewCountRenderer"\s*:\s*\{\s*"viewCount"\s*:\s*\{\s*"simpleText"\s*:\s*"([\d,]+)\s*views?"/i,
    /"shortViewCount"\s*:\s*\{\s*"accessibility"\s*:\s*\{\s*"accessibilityData"\s*:\s*\{\s*"label"\s*:\s*"([\d,]+)\s*views?"/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) {
      const n = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(n) && n >= 0) return Math.round(n);
    }
  }
  return undefined;
}

export function isFallbackVideoTitle(title: unknown, id?: string): boolean {
  const t = decodeHtmlEntities(String(title ?? '')).trim();
  if (!t) return true;
  if (/^(?:Video|YouTube Video|Shorts)\s*\(\s*(?:ID:\s*)?[A-Za-z0-9_-]{6,}\s*\)$/i.test(t)) {
    return true;
  }
  if (id && t.toLowerCase() === String(id).trim().toLowerCase()) return true;
  return false;
}

function decodeJsonStringLiteral(raw: string): string {
  if (!raw) return '';
  let decoded = '';
  try {
    decoded = JSON.parse(`"${raw}"`);
  } catch {
    decoded = String(raw)
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\\//g, '/')
      .replace(/\\n/g, ' ')
      .replace(/\\r/g, '')
      .replace(/\\t/g, ' ')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  return decodeHtmlEntities(decoded).replace(/\s+/g, ' ').trim();
}

function extractTagAttrValue(
  html: string,
  tagName: string,
  keyAttr: string,
  keyVal: string,
  valueAttr: string
): string {
  const tagRe = new RegExp(`<${tagName}\\b[^>]*>`, 'gi');
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  const wantKey = keyAttr.toLowerCase();
  const wantKeyVal = keyVal.toLowerCase();
  const wantVal = valueAttr.toLowerCase();
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRe.exec(html))) {
    const tag = tagMatch[0];
    let hasKey = false;
    let foundVal = '';
    attrRe.lastIndex = 0;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(tag))) {
      const name = am[1].toLowerCase();
      const val = am[2] ?? am[3] ?? am[4] ?? '';
      if (name === wantKey && val.toLowerCase() === wantKeyVal) {
        hasKey = true;
      } else if (name === wantVal) {
        foundVal = val;
      }
    }
    if (hasKey && foundVal) return foundVal;
  }
  return '';
}

function extractJsonObjectAfterKey(html: string, keyLiteral: string, fromIdx = 0): any | null {
  const keyPos = html.indexOf(keyLiteral, fromIdx);
  if (keyPos < 0) return null;
  const braceStart = html.indexOf('{', keyPos + keyLiteral.length);
  if (braceStart < 0 || braceStart - keyPos > 40) return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  const limit = Math.min(html.length, braceStart + 200000);
  for (let i = braceStart; i < limit; i++) {
    const ch = html[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const slice = html.slice(braceStart, i + 1);
        try {
          return JSON.parse(slice);
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function parseVideoMetaFromHtml(html: string): {
  title: string;
  channel: string;
  channelId: string;
  viewCount?: number;
} {
  if (!html) return { title: '', channel: '', channelId: '' };

  const vdObj = extractJsonObjectAfterKey(html, '"videoDetails"');
  const mfObj = extractJsonObjectAfterKey(html, '"playerMicroformatRenderer"');

  const rawTitleCandidates: string[] = [];
  if (typeof vdObj?.title === 'string' && vdObj.title.trim()) {
    rawTitleCandidates.push(decodeHtmlEntities(vdObj.title).trim());
  }
  if (typeof mfObj?.title?.simpleText === 'string' && mfObj.title.simpleText.trim()) {
    rawTitleCandidates.push(decodeHtmlEntities(mfObj.title.simpleText).trim());
  }

  if (!vdObj) {
    const vdMatch = html.match(/"videoDetails"\s*:\s*\{[\s\S]{0,6000}?"title"\s*:\s*"((?:[^"\\]|\\.)+)"/);
    if (vdMatch?.[1]) rawTitleCandidates.push(decodeJsonStringLiteral(vdMatch[1]));
  }
  if (!mfObj) {
    const mfMatch = html.match(
      /"playerMicroformatRenderer"\s*:\s*\{[\s\S]{0,3000}?"title"\s*:\s*\{\s*"simpleText"\s*:\s*"((?:[^"\\]|\\.)+)"/
    );
    if (mfMatch?.[1]) rawTitleCandidates.push(decodeJsonStringLiteral(mfMatch[1]));
  }

  const metaNameVal = extractTagAttrValue(html, 'meta', 'name', 'title', 'content');
  if (metaNameVal) rawTitleCandidates.push(decodeHtmlEntities(metaNameVal).trim());

  const metaOgVal = extractTagAttrValue(html, 'meta', 'property', 'og:title', 'content');
  if (metaOgVal) rawTitleCandidates.push(decodeHtmlEntities(metaOgVal).trim());

  const titleTag = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleTag?.[1]) rawTitleCandidates.push(decodeHtmlEntities(titleTag[1]).trim());

  let title = '';
  for (const cand of rawTitleCandidates) {
    const cleaned = cand.replace(/\s*-\s*YouTube$/i, '').trim();
    if (cleaned && !/^YouTube$/i.test(cleaned) && !isFallbackVideoTitle(cleaned)) {
      title = cleaned;
      break;
    }
  }

  let channel = '';
  if (typeof vdObj?.author === 'string' && vdObj.author.trim()) {
    channel = decodeHtmlEntities(vdObj.author).trim();
  } else if (typeof mfObj?.ownerChannelName === 'string' && mfObj.ownerChannelName.trim()) {
    channel = decodeHtmlEntities(mfObj.ownerChannelName).trim();
  }
  if (!channel) {
    const linkName = extractTagAttrValue(html, 'link', 'itemprop', 'name', 'content');
    if (linkName) channel = decodeHtmlEntities(linkName).trim();
  }
  if (!channel) {
    const aJsonM =
      html.match(/"ownerChannelName"\s*:\s*"((?:[^"\\]|\\.)+)"/) ||
      html.match(/"author"\s*:\s*"((?:[^"\\]|\\.)+)"/);
    if (aJsonM?.[1]) channel = decodeJsonStringLiteral(aJsonM[1]);
  }

  let channelId = '';
  if (typeof vdObj?.channelId === 'string' && /^UC[\w-]{10,}$/.test(vdObj.channelId)) {
    channelId = vdObj.channelId;
  } else if (typeof mfObj?.externalChannelId === 'string' && /^UC[\w-]{10,}$/.test(mfObj.externalChannelId)) {
    channelId = mfObj.externalChannelId;
  } else {
    const cidM =
      html.match(/"channelId"\s*:\s*"(UC[\w-]{10,})"/) ||
      html.match(/"externalChannelId"\s*:\s*"(UC[\w-]{10,})"/);
    channelId = cidM ? cidM[1] : '';
  }

  let viewCount: number | undefined;
  if (vdObj?.viewCount !== undefined) {
    const n = Number(String(vdObj.viewCount).replace(/,/g, ''));
    if (Number.isFinite(n) && n >= 0) viewCount = Math.round(n);
  }
  if (viewCount === undefined && mfObj?.viewCount !== undefined) {
    const n = Number(String(mfObj.viewCount).replace(/,/g, ''));
    if (Number.isFinite(n) && n >= 0) viewCount = Math.round(n);
  }
  if (viewCount === undefined) {
    viewCount = parseViewCountFromHtml(html);
  }

  return { title, channel, channelId, viewCount };
}

function isGenericYoutubeImage(url: string): boolean {
  if (!url) return true;
  return (
    /youtube\.com\/img\/desktop\/yt_1200/i.test(url) ||
    /\/youtube_logo/i.test(url) ||
    /\/default_avatar/i.test(url)
  );
}

export function parseChannelPageMeta(
  html: string,
  fallbackUrl = ''
): {
  channelId: string;
  name: string;
  thumb: string;
  url: string;
} | null {
  if (!html) return null;

  const metaObj = extractJsonObjectAfterKey(html, '"channelMetadataRenderer"');
  const c4Obj = extractJsonObjectAfterKey(html, '"c4TabbedHeaderRenderer"');
  const avatarVmObj = extractJsonObjectAfterKey(html, '"avatarViewModel"');

  const ogImg =
    extractTagAttrValue(html, 'meta', 'property', 'og:image', 'content') ||
    extractTagAttrValue(html, 'link', 'rel', 'image_src', 'href') ||
    extractTagAttrValue(html, 'meta', 'name', 'twitter:image', 'content');

  const ogTitle =
    extractTagAttrValue(html, 'meta', 'property', 'og:title', 'content') ||
    extractTagAttrValue(html, 'meta', 'name', 'twitter:title', 'content') ||
    extractTagAttrValue(html, 'meta', 'itemprop', 'name', 'content');

  const canonical =
    extractTagAttrValue(html, 'link', 'rel', 'canonical', 'href') ||
    extractTagAttrValue(html, 'meta', 'property', 'og:url', 'content');

  const thumbCandidates = [
    pickBestThumbnailUrl(metaObj?.avatar?.thumbnails),
    pickBestThumbnailUrl(c4Obj?.avatar?.thumbnails),
    pickBestThumbnailUrl(avatarVmObj?.image?.sources),
    normalizeThumbUrl(ogImg),
  ].filter(Boolean);

  const thumb = thumbCandidates.find(u => !isGenericYoutubeImage(u)) || thumbCandidates[0] || '';

  const nameRaw =
    (typeof metaObj?.title === 'string' && metaObj.title.trim()) ||
    (typeof c4Obj?.title === 'string' && c4Obj.title.trim()) ||
    decodeHtmlEntities(ogTitle) ||
    '';
  const name = decodeHtmlEntities(nameRaw).replace(/\s*-\s*YouTube$/i, '').trim();

  const cidMatch =
    (canonical && canonical.match(/\/channel\/(UC[\w-]{10,})/)) ||
    (typeof metaObj?.externalId === 'string' && /^UC[\w-]{10,}$/.test(metaObj.externalId)
      ? [metaObj.externalId, metaObj.externalId]
      : null) ||
    (typeof c4Obj?.channelId === 'string' && /^UC[\w-]{10,}$/.test(c4Obj.channelId)
      ? [c4Obj.channelId, c4Obj.channelId]
      : null) ||
    html.match(/"(?:channelId|externalId)"\s*:\s*"(UC[\w-]{10,})"/) ||
    html.match(/youtube\.com\/channel\/(UC[\w-]{10,})/);

  const channelId = cidMatch ? cidMatch[1] : '';
  const url = canonical
    ? decodeHtmlEntities(canonical)
    : channelId
      ? `https://www.youtube.com/channel/${channelId}`
      : typeof metaObj?.channelUrl === 'string' && metaObj.channelUrl
        ? metaObj.channelUrl
        : fallbackUrl;

  if (!thumb && !name && !channelId) return null;
  return { channelId, name, thumb, url };
}

function qualityRank(q: string): number {
  const m = String(q || '').match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

export function buildDownloadOptions(formats: RawYtFormat[]): DownloadOption[] {
  const options: DownloadOption[] = [];
  const audioFormats = formats
    .filter(f => f.hasAudio && !f.hasVideo)
    .sort((a, b) => {
      const aM4a = (a.mimeType || '').includes('mp4a') ? 1 : 0;
      const bM4a = (b.mimeType || '').includes('mp4a') ? 1 : 0;
      if (aM4a !== bM4a) return bM4a - aM4a;
      return (b.bitrate || 0) - (a.bitrate || 0);
    });
  const bestM4aAudio = audioFormats.find(f => (f.mimeType || '').includes('mp4a')) || audioFormats[0];
  const bestAudio = audioFormats[0] || formats.find(f => f.hasAudio);

  // Progressive formats (video + audio already combined)
  const progressiveByQ = new Map<string, RawYtFormat>();
  for (const f of formats) {
    if (!f.hasVideo || !f.hasAudio) continue;
    const q = f.qualityLabel || '360p';
    const cur = progressiveByQ.get(q);
    const isMp4 = (f.mimeType || '').includes('video/mp4');
    if (!cur || (isMp4 && !(cur.mimeType || '').includes('video/mp4'))) {
      progressiveByQ.set(q, f);
    }
  }

  // Adaptive video-only formats (preferred avc1/mp4 for fast lossless mux with m4a audio)
  const adaptiveByQ = new Map<string, RawYtFormat>();
  for (const f of formats) {
    if (!f.hasVideo || f.hasAudio) continue;
    const q = f.qualityLabel || '';
    if (!q) continue;
    const rank = qualityRank(q);
    if (rank < 144 || rank > 2160) continue;
    const mime = f.mimeType || '';
    const isAvc = mime.includes('video/mp4') && mime.includes('avc1');
    const isMp4 = mime.includes('video/mp4');
    const score = (isAvc ? 30 : isMp4 ? 20 : 10) + (f.bitrate || 0) / 1e9;
    const cur = adaptiveByQ.get(q);
    const curMime = cur ? cur.mimeType || '' : '';
    const curScore = cur
      ? (curMime.includes('video/mp4') && curMime.includes('avc1')
          ? 30
          : curMime.includes('video/mp4')
            ? 20
            : 10) +
        (cur.bitrate || 0) / 1e9
      : -1;
    if (!cur || score > curScore) {
      adaptiveByQ.set(q, f);
    }
  }

  const allQualities = new Set<string>([...progressiveByQ.keys(), ...adaptiveByQ.keys()]);
  // Place 360p FIRST as user's preferred default, then other qualities descending
  const sortedQualities = [...allQualities].sort((a, b) => {
    const aIs360 = qualityRank(a) === 360;
    const bIs360 = qualityRank(b) === 360;
    if (aIs360 && !bIs360) return -1;
    if (bIs360 && !aIs360) return 1;
    return qualityRank(b) - qualityRank(a);
  });

  for (const q of sortedQualities) {
    const prog = progressiveByQ.get(q);
    const adap = adaptiveByQ.get(q);
    const is360 = qualityRank(q) === 360;
    const recTag = is360 ? ' ⭐ پیش‌فرض' : '';
    if (prog) {
      const sz = prog.contentLength;
      const sizeLabel = formatFileSize(sz);
      options.push({
        key: `prog_${prog.itag}`,
        kind: 'video',
        mode: 'direct',
        quality: q,
        ext: 'mp4',
        itag: prog.itag,
        sizeBytes: sz,
        sizeLabel,
        isDefaultRecommended: is360,
        label: `🎬 ${q} MP4 (مستقیم${recTag})${sizeLabel ? ' · ' + sizeLabel : ''}`,
      });
    } else if (adap && bestM4aAudio) {
      const estBytes =
        adap.contentLength && bestM4aAudio.contentLength
          ? adap.contentLength + bestM4aAudio.contentLength
          : adap.contentLength;
      const sizeLabel = formatFileSize(estBytes);
      options.push({
        key: `mux_${adap.itag}_${bestM4aAudio.itag}`,
        kind: 'video',
        mode: 'mux',
        quality: q,
        ext: 'mp4',
        itag: adap.itag,
        audioItag: bestM4aAudio.itag,
        sizeBytes: estBytes,
        sizeLabel,
        isDefaultRecommended: is360,
        label: `🎬 ${q} MP4 (با صدا${recTag})${sizeLabel ? ' · ~' + sizeLabel : ''}`,
      });
    }
  }

  if (bestAudio) {
    options.push({
      key: `mp3_${bestAudio.itag}`,
      kind: 'audio',
      mode: 'mp3',
      quality: 'MP3 192k',
      ext: 'mp3',
      itag: bestAudio.itag,
      sizeBytes: bestAudio.contentLength,
      sizeLabel: formatFileSize(bestAudio.contentLength),
      label: `🎵 فقط صدا MP3${bestAudio.contentLength ? ' · ~' + formatFileSize(bestAudio.contentLength) : ''}`,
    });
    options.push({
      key: `m4a_${bestAudio.itag}`,
      kind: 'audio',
      mode: 'direct',
      quality: 'M4A Audio',
      ext: (bestAudio.mimeType || '').includes('webm') ? 'webm' : 'm4a',
      itag: bestAudio.itag,
      sizeBytes: bestAudio.contentLength,
      sizeLabel: formatFileSize(bestAudio.contentLength),
      label: `🎧 صوت اصلی M4A${bestAudio.contentLength ? ' · ' + formatFileSize(bestAudio.contentLength) : ''}`,
    });
  }

  return options;
}
