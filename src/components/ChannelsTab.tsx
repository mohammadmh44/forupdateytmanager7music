import React, { useEffect, useMemo, useRef, useState } from 'react';
import { filterChannels } from '../core/filters';
import { parseChannelsInput, parseTakeoutSubscriptions } from '../core/parsers';
import { computeDeletionTs, safeReaddIso } from '../core/sync';
import type { ChannelItem, ParsedChannelInput } from '../core/types';
import {
  decodeHtml,
  fmtDate,
  formatViews,
  getVideoThumbUrl,
  hexToRgba,
  setVideoCats,
  stampCatsUpdated,
  stampItemUpdated,
  videoCats,
} from '../core/utils';
import { getServerNowMs } from '../lib/fileSync';
import {
  fetchChannelRecentVideos,
  resolveChannelMeta,
  type ChannelRecentVideo,
} from '../lib/youtubeApi';
import { useLibrary } from '../state/useLibraryStore';
import { IncrementalGrid } from './IncrementalGrid';
import { SearchableSelect, type SelectOptionItem } from './SearchableSelect';

export const ChannelsTab: React.FC = () => {
  const {
    appData,
    activeChannelCat,
    setActiveChannelCat,
    setArchiveCat,
    setArchiveChannelFilter,
    setActiveTab,
    setCatManagerScope,
    viewMode,
    filterPinned,
    toggleFilterPinned,
    chColOf,
    chIconOf,
    savedMap,
    previewMap,
    mutate,
    openModal,
    toast,
  } = useLibrary();

  const [chInput, setChInput] = useState('');
  const [targetAddCat, setTargetAddCat] = useState(
    appData.lastChannelCategory || 'عمومی'
  );
  const [statusMsg, setStatusMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('newest');
  const [avatarStatus, setAvatarStatus] = useState<string | null>(null);
  const [latestFeed, setLatestFeed] = useState<{
    title: string;
    videos: ChannelRecentVideo[];
  } | null>(null);
  const [selectedChIds, setSelectedChIds] = useState<Set<string>>(() => new Set());
  const [chMultiOpen, setChMultiOpen] = useState(false);
  const [bulkChCat, setBulkChCat] = useState(appData.lastChannelCategory || 'عمومی');
  const [selectedFeedIds, setSelectedFeedIds] = useState<Set<string>>(() => new Set());
  const [brokenThumbIds, setBrokenThumbIds] = useState<Set<string>>(() => new Set());

  const fileRef = useRef<HTMLInputElement>(null);
  const attemptedRef = useRef<Set<string>>(new Set());
  const avatarBusyRef = useRef(false);
  const avatarPromiseRef = useRef<Promise<void> | null>(null);

  const channelCatCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const ch of appData.channels) {
      for (const c of videoCats(ch)) {
        map.set(c, (map.get(c) || 0) + 1);
      }
    }
    return map;
  }, [appData.channels]);

  const channelCatOptions = useMemo<SelectOptionItem[]>(
    () =>
      appData.channelCategories.map(c => ({
        value: c,
        label: c,
        color: chColOf(c),
        icon: chIconOf(c),
      })),
    [appData.channelCategories, chColOf, chIconOf]
  );

  const filteredChannels = useMemo(
    () =>
      filterChannels(appData.channels, {
        category: activeChannelCat,
        query: search,
        sort,
      }),
    [activeChannelCat, appData.channels, search, sort]
  );

  const toggleChSelection = (id: string) => {
    setChMultiOpen(true);
    setSelectedChIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleSelectAllVisibleCh = () => {
    const ids = filteredChannels.map(c => c.id);
    if (!ids.length) return;
    setChMultiOpen(true);
    const allSel = ids.every(id => selectedChIds.has(id));
    setSelectedChIds(prev => {
      const next = new Set(prev);
      if (allSel) ids.forEach(id => next.delete(id));
      else ids.forEach(id => next.add(id));
      return next;
    });
  };

  const enrichChannelsMeta = async (
    list: ChannelItem[],
    showProgress: boolean,
    forceAll = false
  ): Promise<void> => {
    if (avatarBusyRef.current) {
      if (!showProgress) return;
      setAvatarStatus('⏳ در حال اتمام بررسی قبلی و شروع دریافت آواتارها...');
      try {
        await avatarPromiseRef.current;
      } catch {}
      if (avatarBusyRef.current) return;
    }

    const needAvatar = (ch: ChannelItem) =>
      forceAll || !ch.thumb || brokenThumbIds.has(ch.id);
    const filtered = list.filter(needAvatar);
    const targets = showProgress ? filtered : filtered.slice(0, 30);
    if (!targets.length) {
      if (showProgress) {
        toast('همه کانال‌ها آواتار دارند ✅');
      }
      return;
    }

    avatarBusyRef.current = true;
    const run = (async () => {
      let done = 0;
      let changed = 0;
      const fixedIds: string[] = [];
      const updates = new Map<
        string,
        { name?: string; channelId?: string; handle?: string; thumb?: string; url?: string }
      >();
      const updateBar = () => {
        if (showProgress) {
          setAvatarStatus(`🖼️ در حال دریافت آواتار کانال‌ها: ${done} از ${targets.length}...`);
        }
      };
      updateBar();
      let idx = 0;
      try {
        const worker = async () => {
          while (idx < targets.length) {
            const ch = targets[idx++];
            attemptedRef.current.add(ch.id);
            const info = await resolveChannelMeta(ch);
            if (info) {
              const patch: {
                name?: string;
                channelId?: string;
                handle?: string;
                thumb?: string;
                url?: string;
              } = {};
              const cleanHandle = (ch.handle || '').replace(/^@+/, '').toLowerCase();
              const curNameLower = (ch.name || '').trim().toLowerCase();
              if (
                info.name &&
                (!ch.name ||
                  ch.name === ch.channelId ||
                  (cleanHandle && curNameLower === cleanHandle))
              ) {
                patch.name = info.name;
              }
              if (info.channelId && !ch.channelId) patch.channelId = info.channelId;
              if (info.thumb && (ch.thumb !== info.thumb || brokenThumbIds.has(ch.id))) {
                patch.thumb = info.thumb;
                fixedIds.push(ch.id);
                changed++;
              }
              if (info.url && (!ch.url || ch.url.includes('search_query='))) {
                patch.url = info.url;
              }
              if (Object.keys(patch).length) updates.set(ch.id, patch);
            }
            done++;
            updateBar();
          }
        };
        await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
      } finally {
        avatarBusyRef.current = false;
        avatarPromiseRef.current = null;
        if (fixedIds.length) {
          setBrokenThumbIds(prev => {
            const next = new Set(prev);
            let removed = false;
            for (const fid of fixedIds) {
              if (next.delete(fid)) removed = true;
            }
            return removed ? next : prev;
          });
        }
        if (updates.size) {
          const nowMs = getServerNowMs();
          mutate(
            d => {
              for (const ch of d.channels) {
                const p = updates.get(ch.id);
                if (!p) continue;
                if (p.name) ch.name = p.name;
                if (p.channelId) ch.channelId = p.channelId;
                if (p.thumb) ch.thumb = p.thumb;
                if (p.url) ch.url = p.url;
                stampItemUpdated(ch, nowMs);
              }
            },
            { pushHistory: false }
          );
        }
        if (showProgress) {
          setAvatarStatus(
            changed
              ? `✅ آواتار ${changed} کانال با موفقیت دریافت شد`
              : 'آواتار جدیدی پیدا نشد (لینک/هندل کانال یا اینترنت را بررسی کنید)'
          );
          setTimeout(() => setAvatarStatus(null), 4000);
          toast(changed ? `✅ آواتار ${changed} کانال دریافت شد` : 'آواتار جدیدی پیدا نشد');
        }
      }
    })();

    avatarPromiseRef.current = run;
    return run;
  };

  useEffect(() => {
    const missing = appData.channels.filter(
      ch => !ch.thumb && !attemptedRef.current.has(ch.id)
    );
    if (missing.length) enrichChannelsMeta(missing, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appData.channels.length]);

  const mergeParsedChannels = (items: ParsedChannelInput[]) => {
    const cat = targetAddCat || appData.lastChannelCategory || 'عمومی';
    const now = Date.now();
    let added = 0;
    let updated = 0;
    const toEnrich: ChannelItem[] = [];
    const nowMs = getServerNowMs();
    mutate(d => {
      if (!d.channelCategories.includes(cat)) d.channelCategories.push(cat);
      d.lastChannelCategory = cat;
      items.forEach((it, idx) => {
        const ex = d.channels.find(
          c =>
            c.id === it.id ||
            (it.channelId && c.channelId === it.channelId) ||
            (it.handle && c.handle && c.handle.toLowerCase() === it.handle.toLowerCase()) ||
            (it.name && c.name && c.name.toLowerCase() === it.name.toLowerCase())
        );
        if (ex) {
          const cs = videoCats(ex);
          if (!cs.includes(cat)) {
            setVideoCats(ex, [...cs, cat]);
            stampCatsUpdated(ex, nowMs);
            updated++;
          }
          if (!ex.url && it.url) ex.url = it.url;
          if (!ex.channelId && it.channelId) ex.channelId = it.channelId;
          if (!ex.handle && it.handle) ex.handle = it.handle;
        } else {
          const prevDel = d.deletedLog['ch:' + it.id] || 0;
          delete d.deletedLog['ch:' + it.id];
          const chObj: ChannelItem = {
            id: it.id,
            name: it.name || it.handle || it.channelId || 'Channel',
            url: it.url || '',
            channelId: it.channelId || '',
            handle: it.handle || '',
            thumb: '',
            priority: 0,
            addedAt: safeReaddIso(prevDel, idx, nowMs),
          };
          setVideoCats(chObj, [cat]);
          stampCatsUpdated(chObj, nowMs);
          d.channels.push(chObj);
          toEnrich.push(chObj);
          added++;
        }
      });
    });
    if (toEnrich.length) enrichChannelsMeta(toEnrich, false);
    return { added, updated };
  };

  const handleAddChannels = () => {
    const parsed = parseChannelsInput(chInput);
    if (!parsed.length) {
      setStatusMsg({ text: 'لینک یا نام کانالی وارد نشده است', ok: false });
      return;
    }
    const r = mergeParsedChannels(parsed);
    setChInput('');
    setStatusMsg({
      text: `✅ ${r.added} کانال جدید اضافه شد${
        r.updated ? ` (${r.updated} کانال به این دسته هم اضافه شد)` : ''
      }`,
      ok: true,
    });
  };

  const handleImportTakeoutSubs = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = ev => {
      const parsed = parseTakeoutSubscriptions(String(ev.target?.result || ''));
      if (!parsed.length) {
        setStatusMsg({
          text: 'کانالی در فایل اشتراک‌ها پیدا نشد (فایل subscriptions.csv یا subscriptions.json یوتیوب را انتخاب کنید)',
          ok: false,
        });
        return;
      }
      const res = mergeParsedChannels(parsed);
      setStatusMsg({
        text: `✅ از فایل اشتراک‌ها: ${res.added} کانال جدید اضافه شد${
          res.updated ? ` و ${res.updated} کانال دسته‌بندی شدند` : ''
        }`,
        ok: true,
      });
      toast(`📥 ${res.added} کانال از Takeout وارد شد`);
    };
    r.readAsText(f);
    e.target.value = '';
  };

  const handleImportFromLibrary = () => {
    const all = [...appData.savedVideos, ...appData.previewQueue];
    const map = new Map<string, ParsedChannelInput>();
    all.forEach(v => {
      const name = String(v.channel || '').trim();
      if (!name) return;
      const url = String(v.channelUrl || '').trim();
      const chIdM = url.match(/\/channel\/(UC[\w-]{10,})/i);
      const hM = url.match(/youtube\.com\/(@[\w.\-]+)/i);
      const channelId = chIdM ? chIdM[1] : '';
      const handle = hM ? hM[1] : '';
      const id = channelId
        ? `uc_${channelId}`
        : handle
          ? `h_${handle.toLowerCase()}`
          : `n_${name.toLowerCase()}`;
      if (!map.has(id)) {
        map.set(id, {
          id,
          name,
          url: url || `https://www.youtube.com/results?search_query=${encodeURIComponent(name)}`,
          channelId,
          handle,
        });
      }
    });
    const items = [...map.values()];
    if (!items.length) {
      setStatusMsg({
        text: 'هنوز ویدیویی با نام کانال در آرشیو یا پیش‌نمایش نیست. در تب آرشیو «🔄 کانال و بازدید» را بزنید.',
        ok: false,
      });
      return;
    }
    const res = mergeParsedChannels(items);
    setStatusMsg({
      text: `✅ ${res.added} کانال از آرشیو و پیش‌نمایش استخراج شد${
        res.updated ? ` (${res.updated} مورد به‌روزرسانی شد)` : ''
      }`,
      ok: true,
    });
  };

  const handleFetchSingleLatest = async (ch: ChannelItem) => {
    setStatusMsg({ text: `⏳ در حال دریافت آخرین ویدیوهای «${ch.name}»...`, ok: true });
    const vids = await fetchChannelRecentVideos(ch);
    vids.sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
    setSelectedFeedIds(new Set());
    setLatestFeed({ title: `🆕 آخرین ویدیوهای ${ch.name}`, videos: vids });
    setStatusMsg({
      text: `✅ ${vids.length} ویدیوی اخیر برای «${ch.name}» دریافت شد`,
      ok: true,
    });
  };

  const fetchLatestForChannelsList = async (L: ChannelItem[], titleLabel: string) => {
    if (!L.length) {
      setStatusMsg({ text: 'کانالی برای بررسی انتخاب نشده است', ok: false });
      return;
    }
    setStatusMsg({ text: `⏳ در حال بررسی آخرین ویدیوهای ${L.length} کانال...`, ok: true });
    const all: ChannelRecentVideo[] = [];
    let idx = 0;
    const worker = async () => {
      while (idx < L.length) {
        const ch = L[idx++];
        const vids = await fetchChannelRecentVideos(ch);
        all.push(...vids);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, L.length) }, worker));
    const seen = new Set<string>();
    const uniq = all.filter(v => {
      if (!v || seen.has(v.id)) return false;
      seen.add(v.id);
      return true;
    });
    uniq.sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
    setSelectedFeedIds(new Set());
    setLatestFeed({ title: titleLabel, videos: uniq });
    setStatusMsg({
      text: `✅ ${uniq.length} ویدیو از ${L.length} کانال بررسی شد`,
      ok: true,
    });
  };

  const handleFetchCategoryLatest = async () => {
    const L = filterChannels(appData.channels, {
      category: activeChannelCat,
      sort: 'priority_desc',
    }).slice(0, 15);
    const label = activeChannelCat === 'all' ? 'همه کانال‌ها' : activeChannelCat;
    await fetchLatestForChannelsList(L, `🆕 جدیدترین ویدیوهای دسته «${label}»`);
  };

  const addFeedVideosBatch = (videos: ChannelRecentVideo[], dest: 'preview' | 'archive') => {
    if (!videos.length) return;
    const now = new Date().toISOString();
    let count = 0;
    if (dest === 'archive') {
      const nowMs = getServerNowMs();
      mutate(d => {
        videos.forEach((v, idx) => {
          if (d.savedVideos.some(x => x.id === v.id)) return;
          const prevDel = Math.max(d.deletedLog['v:' + v.id] || 0, d.deletedLog['pv:' + v.id] || 0);
          delete d.deletedLog['v:' + v.id];
          delete d.deletedLog['pv:' + v.id];
          const nv: any = {
            id: v.id,
            title: decodeHtml(v.title),
            channel: decodeHtml(v.channel || ''),
            channelUrl: v.channelUrl || '',
            viewCount: typeof v.viewCount === 'number' ? v.viewCount : undefined,
            thumbnail: getVideoThumbUrl(v.id, 'mq'),
            priority: 0,
            addedAt: safeReaddIso(prevDel, idx, nowMs),
          };
          setVideoCats(nv, [d.lastCategory || 'عمومی']);
          stampCatsUpdated(nv, nowMs);
          d.savedVideos.push(nv);
          d.previewQueue = d.previewQueue.filter(x => x.id !== v.id);
          count++;
        });
      });
      toast(
        count ? `✅ ${count} ویدیو به آرشیو اضافه شد` : 'این ویدیوها از قبل در آرشیو هستند',
        count > 0
      );
    } else {
      mutate(d => {
        videos.forEach((v, idx) => {
          if (d.previewQueue.some(x => x.id === v.id)) return;
          const prevDel = Math.max(d.deletedLog['v:' + v.id] || 0, d.deletedLog['pv:' + v.id] || 0);
          delete d.deletedLog['v:' + v.id];
          delete d.deletedLog['pv:' + v.id];
          d.previewQueue.push({
            id: v.id,
            title: decodeHtml(v.title),
            channel: decodeHtml(v.channel || ''),
            channelUrl: v.channelUrl || '',
            viewCount: typeof v.viewCount === 'number' ? v.viewCount : undefined,
            thumbnail: getVideoThumbUrl(v.id, 'mq'),
            priority: 0,
            extractedAt: safeReaddIso(prevDel, idx),
            batch: now,
          });
          count++;
        });
      });
      toast(
        count ? `📝 ${count} ویدیو به پیش‌نمایش اضافه شد` : 'این ویدیوها از قبل در پیش‌نمایش هستند',
        count > 0
      );
    }
  };

  const addFeedVideo = (v: ChannelRecentVideo, dest: 'preview' | 'archive') => {
    if (dest === 'archive' && savedMap.has(v.id)) {
      toast('این ویدیو از قبل در آرشیو هست');
      return;
    }
    if (dest === 'preview' && previewMap.has(v.id)) {
      toast('این ویدیو از قبل در پیش‌نمایش هست');
      return;
    }
    addFeedVideosBatch([v], dest);
  };

  const openCategoryChannels = () => {
    const L = filterChannels(appData.channels, { category: activeChannelCat });
    if (!L.length) {
      toast('کانالی در این دسته نیست');
      return;
    }
    const urls = L.map(
      ch => ch.url || `https://www.youtube.com/results?search_query=${encodeURIComponent(ch.name)}`
    ).slice(0, 15);
    for (const href of urls) {
      const a = document.createElement('a');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    if (urls.length > 1) toast(`🚀 درخواست باز شدن ${urls.length} کانال ارسال شد`);
  };

  const effectiveBulkChCat = appData.channelCategories.includes(bulkChCat)
    ? bulkChCat
    : appData.channelCategories[0] || 'عمومی';

  const bulkAssignChannelsCategory = () => {
    if (!selectedChIds.size) return;
    const ids = new Set(selectedChIds);
    const nowMs = getServerNowMs();
    mutate(d => {
      d.lastChannelCategory = effectiveBulkChCat;
      for (const ch of d.channels) {
        if (!ids.has(ch.id)) continue;
        const cs = videoCats(ch);
        if (!cs.includes(effectiveBulkChCat)) {
          setVideoCats(ch, [...cs, effectiveBulkChCat]);
          stampCatsUpdated(ch, nowMs);
        }
      }
    });
    setSelectedChIds(new Set());
    setChMultiOpen(false);
    toast(`📡 ${ids.size} کانال به دسته «${effectiveBulkChCat}» اضافه شدند`, true);
  };

  const bulkOpenSelectedChannels = () => {
    const picked = appData.channels.filter(c => selectedChIds.has(c.id)).slice(0, 15);
    if (!picked.length) return;
    for (const ch of picked) {
      const href =
        ch.url || `https://www.youtube.com/results?search_query=${encodeURIComponent(ch.name)}`;
      const a = document.createElement('a');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    if (picked.length > 1) toast(`🚀 درخواست باز شدن ${picked.length} کانال ارسال شد`);
  };

  const bulkDeleteSelectedChannels = () => {
    const ids = new Set(selectedChIds);
    if (!ids.size) return;
    mutate(
      d => {
        for (const id of ids) {
          const ch = d.channels.find(x => x.id === id);
          d.deletedLog['ch:' + id] = computeDeletionTs(ch, d.deletedLog['ch:' + id]);
        }
        d.channels = d.channels.filter(ch => !ids.has(ch.id));
      },
      { immediateStorage: true }
    );
    setSelectedChIds(new Set());
    setChMultiOpen(false);
    toast(`🗑️ ${ids.size} کانال حذف شد`, true);
  };

  const shownFeedVideos = latestFeed ? latestFeed.videos.slice(0, 24) : [];
  const allFeedSelected =
    shownFeedVideos.length > 0 && shownFeedVideos.every(v => selectedFeedIds.has(v.id));
  const allFilteredChSelected =
    filteredChannels.length > 0 && filteredChannels.every(ch => selectedChIds.has(ch.id));

  return (
    <section className="tab-panel" aria-label="کانال‌های دنبال‌شده">
      <div className="section">
        <textarea
          value={chInput}
          onChange={e => setChInput(e.target.value)}
          placeholder="لینک کانال یوتیوب (@handle یا /channel/UC...) یا حتی نام کانال را بچسبان (هر خط یکی)..."
          aria-label="لینک یا نام کانال‌ها"
          style={{ height: 76 }}
        />
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <SearchableSelect
            value={
              appData.channelCategories.includes(targetAddCat)
                ? targetAddCat
                : appData.channelCategories[0] || 'عمومی'
            }
            onChange={val => setTargetAddCat(val)}
            options={channelCatOptions}
            ariaLabel="دسته مقصد کانال‌ها"
          />
          <button
            type="button"
            className="outline"
            onClick={() =>
              openModal({
                type: 'new-group',
                kind: 'channel',
                onCreated: name => setTargetAddCat(name),
              })
            }
            title="دسته جدید"
          >
            ➕ دسته جدید
          </button>
          <button type="button" className="btn-primary" onClick={handleAddChannels}>
            ➕ افزودن کانال(ها)
          </button>
          <button
            type="button"
            className="outline"
            onClick={() => fileRef.current?.click()}
            title="وارد کردن فایل subscriptions.csv یا subscriptions.json از Google Takeout"
          >
            📥 ایمپورت Takeout اشتراک‌ها
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.json"
            style={{ display: 'none' }}
            onChange={handleImportTakeoutSubs}
          />
          <button
            type="button"
            className="outline"
            onClick={handleImportFromLibrary}
            title="استخراج خودکار همه کانال‌های موجود در آرشیو و پیش‌نمایش"
          >
            ✨ استخراج از ویدیوهای من
          </button>
        </div>
        {statusMsg && (
          <div
            style={{
              marginTop: 8,
              fontSize: 13.5,
              color: statusMsg.ok ? '#22c55e' : '#ef4444',
            }}
          >
            {statusMsg.text}
          </div>
        )}
      </div>

      <div className="ch-cats-bar">
        <button
          type="button"
          className={`chip ${activeChannelCat === 'all' ? 'active' : ''}`}
          onClick={() => setActiveChannelCat('all')}
        >
          🌐 همه <small>({appData.channels.length})</small>
        </button>
        {appData.channelCategories.map(c => {
          const on = activeChannelCat === c;
          const col = chColOf(c);
          return (
            <button
              key={c}
              type="button"
              className={`chip ${on ? 'active' : ''}`}
              style={on ? { background: col, borderColor: col } : undefined}
              onClick={() => setActiveChannelCat(c)}
              onDoubleClick={() =>
                openModal({ type: 'group-editor', kind: 'channel', name: c })
              }
              title="کلیک برای فیلتر · دوبار کلیک برای ویرایش دسته"
            >
              {chIconOf(c)} {c} <small>({channelCatCounts.get(c) || 0})</small>
            </button>
          );
        })}
        {activeChannelCat !== 'all' && (
          <button
            type="button"
            className="chip"
            title="ویرایش نام، رنگ و ایموجی این دسته"
            onClick={() =>
              openModal({ type: 'group-editor', kind: 'channel', name: activeChannelCat })
            }
          >
            ✏️ ویرایش دسته
          </button>
        )}
        <button
          type="button"
          className="chip"
          onClick={() => openModal({ type: 'new-group', kind: 'channel' })}
        >
          ➕ دسته جدید
        </button>
        <button
          type="button"
          className="chip"
          title="مدیریت کامل دسته‌بندی‌های کانال‌ها"
          onClick={() => {
            setCatManagerScope('channel');
            setActiveTab('categories');
          }}
        >
          🗂️ مدیریت دسته‌ها
        </button>
      </div>

      <div className={`filter-bar compact-filter-bar ${filterPinned ? 'pinned-filter-bar' : ''}`}>
        <input
          type="search"
          placeholder="🔍 جستجو در کانال‌ها..."
          aria-label="جستجو در کانال‌ها"
          style={{ flex: '1 1 165px', minWidth: 140 }}
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <select
          aria-label="مرتب‌سازی کانال‌ها"
          value={sort}
          onChange={e => setSort(e.target.value)}
        >
          <option value="newest">🕒 جدیدترین</option>
          <option value="priority_desc">★ بیشترین اهمیت</option>
          <option value="name">🔤 الفبا</option>
        </select>

        <div className="flt-actions">
          <button
            type="button"
            className="success"
            onClick={handleFetchCategoryLatest}
            title="دریافت آخرین ویدیوهای کانال‌های این دسته"
          >
            🔄 آخرین ویدیوهای این دسته
          </button>
          <button
            type="button"
            className="outline"
            onClick={() => {
              const missing = appData.channels.filter(
                ch => !ch.thumb || brokenThumbIds.has(ch.id)
              );
              if (!missing.length) {
                toast('همه کانال‌ها آواتار دارند ✅');
                return;
              }
              missing.forEach(ch => attemptedRef.current.delete(ch.id));
              enrichChannelsMeta(missing, true, false);
            }}
            title="دریافت خودکار آواتار (تصویر پروفایل) برای کانال‌های بدون عکس یا دارای عکس خراب"
          >
            🖼️ دریافت آواتارها
          </button>
          <button
            type="button"
            className="outline"
            onClick={openCategoryChannels}
            title="باز کردن تب کانال‌های این دسته در یوتیوب"
          >
            🚀 باز کردن تب‌های دسته
          </button>
          {filteredChannels.length > 0 && (
            <button
              type="button"
              className="outline"
              onClick={handleToggleSelectAllVisibleCh}
            >
              {allFilteredChSelected ? '✖️ لغو تیک همه' : '☑️ انتخاب همه'}
            </button>
          )}
          {(activeChannelCat !== 'all' || Boolean(search.trim()) || sort !== 'newest') && (
            <button
              type="button"
              className="outline clear-filters-btn"
              onClick={() => {
                setActiveChannelCat('all');
                setSearch('');
                setSort('newest');
              }}
              title="پاک کردن همه فیلترها"
            >
              🧹 پاک کردن
            </button>
          )}
          <button
            type="button"
            className={`outline filter-pin-btn ${filterPinned ? 'active' : ''}`}
            aria-pressed={filterPinned}
            onClick={toggleFilterPinned}
            title={
              filterPinned
                ? 'لغو پین فیلتر هنگام اسکرول'
                : 'پین کردن فیلتر برای همراهی هنگام اسکرول'
            }
          >
            {filterPinned ? '📌 پین شده' : '📌 پین'}
          </button>
        </div>
      </div>

      {avatarStatus && <div className="meta-progress">{avatarStatus}</div>}

      {latestFeed && (
        <div className="ch-latest-box">
          <div className="ch-latest-head" style={{ flexWrap: 'wrap' }}>
            <h4 style={{ margin: 0 }}>{latestFeed.title}</h4>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {shownFeedVideos.length > 0 && (
                <button
                  type="button"
                  className="outline"
                  style={{ fontSize: 12.5, padding: '4px 10px' }}
                  onClick={() => {
                    if (allFeedSelected) setSelectedFeedIds(new Set());
                    else setSelectedFeedIds(new Set(shownFeedVideos.map(v => v.id)));
                  }}
                >
                  {allFeedSelected ? '✖️ لغو تیک همه' : `☑️ انتخاب همه (${shownFeedVideos.length})`}
                </button>
              )}
              {selectedFeedIds.size > 0 && (
                <>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ fontSize: 12.5, padding: '4px 10px' }}
                    onClick={() => {
                      const picked = shownFeedVideos.filter(v => selectedFeedIds.has(v.id));
                      addFeedVideosBatch(picked, 'preview');
                      setSelectedFeedIds(new Set());
                    }}
                  >
                    ➕ به پیش‌نمایش ({selectedFeedIds.size})
                  </button>
                  <button
                    type="button"
                    className="success"
                    style={{ fontSize: 12.5, padding: '4px 10px' }}
                    onClick={() => {
                      const picked = shownFeedVideos.filter(v => selectedFeedIds.has(v.id));
                      addFeedVideosBatch(picked, 'archive');
                      setSelectedFeedIds(new Set());
                    }}
                  >
                    📁 به آرشیو ({selectedFeedIds.size})
                  </button>
                </>
              )}
              <button
                type="button"
                className="outline"
                style={{ fontSize: 12.5, padding: '4px 10px' }}
                onClick={() => {
                  setLatestFeed(null);
                  setSelectedFeedIds(new Set());
                }}
              >
                ✕ بستن فید
              </button>
            </div>
          </div>

          {latestFeed.videos.length === 0 ? (
            <p style={{ color: '#888', margin: '6px 0' }}>
              ویدیویی دریافت نشد. مطمئن شوید کانال لینک/هندل معتبر دارد یا کلید YouTube API را در
              تنظیمات وارد کنید.
            </p>
          ) : (
            <div className="ch-feed-grid">
              {shownFeedVideos.map(v => {
                const inA = savedMap.has(v.id);
                const inP = previewMap.has(v.id);
                const viewsTxt = formatViews(v.viewCount);
                const feedSel = selectedFeedIds.has(v.id);
                return (
                  <div
                    key={v.id}
                    className={`ch-feed-item ${feedSel ? 'selected' : ''}`}
                    style={{ position: 'relative' }}
                  >
                    <input
                      type="checkbox"
                      className="card-checkbox"
                      checked={feedSel}
                      onChange={() =>
                        setSelectedFeedIds(prev => {
                          const next = new Set(prev);
                          if (next.has(v.id)) next.delete(v.id);
                          else next.add(v.id);
                          return next;
                        })
                      }
                      aria-label={`انتخاب ${decodeHtml(v.title)}`}
                    />
                    <a
                      href={`https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <img loading="lazy" decoding="async" src={v.thumbnail} alt="" />
                    </a>
                    <div className="ch-feed-body">
                      <a
                        href={`https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="card-title"
                        style={{ fontSize: 13.5 }}
                      >
                        {decodeHtml(v.title)}
                      </a>
                      <div style={{ fontSize: 12.5, opacity: 0.8 }}>
                        📺 {decodeHtml(v.channel)} {viewsTxt && `· 👁️ ${viewsTxt}`}{' '}
                        {inA ? (
                          <span className="tag">✅ در آرشیو</span>
                        ) : inP ? (
                          <span className="tag">📝 در پیش‌نمایش</span>
                        ) : null}
                      </div>
                      {v.publishedAt && (
                        <div className="card-date">🕒 {fmtDate(v.publishedAt)}</div>
                      )}
                      <div className="pl-act">
                        <button
                          type="button"
                          className="outline"
                          style={{ flex: 1, fontSize: 12.5 }}
                          onClick={() => addFeedVideo(v, 'preview')}
                        >
                          ➕ پیش‌نمایش
                        </button>
                        <button
                          type="button"
                          className="success"
                          style={{ fontSize: 12.5 }}
                          onClick={() => addFeedVideo(v, 'archive')}
                        >
                          📁 آرشیو
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {filteredChannels.length === 0 ? (
        <p style={{ color: '#888' }}>
          {appData.channels.length
            ? 'در این دسته یا جستجو کانالی پیدا نشد'
            : 'هنوز کانالی اضافه نشده — لینک کانال‌ها را بچسبانید یا از آرشیو استخراج کنید'}
        </p>
      ) : (
        <IncrementalGrid
          items={filteredChannels}
          className={`grid view-${viewMode}`}
          keyExtractor={ch => ch.id}
          renderItem={ch => {
            const cs = videoCats(ch);
            const col = chColOf(cs[0]);
            const safeUrl =
              ch.url ||
              `https://www.youtube.com/results?search_query=${encodeURIComponent(ch.name)}`;
            const fallbackIcon = chIconOf(cs[0]);
            const isSel = selectedChIds.has(ch.id);
            const tintBg = `linear-gradient(to top, ${hexToRgba(col, 0.14)}, var(--card) 58%)`;
            return (
              <div
                className={`card ch-card ${isSel ? 'selected' : ''}`}
                data-chid={ch.id}
                style={{ borderColor: col, background: tintBg }}
                onClickCapture={e => {
                  if (selectedChIds.size === 0) return;
                  const target = e.target as HTMLElement;
                  if (target.closest('button, input, select, textarea, .cat-chip')) return;
                  e.preventDefault();
                  e.stopPropagation();
                  toggleChSelection(ch.id);
                }}
              >
                <input
                  type="checkbox"
                  className="card-checkbox"
                  checked={isSel}
                  onChange={() => toggleChSelection(ch.id)}
                  aria-label={`انتخاب کانال ${decodeHtml(ch.name)}`}
                />
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="thumb-container"
                >
                  {ch.thumb && !brokenThumbIds.has(ch.id) ? (
                    <img
                      className="ch-avatar"
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      src={ch.thumb}
                      alt={decodeHtml(ch.name)}
                      onError={() => {
                        setBrokenThumbIds(prev => {
                          if (prev.has(ch.id)) return prev;
                          const next = new Set(prev);
                          next.add(ch.id);
                          return next;
                        });
                      }}
                    />
                  ) : (
                    <div className="ch-avatar">{fallbackIcon}</div>
                  )}
                </a>
                <div className="card-content">
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="card-title"
                  >
                    {decodeHtml(ch.name)}
                  </a>
                  {ch.handle && (
                    <div style={{ fontSize: 12.5, opacity: 0.7, direction: 'ltr', textAlign: 'start' }}>
                      {ch.handle}
                    </div>
                  )}
                  <div className="priority-control">
                    <button
                      type="button"
                      className="priority-btn"
                      aria-label="کاهش اهمیت"
                      onClick={() => {
                        const nowMs = getServerNowMs();
                        mutate(d => {
                          const target = d.channels.find(x => x.id === ch.id);
                          if (target) {
                            target.priority = (target.priority || 0) - 1;
                            stampItemUpdated(target, nowMs);
                          }
                        });
                      }}
                    >
                      −
                    </button>
                    <span className="pri-val">★ {ch.priority || 0}</span>
                    <button
                      type="button"
                      className="priority-btn"
                      aria-label="افزایش اهمیت"
                      onClick={() => {
                        const nowMs = getServerNowMs();
                        mutate(d => {
                          const target = d.channels.find(x => x.id === ch.id);
                          if (target) {
                            target.priority = (target.priority || 0) + 1;
                            stampItemUpdated(target, nowMs);
                          }
                        });
                      }}
                    >
                      +
                    </button>
                  </div>
                  <div className="cat-chips">
                    {cs.map(c => (
                      <button
                        key={c}
                        type="button"
                        className="cat-chip"
                        style={{ background: chColOf(c) }}
                        onClick={() => setActiveChannelCat(c)}
                      >
                        {chIconOf(c)} {c}
                      </button>
                    ))}
                  </div>
                  <div className="cat-row">
                    <button
                      type="button"
                      className="plus-btn"
                      title="دسته‌بندی کانال"
                      aria-label="دسته‌بندی کانال"
                      onClick={() => openModal({ type: 'channel-cats', id: ch.id })}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="outline grp-btn"
                      onClick={() => openModal({ type: 'channel-cats', id: ch.id })}
                    >
                      انتخاب دسته{cs.length > 1 ? ` (${cs.length})` : ''}
                    </button>
                  </div>
                  <div className="pl-act">
                    <button
                      type="button"
                      className="outline"
                      style={{ flex: 1, fontSize: 12.5 }}
                      onClick={() => handleFetchSingleLatest(ch)}
                    >
                      🔄 آخرین ویدیوها
                    </button>
                    <button
                      type="button"
                      className="outline"
                      style={{ fontSize: 12.5 }}
                      title="نمایش ویدیوهای این کانال در آرشیو"
                      onClick={() => {
                        setArchiveCat('all');
                        setArchiveChannelFilter(ch.name);
                        setActiveTab('archive');
                      }}
                    >
                      🔍 آرشیو
                    </button>
                    <button
                      type="button"
                      className="danger"
                      title="حذف"
                      onClick={() => {
                        mutate(
                          d => {
                            const target = d.channels.find(x => x.id === ch.id);
                            d.deletedLog['ch:' + ch.id] = computeDeletionTs(
                              target,
                              d.deletedLog['ch:' + ch.id]
                            );
                            d.channels = d.channels.filter(x => x.id !== ch.id);
                          },
                          { immediateStorage: true }
                        );
                        setSelectedChIds(prev => {
                          if (!prev.has(ch.id)) return prev;
                          const next = new Set(prev);
                          next.delete(ch.id);
                          return next;
                        });
                        toast('کانال حذف شد', true);
                      }}
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              </div>
            );
          }}
        />
      )}

      {(chMultiOpen || selectedChIds.size > 0) && (
        <div
          className="multi-select-bar"
          role="region"
          aria-label="انتخاب چندگانه کانال‌ها"
        >
          <span style={{ fontWeight: 'bold', color: 'var(--primary)' }}>
            {selectedChIds.size} کانال انتخاب شده
          </span>
          <button type="button" className="btn-select" onClick={handleToggleSelectAllVisibleCh}>
            ☑️ انتخاب همه در صفحه
          </button>
          <button
            type="button"
            className="btn-select"
            onClick={() => {
              setChMultiOpen(true);
              setSelectedChIds(new Set());
            }}
          >
            ✖️ لغو انتخاب
          </button>
          <button
            type="button"
            className="btn-select"
            onClick={() => {
              setChMultiOpen(false);
              setSelectedChIds(new Set());
            }}
          >
            ✕ بستن
          </button>
          <SearchableSelect
            value={effectiveBulkChCat}
            onChange={val => setBulkChCat(val)}
            options={channelCatOptions}
            up
            ariaLabel="انتخاب دسته برای کانال‌ها"
          />
          <button
            type="button"
            className="btn-primary"
            disabled={selectedChIds.size === 0}
            onClick={bulkAssignChannelsCategory}
          >
            🏷️ افزودن به دسته
          </button>
          <button
            type="button"
            className="success"
            disabled={selectedChIds.size === 0}
            onClick={() => {
              const picked = appData.channels.filter(c => selectedChIds.has(c.id));
              fetchLatestForChannelsList(
                picked,
                `🆕 آخرین ویدیوهای ${picked.length} کانال انتخاب‌شده`
              );
            }}
          >
            🔄 آخرین ویدیوها
          </button>
          <button
            type="button"
            className="btn-select"
            disabled={selectedChIds.size === 0}
            onClick={bulkOpenSelectedChannels}
          >
            🔗 باز کردن همه
          </button>
          <button
            type="button"
            className="danger"
            disabled={selectedChIds.size === 0}
            onClick={bulkDeleteSelectedChannels}
          >
            🗑️ حذف
          </button>
        </div>
      )}
    </section>
  );
};
