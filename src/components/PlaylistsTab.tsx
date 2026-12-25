import React, { useMemo, useState } from 'react';
import { filterPlaylists } from '../core/filters';
import { plParse } from '../core/parsers';
import { computeDeletionTs, safeReaddIso } from '../core/sync';
import type { PlaylistItem } from '../core/types';
import { decodeHtml, fmtDate, getVideoThumbUrl } from '../core/utils';
import { copyTextWithFallback } from '../lib/fileSync';
import { fetchPlaylistData, playlistErrorText } from '../lib/youtubeApi';
import { useLibrary } from '../state/useLibraryStore';
import { IncrementalGrid } from './IncrementalGrid';

export const PlaylistsTab: React.FC = () => {
  const {
    appData,
    viewMode,
    filterPinned,
    toggleFilterPinned,
    mutate,
    savedMap,
    previewMap,
    registerPlaylist,
    refreshMissingPlaylistsMeta,
    setActiveTab,
    openModal,
    toast,
  } = useLibrary();

  const [plInput, setPlInput] = useState('');
  const [plNow, setPlNow] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [pri, setPri] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sort, setSort] = useState('newest');
  const [selectedPlIds, setSelectedPlIds] = useState<Set<string>>(() => new Set());
  const [plMultiOpen, setPlMultiOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  const filtered = useMemo(
    () =>
      filterPlaylists(appData.playlists || [], {
        query,
        priority: pri,
        status: statusFilter,
        sort,
      }),
    [appData.playlists, pri, query, sort, statusFilter]
  );

  const togglePlSelection = (id: string) => {
    setPlMultiOpen(true);
    setSelectedPlIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    const ids = filtered.map(p => p.id);
    if (!ids.length) return;
    setPlMultiOpen(true);
    const allSel = ids.every(id => selectedPlIds.has(id));
    setSelectedPlIds(prev => {
      const next = new Set(prev);
      if (allSel) {
        ids.forEach(id => next.delete(id));
      } else {
        ids.forEach(id => next.add(id));
      }
      return next;
    });
  };

  const importPlaylist = async (id: string, suppressSwitch = false) => {
    const p = appData.playlists.find(x => x.id === id);
    if (!p) return 0;
    setStatusMsg({ text: `⏳ در حال دریافت «${p.title}» ...`, ok: true });
    try {
      const d = await fetchPlaylistData(id);
      registerPlaylist(id, d);
      const t0 = Date.now();
      const batch = new Date(t0).toISOString();
      let added = 0;
      let dupA = 0;
      let dupP = 0;
      const toAdd: any[] = [];
      for (const v of d.videos) {
        if (previewMap.has(v.id)) {
          dupP++;
          continue;
        }
        if (savedMap.has(v.id)) {
          dupA++;
          continue;
        }
        toAdd.push({
          id: v.id,
          title: decodeHtml(v.title),
          channel: v.channel ? decodeHtml(v.channel) : '',
          channelUrl: v.channelUrl || '',
          viewCount:
            typeof v.viewCount === 'number' && Number.isFinite(v.viewCount) && v.viewCount >= 0
              ? Math.round(v.viewCount)
              : undefined,
          thumbnail: getVideoThumbUrl(v.id, 'mq'),
          priority: 0,
          extractedAt: new Date(t0 + added++).toISOString(),
          batch,
          fromPlaylist: id,
        });
      }
      if (toAdd.length) {
        mutate(draft => {
          toAdd.forEach((item, idx) => {
            const prevDel = Math.max(
              draft.deletedLog['v:' + item.id] || 0,
              draft.deletedLog['pv:' + item.id] || 0
            );
            item.extractedAt = safeReaddIso(prevDel, idx);
            delete draft.deletedLog['v:' + item.id];
            delete draft.deletedLog['pv:' + item.id];
            draft.previewQueue.push(item);
          });
        });
      }
      setStatusMsg({
        text: `✅ ${added} ویدیو به پیش‌نمایش اضافه شد (${dupA} تکراری در آرشیو و ${dupP} از قبل در پیش‌نمایش رد شد)`,
        ok: true,
      });
      if (!suppressSwitch && added > 0) setTimeout(() => setActiveTab('preview'), 900);
      return added;
    } catch (e) {
      setStatusMsg({ text: playlistErrorText(e), ok: false });
      return 0;
    }
  };

  const bulkImportSelectedPlaylists = async () => {
    const ids = [...selectedPlIds];
    if (!ids.length || bulkBusy) return;
    setBulkBusy(true);
    let totalAdded = 0;
    try {
      for (const id of ids) {
        totalAdded += await importPlaylist(id, true);
      }
      setSelectedPlIds(new Set());
      setPlMultiOpen(false);
      toast(`✅ از ${ids.length} پلی‌لیست، ${totalAdded} ویدیو به پیش‌نمایش اضافه شد`);
      if (totalAdded > 0) setActiveTab('preview');
    } finally {
      setBulkBusy(false);
    }
  };

  const bulkCopySelectedPlaylists = async () => {
    const urls = [...selectedPlIds].map(id => `https://www.youtube.com/playlist?list=${id}`);
    if (!urls.length) return;
    const text = urls.join('\n');
    const ok = await copyTextWithFallback(text);
    if (ok) toast(`📋 ${urls.length} لینک پلی‌لیست کپی شد`);
    else openModal({ type: 'copy-fallback', text });
  };

  const bulkOpenSelectedPlaylists = () => {
    const ids = [...selectedPlIds];
    if (!ids.length) return;
    for (const id of ids) {
      const a = document.createElement('a');
      a.href = `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    if (ids.length > 1) {
      toast(`🚀 درخواست باز شدن ${ids.length} پلی‌لیست ارسال شد`);
    }
  };

  const bulkDeleteSelectedPlaylists = () => {
    const ids = new Set(selectedPlIds);
    if (!ids.size) return;
    mutate(
      d => {
        for (const id of ids) {
          const p = d.playlists.find(x => x.id === id);
          d.deletedLog['pl:' + id] = computeDeletionTs(p, d.deletedLog['pl:' + id]);
        }
        d.playlists = d.playlists.filter(p => !ids.has(p.id));
      },
      { immediateStorage: true }
    );
    setSelectedPlIds(new Set());
    setPlMultiOpen(false);
    toast(`🗑️ ${ids.size} پلی‌لیست حذف شد`, true);
  };

  const handleAddPlaylists = async () => {
    const items = plParse(plInput);
    if (!items.length) {
      setStatusMsg({ text: 'لینک پلی‌لیست معتبری پیدا نشد', ok: false });
      return;
    }
    const fresh = items.filter(x => !appData.playlists.some(p => p.id === x.id));
    if (fresh.length) {
      mutate(d => {
        fresh.forEach((x, idx) => {
          const prevDel = d.deletedLog['pl:' + x.id] || 0;
          delete d.deletedLog['pl:' + x.id];
          d.playlists.push({
            id: x.id,
            url: 'https://www.youtube.com/playlist?list=' + x.id,
            title: 'Playlist ' + x.id,
            addedAt: safeReaddIso(prevDel, idx),
            count: null,
            priority: 0,
            thumb: x.vid ? getVideoThumbUrl(x.vid, 'mq') : '',
          });
        });
      });
    }
    setPlInput('');
    setStatusMsg({
      text: `✅ ${fresh.length} پلی‌لیست جدید اضافه شد${
        items.length - fresh.length ? ` (${items.length - fresh.length} تکراری)` : ''
      } — در حال گرفتن نام و تصویر...`,
      ok: true,
    });
    await refreshMissingPlaylistsMeta(false);
    setStatusMsg({
      text: `✅ ${fresh.length} پلی‌لیست جدید اضافه شد${
        items.length - fresh.length ? ` (${items.length - fresh.length} تکراری)` : ''
      }`,
      ok: true,
    });
    if (plNow) {
      for (const x of items) await importPlaylist(x.id);
    }
  };

  const changePlPri = (id: string, delta: number) => {
    mutate(d => {
      const p = d.playlists.find(x => x.id === id);
      if (p) p.priority = (p.priority || 0) + delta;
    });
  };

  const renamePl = (p: PlaylistItem) => {
    openModal({
      type: 'prompt',
      title: 'تغییر نام پلی‌لیست',
      defaultValue: p.title,
      onConfirm: nextName => {
        const clean = nextName.trim();
        if (!clean) return;
        mutate(d => {
          const item = d.playlists.find(x => x.id === p.id);
          if (item) {
            item.title = clean;
            item.titleEdited = true;
          }
        });
      },
    });
  };

  const deletePl = (id: string) => {
    mutate(
      d => {
        const p = d.playlists.find(x => x.id === id);
        d.deletedLog['pl:' + id] = computeDeletionTs(p, d.deletedLog['pl:' + id]);
        d.playlists = d.playlists.filter(p => p.id !== id);
      },
      { immediateStorage: true }
    );
    setSelectedPlIds(prev => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    toast('پلی‌لیست حذف شد', true);
  };

  const allFilteredSelected =
    filtered.length > 0 && filtered.every(p => selectedPlIds.has(p.id));

  return (
    <section className="tab-panel" aria-label="پلی‌لیست‌ها">
      <div className="section">
        <textarea
          value={plInput}
          onChange={e => setPlInput(e.target.value)}
          placeholder="لینک پلی‌لیست‌های یوتیوب را اینجا بچسبان (هر خط یا با فاصله)..."
          aria-label="لینک پلی‌لیست‌ها"
          style={{ height: 80 }}
        />
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn-primary" onClick={handleAddPlaylists}>
            ➕ ذخیره پلی‌لیست(ها)
          </button>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13.5 }}>
            <input
              type="checkbox"
              checked={plNow}
              onChange={e => setPlNow(e.target.checked)}
            />
            هم‌زمان ویدیوها را هم استخراج کن
          </label>
          <button
            type="button"
            className="outline"
            onClick={() => refreshMissingPlaylistsMeta(true)}
            title="گرفتن دوباره نام و تصویر برای پلی‌لیست‌هایی که ندارند"
          >
            🔄 نام و تصویر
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

      <div className={`filter-bar compact-filter-bar ${filterPinned ? 'pinned-filter-bar' : ''}`}>
        <input
          type="search"
          placeholder="🔍 جستجو در نام پلی‌لیست یا سازنده..."
          aria-label="جستجو در پلی‌لیست‌ها"
          style={{ flex: '1 1 170px', minWidth: 145 }}
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <input
          type="text"
          inputMode="numeric"
          placeholder="⭐ اهمیت (3)"
          aria-label="فیلتر اهمیت"
          style={{ width: 98 }}
          value={pri}
          onChange={e => setPri(e.target.value)}
        />
        <select
          aria-label="وضعیت دریافت"
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
        >
          <option value="all">وضعیت: همه</option>
          <option value="imp">✅ دریافت‌شده</option>
          <option value="notimp">⏳ دریافت‌نشده</option>
        </select>
        <select
          aria-label="مرتب‌سازی پلی‌لیست"
          value={sort}
          onChange={e => setSort(e.target.value)}
        >
          <option value="newest">🕒 جدیدترین</option>
          <option value="oldest">🕰️ قدیمی‌ترین</option>
          <option value="priority_desc">★ بیشترین اهمیت</option>
          <option value="priority_asc">★ کمترین اهمیت</option>
          <option value="name">🔤 الفبا</option>
          <option value="count">🎬 تعداد ویدیو</option>
        </select>

        <div className="flt-actions">
          {filtered.length > 0 && (
            <button
              type="button"
              className="outline"
              onClick={handleToggleSelectAllVisible}
            >
              {allFilteredSelected ? '✖️ لغو تیک همه' : '☑️ انتخاب همه'}
            </button>
          )}
          {(Boolean(query.trim()) ||
            Boolean(pri.trim()) ||
            statusFilter !== 'all' ||
            sort !== 'newest') && (
            <button
              type="button"
              className="outline clear-filters-btn"
              onClick={() => {
                setQuery('');
                setPri('');
                setStatusFilter('all');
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

      {filtered.length === 0 ? (
        <p style={{ color: '#888' }}>
          {appData.playlists.length ? 'موردی با این فیلتر پیدا نشد' : 'هنوز پلی‌لیستی اضافه نشده'}
        </p>
      ) : (
        <IncrementalGrid
          items={filtered}
          className={`grid view-${viewMode}`}
          keyExtractor={p => p.id}
          renderItem={p => {
            const isSel = selectedPlIds.has(p.id);
            return (
              <div
                className={`card pl-card ${isSel ? 'selected' : ''}`}
                data-pid={p.id}
                onClickCapture={e => {
                  if (selectedPlIds.size === 0) return;
                  const target = e.target as HTMLElement;
                  if (target.closest('button, input, select, textarea')) return;
                  e.preventDefault();
                  e.stopPropagation();
                  togglePlSelection(p.id);
                }}
              >
                <input
                  type="checkbox"
                  className="card-checkbox"
                  checked={isSel}
                  onChange={() => togglePlSelection(p.id)}
                  aria-label={`انتخاب پلی‌لیست ${decodeHtml(p.title)}`}
                />
                <div className="pl-bars">
                  <i />
                  <i />
                </div>
                <a
                  href={p.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="thumb-container pl-thumb"
                >
                  <div className="pl-ph2">📃</div>
                  {p.thumb && (
                    <img
                      loading="lazy"
                      decoding="async"
                      src={p.thumb.replace('/hqdefault.jpg', '/mqdefault.jpg')}
                      alt={decodeHtml(p.title)}
                    />
                  )}
                  <div className="pl-count">
                    {p.count != null ? (
                      <>
                        <b>{p.count}</b>
                        <span>ویدیو</span>
                      </>
                    ) : (
                      <>
                        <b>☰</b>
                        <span>پلی‌لیست</span>
                      </>
                    )}
                  </div>
                </a>
                <div className="card-content">
                  <a
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="card-title"
                  >
                    {decodeHtml(p.title)}
                  </a>
                  {p.channel && <div className="pl-ch">{decodeHtml(p.channel)}</div>}
                  <div className="priority-control">
                    <button
                      type="button"
                      className="priority-btn"
                      onClick={() => changePlPri(p.id, -1)}
                      aria-label="کاهش اهمیت"
                    >
                      −
                    </button>
                    <span className="pri-val">★ {p.priority || 0}</span>
                    <button
                      type="button"
                      className="priority-btn"
                      onClick={() => changePlPri(p.id, 1)}
                      aria-label="افزایش اهمیت"
                    >
                      +
                    </button>
                  </div>
                  <div className="card-date">
                    🕒 {fmtDate(p.addedAt)}
                    {p.importedAt && (
                      <>
                        <br />
                        📥 آخرین دریافت: {fmtDate(p.importedAt)}
                      </>
                    )}
                  </div>
                  <div className="pl-act">
                    <button
                      type="button"
                      className="success"
                      style={{ flex: 1 }}
                      onClick={() => importPlaylist(p.id)}
                    >
                      📥 ویدیوها → پیش‌نمایش
                    </button>
                    <button
                      type="button"
                      className="outline"
                      title="تغییر نام"
                      onClick={() => renamePl(p)}
                    >
                      ✏️
                    </button>
                    <button
                      type="button"
                      className="danger"
                      title="حذف"
                      onClick={() => deletePl(p.id)}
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

      {(plMultiOpen || selectedPlIds.size > 0) && (
        <div
          className="multi-select-bar"
          role="region"
          aria-label="انتخاب چندگانه پلی‌لیست‌ها"
        >
          <span style={{ fontWeight: 'bold', color: 'var(--primary)' }}>
            {selectedPlIds.size} پلی‌لیست انتخاب شده
          </span>
          <button type="button" className="btn-select" onClick={handleToggleSelectAllVisible}>
            ☑️ انتخاب همه در صفحه
          </button>
          <button
            type="button"
            className="btn-select"
            onClick={() => {
              setPlMultiOpen(true);
              setSelectedPlIds(new Set());
            }}
          >
            ✖️ لغو انتخاب
          </button>
          <button
            type="button"
            className="btn-select"
            onClick={() => {
              setPlMultiOpen(false);
              setSelectedPlIds(new Set());
            }}
          >
            ✕ بستن
          </button>
          <button
            type="button"
            className="success"
            disabled={selectedPlIds.size === 0 || bulkBusy}
            onClick={bulkImportSelectedPlaylists}
          >
            📥 {bulkBusy ? 'در حال دریافت...' : 'ویدیوها → پیش‌نمایش'}
          </button>
          <button
            type="button"
            className="btn-select"
            disabled={selectedPlIds.size === 0}
            onClick={bulkCopySelectedPlaylists}
          >
            📋 کپی لینک‌ها
          </button>
          <button
            type="button"
            className="btn-select"
            disabled={selectedPlIds.size === 0}
            onClick={bulkOpenSelectedPlaylists}
          >
            🔗 باز کردن همه
          </button>
          <button
            type="button"
            className="danger"
            disabled={selectedPlIds.size === 0 || bulkBusy}
            onClick={bulkDeleteSelectedPlaylists}
          >
            🗑️ حذف
          </button>
        </div>
      )}
    </section>
  );
};
