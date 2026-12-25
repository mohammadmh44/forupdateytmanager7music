import type { ParsedChannelInput, ParsedLink, UnifiedParsedResult } from './types';

export const YT_LINK_RE = /(?:https?:\/\/)?(?:[\w-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be)\/[^\s"'<>)]*/gi;
export const VID_QUERY_RE = /[?&]v=([\w-]{11})/;
export const VID_SHORT_RE = /youtu\.be\/([\w-]{11})/i;
export const VID_PATH_RE = /\/(?:shorts|live|embed|v|e)\/([\w-]{11})/i;
export const LIST_QUERY_RE = /[?&]list=([\w-]+)/;
export const PL_DIRECT_RE = /^(PL|UU|FL|OLAK5uy_)[\w-]{8,}$/;
export const AUTO_PL_RE = /^(RD|LL|WL)/i;

export function parseLinks(text: string): ParsedLink[] {
  const matches = String(text || '').match(YT_LINK_RE);
  if (!matches) return [];
  return matches.map(u => {
    const m = u.match(VID_QUERY_RE) || u.match(VID_SHORT_RE) || u.match(VID_PATH_RE);
    const l = u.match(LIST_QUERY_RE);
    const pl = l && !AUTO_PL_RE.test(l[1]) ? l[1] : null;
    return { u, id: m ? m[1] : null, pl, short: /\/shorts\//i.test(u) };
  });
}

export function plParse(text: string): Array<{ id: string; vid: string | null }> {
  const m = new Map<string, { id: string; vid: string | null }>();
  const tokens = String(text || '').split(/[\s,]+/);
  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i];
    if (!w) continue;
    let id: string | null = null;
    const l = w.match(LIST_QUERY_RE);
    if (l && !AUTO_PL_RE.test(l[1])) id = l[1];
    else if (PL_DIRECT_RE.test(w)) id = w;
    if (!id) continue;
    const v = w.match(VID_QUERY_RE);
    if (!m.has(id)) m.set(id, { id, vid: v ? v[1] : null });
    else if (v && !m.get(id)!.vid) m.get(id)!.vid = v[1];
  }
  return [...m.values()];
}

export function extractTakeoutIds(jsonText: string): string[] {
  const arr = JSON.parse(jsonText);
  if (!Array.isArray(arr)) return [];
  const ids: string[] = [];
  for (let i = 0; i < arr.length; i++) {
    const url = arr[i]?.titleUrl;
    if (typeof url === 'string' && url.includes('youtube.com/watch?v=')) {
      const m = url.match(VID_QUERY_RE);
      if (m) ids.push(m[1]);
    }
  }
  return ids;
}

export function parseChannelsInput(text: string): ParsedChannelInput[] {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
  const out: ParsedChannelInput[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    let channelId = '';
    let handle = '';
    let url = '';
    let name = '';
    const chIdM =
      raw.match(/youtube\.com\/channel\/(UC[\w-]{10,})/i) ||
      (/^UC[\w-]{20,}$/.test(raw) ? [raw, raw] : null);
    const hM =
      raw.match(/youtube\.com\/(@[\w.\-]+)/i) ||
      (/^@[\w.\-]+$/.test(raw) ? [raw, raw] : null);
    const cM = raw.match(/youtube\.com\/(?:c|user)\/([\w.\-]+)/i);

    if (chIdM) {
      channelId = chIdM[1];
      url = `https://www.youtube.com/channel/${channelId}`;
      name = channelId;
    } else if (hM) {
      handle = hM[1];
      url = `https://www.youtube.com/${handle}`;
      name = handle.replace(/^@/, '');
    } else if (cM) {
      handle = cM[1];
      url = `https://www.youtube.com/c/${handle}`;
      name = handle;
    } else if (/^https?:\/\//i.test(raw)) {
      url = raw;
      name = raw.replace(/^https?:\/\/(?:www\.)?youtube\.com\/?/i, '') || raw;
    } else {
      name = raw;
      url = `https://www.youtube.com/results?search_query=${encodeURIComponent(raw)}`;
    }
    const id = channelId
      ? `uc_${channelId}`
      : handle
        ? `h_${handle.toLowerCase()}`
        : `n_${name.toLowerCase()}`;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name, url, channelId, handle });
  }
  return out;
}

export function parseUnifiedLinks(text: string): UnifiedParsedResult {
  const links = parseLinks(text);
  const videoMap = new Map<string, ParsedLink>();
  const channelMap = new Map<string, ParsedChannelInput>();
  const plMap = new Map<string, { id: string; vid: string | null }>();
  const bad: string[] = [];
  let totalVideoRefs = 0;

  const tryAddChannel = (raw: string): boolean => {
    const chIdM =
      raw.match(/youtube\.com\/channel\/(UC[\w-]{10,})/i) ||
      (/^UC[\w-]{20,}$/.test(raw) ? [raw, raw] : null);
    const hM =
      raw.match(/youtube\.com\/(@[\w.\-]+)/i) ||
      (/^@[\w.\-]+$/.test(raw) ? [raw, raw] : null);
    const cM = raw.match(/youtube\.com\/(?:c|user)\/([\w.\-]+)/i);

    if (!chIdM && !hM && !cM) return false;
    let channelId = '';
    let handle = '';
    let url = '';
    let name = '';
    if (chIdM) {
      channelId = chIdM[1];
      url = `https://www.youtube.com/channel/${channelId}`;
      name = channelId;
    } else if (hM) {
      handle = hM[1];
      url = `https://www.youtube.com/${handle}`;
      name = handle.replace(/^@/, '');
    } else if (cM) {
      handle = cM[1];
      url = `https://www.youtube.com/c/${handle}`;
      name = handle;
    }
    const id = channelId ? `uc_${channelId}` : `h_${handle.toLowerCase()}`;
    if (!channelMap.has(id)) {
      channelMap.set(id, { id, name, url, channelId, handle });
    }
    return true;
  };

  for (const item of links) {
    if (item.id) {
      totalVideoRefs++;
      const existing = videoMap.get(item.id);
      if (!existing) videoMap.set(item.id, item);
      else if (item.short && !existing.short) existing.short = true;
    }
    if (item.pl) {
      const exPl = plMap.get(item.pl);
      if (!exPl) plMap.set(item.pl, { id: item.pl, vid: item.id });
      else if (item.id && !exPl.vid) exPl.vid = item.id;
    }
    const matchedCh = !item.id ? tryAddChannel(item.u) : false;
    if (!item.id && !item.pl && !matchedCh) {
      bad.push(item.u);
    }
  }

  // Also scan whitespace/comma tokens for bare @handles, UC... IDs, or bare PL... playlist IDs
  const tokens = String(text || '').split(/[\s,]+/);
  for (const tok of tokens) {
    const clean = tok.trim();
    if (!clean) continue;
    if (/^@[\w.\-]{2,}$/.test(clean) || /^UC[\w-]{20,}$/.test(clean)) {
      tryAddChannel(clean);
    } else if (PL_DIRECT_RE.test(clean) && !plMap.has(clean)) {
      plMap.set(clean, { id: clean, vid: null });
    }
  }

  return {
    videos: [...videoMap.values()],
    channels: [...channelMap.values()],
    playlists: [...plMap.values()],
    bad,
    totalTokens: links.length,
    dupVideoInline: totalVideoRefs - videoMap.size,
  };
}

export function parseTakeoutSubscriptions(text: string): ParsedChannelInput[] {
  const s = String(text || '').trim();
  if (!s) return [];
  const out: ParsedChannelInput[] = [];
  const seen = new Set<string>();
  if (s.startsWith('[') || s.startsWith('{')) {
    try {
      const parsed = JSON.parse(s);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.items)
          ? parsed.items
          : [];
      for (let i = 0; i < arr.length; i++) {
        const it = arr[i] || {};
        const sn = it.snippet || {};
        const cid = sn.resourceId?.channelId || it.channelId || it['Channel Id'] || '';
        const title = sn.title || it.title || it.name || it['Channel Title'] || cid;
        const url = cid
          ? `https://www.youtube.com/channel/${cid}`
          : it.url || it['Channel Url'] || '';
        if (!title && !cid) continue;
        const id = cid ? `uc_${cid}` : `n_${String(title).toLowerCase()}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ id, name: String(title), url, channelId: String(cid || ''), handle: '' });
      }
      return out;
    } catch {
      // fall through to CSV parser
    }
  }
  const lines = s.split(/\r?\n/).filter(l => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && /channel\s*id/i.test(line)) continue;
    const cols: string[] = [];
    let cur = '';
    let inQ = false;
    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      if (ch === '"') inQ = !inQ;
      else if (ch === ',' && !inQ) {
        cols.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    cols.push(cur.trim());
    const cid = (cols[0] || '').trim();
    const url = (cols[1] || '').trim() || (cid ? `https://www.youtube.com/channel/${cid}` : '');
    const title = (cols[2] || '').trim() || cid;
    if (!title && !cid) continue;
    const id = cid ? `uc_${cid}` : `n_${title.toLowerCase()}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: title, url, channelId: cid, handle: '' });
  }
  return out;
}

