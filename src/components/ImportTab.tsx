import React, { useMemo, useState } from 'react';
import { parseUnifiedLinks } from '../core/parsers';
import { safeReaddIso } from '../core/sync';
import type { ChannelItem, ParsedChannelInput, ParsedLink, VideoItem } from '../core/types';
import {
  getVideoThumbUrl,
  isFallbackVideoTitle,
  setVideoCats,
  stampCatsUpdated,
  videoCats,
} from '../core/utils';
import { getServerNowMs } from '../lib/fileSync';
import { t } from '../lib/i18n';
import {
  fetchPlaylistData,
  fetchVideosMetaSmart,
  playlistErrorText,
  resolveChannelMeta,
} from '../lib/youtubeApi';
import { useLibrary } from '../state/useLibraryStore';

type ChecklistKind = 'video' | 'short' | 'channel' | 'playlist';
type ChecklistStatus = 'new' | 'archive' | 'preview' | 'existing';

interface UnifiedCheckItem {
  key: string;
  kind: ChecklistKind;
  status: ChecklistStatus;
  title: string;
  sub: string;
  checked: boolean;
  video?: ParsedLink;
  channel?: ParsedChannelInput;
  playlist?: { id: string; vid: string | null };
}

interface UnifiedAnalysis {
  items: UnifiedCheckItem[];
  totalTokens: number;
  dupVideoInline: number;
  bad: string[];
}

export const ImportTab: React.FC = () => {
  const {
    appData,
    savedMap,
    previewMap,
    chIconOf,
    mutate,
    registerPlaylist,
    setActiveTab,
    toast,
    lang,
  } = useLibrary();

  const [rawText, setRawText] = useState('');
  const [analysis, setAnalysis] = useState<UnifiedAnalysis | null>(null);
  const [emptyReport, setEmptyReport] = useState(false);
  const [kindFilter, setKindFilter] = useState<'all' | ChecklistKind>('all');
  const [incShorts, setIncShorts] = useState(true);
  const [extractPlVideos, setExtractPlVideos] = useState(true);
  const [targetChCat, setTargetChCat] = useState(
    appData.lastChannelCategory || 'عمومی'
  );
  const [busy, setBusy] = useState(false);
  const [progPct, setProgPct] = useState(0);
  const [progText, setProgText] = useState('');

  const findExistingChannel = (it: ParsedChannelInput) =>
    appData.channels.find(
      c =>
        c.id === it.id ||
        (it.channelId && c.channelId === it.channelId) ||
        (it.handle && c.handle && c.handle.toLowerCase() === it.handle.toLowerCase()) ||
        (it.name && c.name && c.name.toLowerCase() === it.name.toLowerCase())
    );

  const handleAnalyze = () => {
    const parsed = parseUnifiedLinks(rawText);
    const items: UnifiedCheckItem[] = [];

    for (const v of parsed.videos) {
      if (!v.id) continue;
      const inA = savedMap.has(v.id);
      const inP = !inA && previewMap.has(v.id);
      const existingVid = savedMap.get(v.id) || previewMap.get(v.id);
      const status: ChecklistStatus = inA ? 'archive' : inP ? 'preview' : 'new';
      items.push({
        key: `vid:${v.id}`,
        kind: v.short ? 'short' : 'video',
        status,
        title: existingVid?.title || (v.short ? `Shorts (${v.id})` : `Video (${v.id})`),
        sub: existingVid?.channel ? `${existingVid.channel} · ${v.u}` : v.u,
        checked: status === 'new',
        video: v,
      });
    }

    for (const ch of parsed.channels) {
      const ex = findExistingChannel(ch);
      const status: ChecklistStatus = ex ? 'existing' : 'new';
      items.push({
        key: `ch:${ch.id}`,
        kind: 'channel',
        status,
        title: ex?.name || ch.name || ch.handle || ch.channelId,
        sub: ch.handle || ch.url,
        checked: status === 'new',
        channel: ch,
      });
    }

    for (const pl of parsed.playlists) {
      const ex = appData.playlists.find(p => p.id === pl.id);
      const status: ChecklistStatus = ex ? 'existing' : 'new';
      items.push({
        key: `pl:${pl.id}`,
        kind: 'playlist',
        status,
        title: ex?.title || `پلی‌لیست (${pl.id})`,
        sub: `https://www.youtube.com/playlist?list=${pl.id}`,
        checked: status === 'new',
        playlist: pl,
      });
    }

    if (!items.length && !parsed.bad.length) {
      setAnalysis(null);
      setEmptyReport(true);
      return;
    }

    setEmptyReport(false);
    setKindFilter('all');
    setIncShorts(true);
    setExtractPlVideos(true);
    setAnalysis({
      items,
      totalTokens: parsed.totalTokens || items.length,
      dupVideoInline: parsed.dupVideoInline,
      bad: parsed.bad,
    });
  };

  const counts = useMemo(() => {
    const items = analysis?.items || [];
    return {
      total: items.length,
      checked: items.filter(i => i.checked).length,
      fresh: items.filter(i => i.status === 'new').length,
      inArch: items.filter(i => i.status === 'archive').length,
      inPrev: items.filter(i => i.status === 'preview').length,
      dup: items.filter(i => i.status !== 'new').length,
      videos: items.filter(i => i.kind === 'video').length,
      shorts: items.filter(i => i.kind === 'short').length,
      channels: items.filter(i => i.kind === 'channel').length,
      playlists: items.filter(i => i.kind === 'playlist').length,
    };
  }, [analysis]);

  const visibleItems = useMemo(() => {
    if (!analysis) return [];
    if (kindFilter === 'all') return analysis.items;
    return analysis.items.filter(i => i.kind === kindFilter);
  }, [analysis, kindFilter]);

  const toggleItem = (key: string) => {
    setAnalysis(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map(it => (it.key === key ? { ...it, checked: !it.checked } : it)),
      };
    });
  };

  const applyBatchSelection = (mode: 'all' | 'new' | 'none') => {
    setAnalysis(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map(it => {
          if (kindFilter !== 'all' && it.kind !== kindFilter) return it;
          if (mode === 'all') return { ...it, checked: true };
          if (mode === 'none') return { ...it, checked: false };
          return { ...it, checked: it.status === 'new' };
        }),
      };
    });
  };

  const runUnifiedExtract = async (
    selectedList: UnifiedCheckItem[],
    opts?: { forceIncludeShorts?: boolean; forcePlaylists?: boolean; allowDuplicatePlaylistVideos?: boolean }
  ) => {
    if (busy) return;
    let filteredList = selectedList;
    if (!opts?.forceIncludeShorts && !incShorts) {
      filteredList = filteredList.filter(i => i.kind !== 'short');
    }
    if (!filteredList.length) {
      toast('موردی برای استخراج انتخاب نشده است');
      return;
    }

    setBusy(true);
    setProgPct(0);
    setProgText('در حال آماده‌سازی...');

    try {
      const vidItems = filteredList.filter(i => i.video?.id);
      const chItems = filteredList.filter(i => i.channel);
      const plItems = filteredList.filter(i => i.playlist);
      const wantPlVideos = opts?.forcePlaylists || extractPlVideos;

      const errs: string[] = [];
      const plVids: Array<{ v: any; pid: string }> = [];

      // 1. Playlists
      if (plItems.length) {
        if (wantPlVideos) {
          let k = 0;
          for (const item of plItems) {
            const pl = item.playlist!;
            setProgText(`📃 خواندن پلی‌لیست ${++k} از ${plItems.length} ...`);
            try {
              const d = await fetchPlaylistData(pl.id);
              registerPlaylist(pl.id, d);
              d.videos.forEach(v => plVids.push({ v, pid: pl.id }));
            } catch (e) {
              errs.push(pl.id + ': ' + playlistErrorText(e));
            }
          }
        } else {
          mutate(d => {
            plItems.forEach((item, idx) => {
              const pl = item.playlist!;
              const prevDel = d.deletedLog['pl:' + pl.id] || 0;
              delete d.deletedLog['pl:' + pl.id];
              if (!d.playlists.some(p => p.id === pl.id)) {
                d.playlists.push({
                  id: pl.id,
                  url: `https://www.youtube.com/playlist?list=${pl.id}`,
                  title: `Playlist ${pl.id}`,
                  addedAt: safeReaddIso(prevDel, idx),
                  count: null,
                  priority: 0,
                  thumb: pl.vid ? getVideoThumbUrl(pl.vid, 'mq') : '',
                });
              }
            });
          });
        }
      }

      // 2. Channels
      let chAdded = 0;
      let chUpdated = 0;
      if (chItems.length) {
        const chCat = appData.channelCategories.includes(targetChCat) ? targetChCat : 'عمومی';
        setProgText(`📡 در حال دریافت اطلاعات ${chItems.length} کانال...`);
        const resolvedMap = new Map<
          string,
          { channelId: string; name: string; thumb: string; url: string }
        >();
        await Promise.all(
          chItems.map(async item => {
            const ch = item.channel!;
            try {
              const info = await resolveChannelMeta(ch);
              if (info) resolvedMap.set(ch.id, info);
            } catch {}
          })
        );
        const nowCh = getServerNowMs();
        mutate(d => {
          if (!d.channelCategories.includes(chCat)) d.channelCategories.push(chCat);
          d.lastChannelCategory = chCat;
          chItems.forEach((item, idx) => {
            const it = item.channel!;
            const info = resolvedMap.get(it.id);
            const ex = d.channels.find(
              c =>
                c.id === it.id ||
                (info?.channelId && c.channelId === info.channelId) ||
                (it.channelId && c.channelId === it.channelId) ||
                (it.handle && c.handle && c.handle.toLowerCase() === it.handle.toLowerCase()) ||
                (it.name && c.name && c.name.toLowerCase() === it.name.toLowerCase())
            );
            if (ex) {
              const cs = videoCats(ex);
              if (!cs.includes(chCat)) {
                setVideoCats(ex, [...cs, chCat]);
                stampCatsUpdated(ex, nowCh);
                chUpdated++;
              }
              if (info?.thumb && !ex.thumb) ex.thumb = info.thumb;
              if (info?.name && (!ex.name || ex.name === ex.channelId)) ex.name = info.name;
              if (info?.channelId && !ex.channelId) ex.channelId = info.channelId;
            } else {
              const prevDel = d.deletedLog['ch:' + it.id] || 0;
              delete d.deletedLog['ch:' + it.id];
              const chObj: ChannelItem = {
                id: it.id,
                name: info?.name || it.name || it.handle || it.channelId || 'Channel',
                url: info?.url || it.url || '',
                channelId: info?.channelId || it.channelId || '',
                handle: it.handle || '',
                thumb: info?.thumb || '',
                priority: 0,
                addedAt: safeReaddIso(prevDel, idx, nowCh),
              };
              setVideoCats(chObj, [chCat]);
              stampCatsUpdated(chObj, nowCh);
              d.channels.push(chObj);
              chAdded++;
            }
          });
        });
      }

      // 3. Videos + Playlist videos
      const directIds = vidItems.map(i => i.video!.id!).filter(Boolean);
      const inList = new Set(directIds);
      const takeFromPl: Array<{ v: any; pid: string }> = [];
      for (const { v, pid } of plVids) {
        if (inList.has(v.id)) continue;
        inList.add(v.id);
        if (previewMap.has(v.id)) continue;
        if (!opts?.allowDuplicatePlaylistVideos && savedMap.has(v.id)) continue;
        takeFromPl.push({ v, pid });
      }

      const plNeedMetaIds = takeFromPl
        .filter(({ v }) => isFallbackVideoTitle(v.title, v.id))
        .map(({ v }) => v.id);
      const fetchIds = [...new Set([...directIds, ...plNeedMetaIds])];

      let metaMap = new Map<string, any>();
      if (fetchIds.length) {
        setProgText(`0 از ${fetchIds.length} (0%)`);
        metaMap = await fetchVideosMetaSmart(fetchIds, (done, total) => {
          const p = total ? Math.round((done / total) * 100) : 100;
          setProgPct(p);
          setProgText(`${done} از ${total} (${p}%)`);
        });
      }

      const t0 = Date.now();
      const batch = new Date(t0).toISOString();
      let n = 0;
      const newVideos: VideoItem[] = [];

      for (const item of vidItems) {
        const id = item.video!.id!;
        const rawInfo = metaMap.get(id);
        const info = rawInfo
          ? {
              ...rawInfo,
              title: isFallbackVideoTitle(rawInfo.title, id)
                ? `Video (ID: ${id})`
                : rawInfo.title,
            }
          : {
              id,
              title: `Video (ID: ${id})`,
              channel: '',
              channelUrl: '',
              thumbnail: getVideoThumbUrl(id, 'mq'),
            };
        newVideos.push({
          ...info,
          thumbnail: getVideoThumbUrl(id, 'mq'),
          priority: 0,
          extractedAt: new Date(t0 + n++).toISOString(),
          batch,
          short: Boolean(item.video!.short),
        });
      }

      for (const { v, pid } of takeFromPl) {
        const info = metaMap.get(v.id);
        const resolvedTitle =
          info?.title && !isFallbackVideoTitle(info.title, v.id)
            ? info.title
            : !isFallbackVideoTitle(v.title, v.id)
              ? v.title
              : `Video (ID: ${v.id})`;
        newVideos.push({
          id: v.id,
          title: resolvedTitle,
          channel: v.channel || info?.channel || '',
          channelUrl: v.channelUrl || info?.channelUrl || '',
          viewCount:
            typeof v.viewCount === 'number' && Number.isFinite(v.viewCount) && v.viewCount >= 0
              ? Math.round(v.viewCount)
              : typeof info?.viewCount === 'number'
                ? info.viewCount
                : undefined,
          thumbnail: getVideoThumbUrl(v.id, 'mq'),
          priority: 0,
          extractedAt: new Date(t0 + n++).toISOString(),
          batch,
          fromPlaylist: pid,
        });
      }

      if (newVideos.length) {
        mutate(d => {
          newVideos.forEach((nv, idx) => {
            const prevDel = Math.max(
              d.deletedLog['v:' + nv.id] || 0,
              d.deletedLog['pv:' + nv.id] || 0
            );
            const itemIso = safeReaddIso(prevDel, idx);
            delete d.deletedLog['v:' + nv.id];
            delete d.deletedLog['pv:' + nv.id];
            const item = { ...nv, extractedAt: itemIso };
            const exIdx = d.previewQueue.findIndex(x => x.id === item.id);
            if (exIdx >= 0) d.previewQueue[exIdx] = item;
            else d.previewQueue.push(item);
          });
        });
      }

      if (errs.length) toast(errs[0]);

      const parts: string[] = [];
      if (newVideos.length) parts.push(`${newVideos.length} ویدیو به پیش‌نمایش`);
      if (chAdded || chUpdated) parts.push(`${chAdded + chUpdated} کانال`);
      if (plItems.length && !wantPlVideos) parts.push(`${plItems.length} پلی‌لیست`);

      if (!parts.length) {
        if (!errs.length) toast('موردی برای افزودن نبود');
        return;
      }

      setRawText('');
      setAnalysis(null);
      if (newVideos.length) setActiveTab('preview');
      else if (chAdded || chUpdated) setActiveTab('channels');
      else if (plItems.length) setActiveTab('playlists');
      toast(`✅ ${parts.join(' و ')} اضافه شد`, true);
    } finally {
      setBusy(false);
    }
  };

  const statusBadge = (st: ChecklistStatus) => {
    if (st === 'new') return <span className="tag" style={{ background: '#166534', color: '#fff', borderColor: '#166534' }}>🆕 جدید</span>;
    if (st === 'archive') return <span className="tag warn">♻️ در آرشیو</span>;
    if (st === 'preview') return <span className="tag">📝 در پیش‌نمایش</span>;
    return <span className="tag">✅ ثبت‌شده</span>;
  };

  const kindBadge = (k: ChecklistKind) => {
    if (k === 'short') return <span className="tag">🩳 شورت</span>;
    if (k === 'channel') return <span className="tag">📡 کانال</span>;
    if (k === 'playlist') return <span className="tag">📃 پلی‌لیست</span>;
    return <span className="tag">🎬 ویدیو</span>;
  };

  return (
    <section className="tab-panel" aria-label="افزودن لینک">
      <div className="section">
        <h2 style={{ marginTop: 0 }}>{t(lang, 'importTitle')}</h2>
        <p className="api-hint" style={{ marginTop: 0 }}>
          همه نوع لینک یا متن شامل 🎬 ویدیو، 🩳 Shorts، 📡 کانال (`@handle` یا لینک کانال) و 📃 پلی‌لیست را یکجا اینجا بچسبانید؛ برنامه به‌صورت خودکار نوع هر مورد و تکراری‌بودن آن را تشخیص می‌دهد.
        </p>
        <textarea
          id="linksInput"
          aria-label="لینک‌های یوتیوب"
          placeholder="لینک‌های ویدیو، شورت، کانال (@handle) یا پلی‌لیست یوتیوب را اینجا بچسبانید..."
          value={rawText}
          onChange={e => setRawText(e.target.value)}
        />
        <div className="flex-row" style={{ marginBottom: 0 }}>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={handleAnalyze}
          >
            {t(lang, 'extractBtn')}
          </button>
          {rawText.trim() && (
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() => {
                setRawText('');
                setAnalysis(null);
                setEmptyReport(false);
              }}
            >
              🧹 پاک کردن
            </button>
          )}
        </div>

        {emptyReport && (
          <div className="rep" style={{ color: '#ef4444' }}>
            هیچ لینک یوتیوب، کانال یا پلی‌لیستی پیدا نشد.
          </div>
        )}

        {analysis && (
          <div className="rep">
            <div style={{ marginBottom: 8 }}>
              🔎 <b>{counts.total}</b> مورد یکتا شناسایی شد ·{' '}
              🆕 جدید: <b>{counts.fresh}</b> · ♻️ تکراری در آرشیو: <b>{counts.inArch}</b> · 📝 در پیش‌نمایش: <b>{counts.inPrev}</b> ·{' '}
              🔁 تکرار در متن: <b>{analysis.dupVideoInline}</b> ·{' '}
              🎬 ویدیو: <b>{counts.videos}</b> · 🩳 شورت: <b>{counts.shorts}</b> ·{' '}
              📡 کانال: <b>{counts.channels}</b> · 📃 پلی‌لیست: <b>{counts.playlists}</b>
              {analysis.bad.length > 0 && (
                <>
                  {' '}
                  · ⚠️ نامعتبر: <b>{analysis.bad.length}</b>
                </>
              )}
            </div>

            {analysis.bad.length > 0 && (
              <details style={{ marginBottom: 8 }}>
                <summary>نمایش موارد نامعتبر ({analysis.bad.length})</summary>
                <div style={{ direction: 'ltr', fontSize: 12.5, wordBreak: 'break-all' }}>
                  {analysis.bad.slice(0, 20).map((b, i) => (
                    <div key={i}>{b}</div>
                  ))}
                </div>
              </details>
            )}

            <div className="imp-toolbar">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`chip ${kindFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setKindFilter('all')}
                >
                  همه ({counts.total})
                </button>
                {counts.videos > 0 && (
                  <button
                    type="button"
                    className={`chip ${kindFilter === 'video' ? 'active' : ''}`}
                    onClick={() => setKindFilter('video')}
                  >
                    🎬 ویدیو ({counts.videos})
                  </button>
                )}
                {counts.shorts > 0 && (
                  <button
                    type="button"
                    className={`chip ${kindFilter === 'short' ? 'active' : ''}`}
                    onClick={() => setKindFilter('short')}
                  >
                    🩳 شورت ({counts.shorts})
                  </button>
                )}
                {counts.channels > 0 && (
                  <button
                    type="button"
                    className={`chip ${kindFilter === 'channel' ? 'active' : ''}`}
                    onClick={() => setKindFilter('channel')}
                  >
                    📡 کانال ({counts.channels})
                  </button>
                )}
                {counts.playlists > 0 && (
                  <button
                    type="button"
                    className={`chip ${kindFilter === 'playlist' ? 'active' : ''}`}
                    onClick={() => setKindFilter('playlist')}
                  >
                    📃 پلی‌لیست ({counts.playlists})
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="outline"
                  style={{ fontSize: 12.5, padding: '4px 10px' }}
                  onClick={() => applyBatchSelection('all')}
                >
                  ☑️ تیک همه
                </button>
                <button
                  type="button"
                  className="outline"
                  style={{ fontSize: 12.5, padding: '4px 10px' }}
                  onClick={() => applyBatchSelection('new')}
                >
                  🆕 فقط جدیدها
                </button>
                <button
                  type="button"
                  className="outline"
                  style={{ fontSize: 12.5, padding: '4px 10px' }}
                  onClick={() => applyBatchSelection('none')}
                >
                  ✖️ برداشتن تیک‌ها
                </button>
              </div>
            </div>

            <div className="import-checklist" role="list" aria-label="فهرست موارد قابل انتخاب">
              {visibleItems.map(it => (
                <label
                  key={it.key}
                  className={`pp-row ${it.checked ? 'on' : ''}`}
                  role="listitem"
                >
                  <input
                    type="checkbox"
                    checked={it.checked}
                    onChange={() => toggleItem(it.key)}
                    style={{ position: 'absolute', opacity: 0, pointerEvents: 'none' }}
                  />
                  <span className="pp-check">{it.checked ? '✓' : ''}</span>
                  {kindBadge(it.kind)}
                  <div style={{ flex: 1, minWidth: 0, textAlign: 'start' }}>
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: 13.5,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {it.title}
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        opacity: 0.72,
                        direction: 'ltr',
                        textAlign: 'start',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {it.sub}
                    </div>
                  </div>
                  {statusBadge(it.status)}
                </label>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                <input
                  type="checkbox"
                  checked={incShorts}
                  onChange={e => setIncShorts(e.target.checked)}
                />
                شورت‌ها را هم بیاور
              </label>

              {counts.playlists > 0 && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                  <input
                    type="checkbox"
                    checked={extractPlVideos}
                    onChange={e => setExtractPlVideos(e.target.checked)}
                  />
                  ویدیوهای داخل پلی‌لیست‌ها را هم به پیش‌نمایش بیاور
                </label>
              )}

              {counts.channels > 0 && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
                  <span>دسته کانال‌های جدید:</span>
                  <select
                    value={
                      appData.channelCategories.includes(targetChCat) ? targetChCat : 'عمومی'
                    }
                    onChange={e => setTargetChCat(e.target.value)}
                  >
                    {appData.channelCategories.map(c => (
                      <option key={c} value={c}>
                        {chIconOf(c)} {c}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
              <button
                type="button"
                className="btn-primary"
                disabled={busy || counts.checked === 0}
                onClick={() => runUnifiedExtract(analysis.items.filter(i => i.checked))}
              >
                🚀 استخراج موارد تیک‌خورده ({counts.checked})
              </button>
              <button
                type="button"
                className="success"
                disabled={busy || counts.fresh === 0}
                onClick={() =>
                  runUnifiedExtract(analysis.items.filter(i => i.status === 'new'))
                }
              >
                🆕 فقط جدیدها ({counts.fresh})
              </button>
              <button
                type="button"
                style={{ background: '#17a2b8', color: '#fff', border: 0, padding: '8px 14px', borderRadius: 6, cursor: 'pointer' }}
                disabled={busy}
                onClick={() => runUnifiedExtract(analysis.items)}
              >
                📦 همه ({counts.total})
              </button>
              {counts.inArch > 0 && (
                <button
                  type="button"
                  style={{ background: '#6c757d', color: '#fff', border: 0, padding: '8px 14px', borderRadius: 6, cursor: 'pointer' }}
                  disabled={busy}
                  onClick={() =>
                    runUnifiedExtract(analysis.items.filter(i => i.status === 'archive'))
                  }
                >
                  ♻️ فقط تکراری‌ها ({counts.inArch})
                </button>
              )}
              {counts.shorts > 0 && (
                <button
                  type="button"
                  style={{ background: '#f59e0b', color: '#fff', border: 0, padding: '8px 14px', borderRadius: 6, cursor: 'pointer' }}
                  disabled={busy}
                  onClick={() =>
                    runUnifiedExtract(
                      analysis.items.filter(i => i.kind === 'short'),
                      { forceIncludeShorts: true }
                    )
                  }
                >
                  🩳 فقط شورت‌ها ({counts.shorts})
                </button>
              )}
              {counts.playlists > 0 && (
                <button
                  type="button"
                  style={{ background: '#8e24aa', color: '#fff', border: 0, padding: '8px 14px', borderRadius: 6, cursor: 'pointer' }}
                  disabled={busy}
                  onClick={() =>
                    runUnifiedExtract(
                      analysis.items.filter(i => i.kind === 'playlist'),
                      { forcePlaylists: true }
                    )
                  }
                >
                  📃 فقط پلی‌لیست‌ها ({counts.playlists})
                </button>
              )}
            </div>
          </div>
        )}

        {busy && (
          <div style={{ marginTop: 14 }}>
            <div className="meta-progress-track">
              <div className="meta-progress-bar" style={{ width: `${progPct}%` }} />
            </div>
            <div style={{ fontSize: 13.5, marginTop: 6 }}>{progText}</div>
          </div>
        )}
      </div>
    </section>
  );
};
