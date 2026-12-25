import React, { useMemo, useState } from 'react';
import {
  computeChannelCounts,
  filterVideos,
  groupPreviewBatches,
  sortVideos,
  type PreviewGroupingMode,
} from '../core/filters';
import { computeDeletionTs } from '../core/sync';
import { fmtDate, isFallbackVideoTitle, stampItemUpdated } from '../core/utils';
import { getServerNowMs } from '../lib/fileSync';
import { fetchVideosMetaSmart } from '../lib/youtubeApi';
import { useLibrary } from '../state/useLibraryStore';
import { IncrementalGrid } from './IncrementalGrid';
import { SearchableSelect, type SelectOptionItem } from './SearchableSelect';
import { VideoCard } from './VideoCard';

const SORT_LABELS: Record<string, string> = {
  newest: 'جدیدترین',
  oldest: 'قدیمی‌ترین',
  priority_desc: 'بیشترین اهمیت',
  priority_asc: 'کمترین اهمیت',
  views_desc: 'پربازدیدترین',
  views_asc: 'کم‌بازدیدترین',
};

export const PreviewTab: React.FC = () => {
  const {
    appData,
    lang,
    viewMode,
    filterPinned,
    toggleFilterPinned,
    selectedIds,
    selectIds,
    deselectIds,
    collapsedBatches,
    toggleBatch,
    mutate,
    toast,
  } = useLibrary();

  const [search, setSearch] = useState('');
  const [pri, setPri] = useState('');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('newest');
  const [groupingMode, setGroupingMode] = useState<PreviewGroupingMode>('auto');
  const [typeFilter, setTypeFilter] = useState('all');
  const [channel, setChannel] = useState('all');
  const [metaProg, setMetaProg] = useState<{ done: number; total: number } | null>(null);

  const channelOptions = useMemo<SelectOptionItem[]>(() => {
    const counts = computeChannelCounts(appData.previewQueue);
    const list: SelectOptionItem[] = [{ value: 'all', label: 'همه کانال‌ها' }];
    counts.forEach(({ name, count }) => {
      list.push({ value: name, label: name, count });
    });
    return list;
  }, [appData.previewQueue]);

  const effectiveChannel = useMemo(() => {
    if (channel === 'all') return 'all';
    return channelOptions.some(o => o.value === channel) ? channel : 'all';
  }, [channel, channelOptions]);

  const filteredVideos = useMemo(() => {
    const filtered = filterVideos(
      appData.previewQueue,
      pri,
      status,
      appData.watchProgress,
      typeFilter,
      effectiveChannel,
      search
    );
    return sortVideos(filtered, sort);
  }, [appData.previewQueue, appData.watchProgress, effectiveChannel, pri, search, sort, status, typeFilter]);

  const batches = useMemo(
    () => groupPreviewBatches(filteredVideos, sort, groupingMode),
    [filteredVideos, sort, groupingMode]
  );

  const hasAnyFilter =
    Boolean(search.trim()) ||
    Boolean(pri.trim()) ||
    status !== 'all' ||
    typeFilter !== 'all' ||
    effectiveChannel !== 'all';

  const clearAllFilters = () => {
    setSearch('');
    setPri('');
    setStatus('all');
    setTypeFilter('all');
    setChannel('all');
  };

  const allFilteredSelected =
    filteredVideos.length > 0 && filteredVideos.every(v => selectedIds.has(v.id));

  const toggleSelectAllFiltered = () => {
    const ids = filteredVideos.map(v => v.id);
    if (!ids.length) return;
    if (allFilteredSelected) deselectIds(ids);
    else selectIds(ids);
  };

  const selectBatch = (batchKey: string) => {
    const ids = appData.previewQueue
      .filter(v => (v.batch || 'old') === batchKey)
      .map(v => v.id);
    selectIds(ids);
  };

  const discardBatch = (batchKey: string) => {
    const count = appData.previewQueue.filter(v => (v.batch || 'old') === batchKey).length;
    if (!count) return;
    mutate(
      d => {
        for (const v of d.previewQueue) {
          if ((v.batch || 'old') === batchKey) {
            d.deletedLog['pv:' + v.id] = computeDeletionTs(v, d.deletedLog['pv:' + v.id]);
          }
        }
        d.previewQueue = d.previewQueue.filter(v => (v.batch || 'old') !== batchKey);
      },
      { immediateStorage: true }
    );
    toast(`دسته حذف شد (${count} ویدیو)`, true);
  };

  const refreshMeta = async (scope: 'preview' | 'batch', batchKey?: string) => {
    const pool =
      scope === 'batch' && batchKey
        ? appData.previewQueue.filter(v => (v.batch || 'old') === batchKey)
        : appData.previewQueue;
    const missing = pool.filter(
      v => isFallbackVideoTitle(v.title, v.id) || !v.channel || typeof v.viewCount !== 'number'
    );
    if (!missing.length) {
      toast('همه ویدیوهای این بخش عنوان، کانال و بازدید دارند');
      return;
    }
    setMetaProg({ done: 0, total: missing.length });
    try {
      const fetched = await fetchVideosMetaSmart(
        missing.map(v => v.id),
        (done, total) => setMetaProg({ done, total })
      );
      let updated = 0;
      const nowMs = getServerNowMs();
      mutate(
        d => {
          const apply = (v: any) => {
            const info = fetched.get(v.id);
            if (!info) return;
            let touched = false;
            if (
              isFallbackVideoTitle(v.title, v.id) &&
              info.title &&
              !isFallbackVideoTitle(info.title, v.id)
            ) {
              v.title = info.title;
              touched = true;
            }
            if (!v.channel && info.channel) {
              v.channel = info.channel;
              if (!v.channelUrl && info.channelUrl) v.channelUrl = info.channelUrl;
              touched = true;
            }
            if (typeof info.viewCount === 'number' && v.viewCount !== info.viewCount) {
              v.viewCount = info.viewCount;
              touched = true;
            }
            if (touched) {
              stampItemUpdated(v, nowMs);
              updated++;
            }
          };
          d.previewQueue.forEach(apply);
          d.savedVideos.forEach(apply);
          d.queues.forEach(q => q.items.forEach(apply));
        },
        { pushHistory: false }
      );
      toast(
        updated
          ? `✅ عنوان، کانال و بازدید برای ${updated} مورد به‌روزرسانی شد`
          : 'اطلاعات جدیدی دریافت نشد'
      );
    } finally {
      setTimeout(() => setMetaProg(null), 400);
    }
  };

  const dirClosed = lang === 'en' ? '▶' : '◀';

  return (
    <section className="tab-panel" aria-label="پیش‌نمایش">
      <div className={`filter-bar compact-filter-bar ${filterPinned ? 'pinned-filter-bar' : ''}`}>
        <input
          id="pvSearchInput"
          type="search"
          placeholder="🔍 جستجو در عنوان یا کانال..."
          aria-label="جستجو در پیش‌نمایش"
          style={{ flex: '1 1 155px', minWidth: 135 }}
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <input
          id="pvPri"
          type="text"
          placeholder="⭐ اهمیت (6-8)"
          aria-label="فیلتر اهمیت"
          style={{ width: 112 }}
          value={pri}
          onChange={e => setPri(e.target.value)}
        />
        <select id="pvStatus" aria-label="وضعیت تماشا" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="all">وضعیت: همه</option>
          <option value="watched">دیده شده</option>
          <option value="unwatched">دیده نشده</option>
        </select>
        <select id="pvSort" aria-label="مرتب‌سازی" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="newest">مرتب‌سازی: جدیدترین</option>
          <option value="oldest">قدیمی‌ترین</option>
          <option value="priority_desc">اهمیت: زیاد به کم</option>
          <option value="priority_asc">اهمیت: کم به زیاد</option>
          <option value="views_desc">👁️ پربازدیدترین</option>
          <option value="views_asc">👁️ کم‌بازدیدترین</option>
        </select>
        <select
          id="pvGrouping"
          aria-label="حالت دسته‌بندی"
          value={groupingMode}
          onChange={e => setGroupingMode(e.target.value as PreviewGroupingMode)}
        >
          <option value="auto">دسته: خودکار</option>
          <option value="flat">دسته: یکجا</option>
          <option value="by_day">دسته: روزانه</option>
        </select>
        <select id="pvType" aria-label="فیلتر نوع" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
          <option value="all">نوع: همه</option>
          <option value="short">🩳 فقط شورت</option>
          <option value="video">🎬 بدون شورت</option>
        </select>
        <SearchableSelect
          value={effectiveChannel}
          onChange={setChannel}
          options={channelOptions}
          mode="channel"
          ariaLabel="فیلتر کانال"
        />
        <div className="flt-actions">
          <button
            type="button"
            className="outline"
            onClick={() => refreshMeta('preview')}
            title="دریافت نام کانال و تعداد بازدید برای ویدیوها"
          >
            🔄 کانال و بازدید
          </button>
          {filteredVideos.length > 0 && (
            <button
              type="button"
              className="outline"
              onClick={toggleSelectAllFiltered}
            >
              {allFilteredSelected ? '✖️ لغو تیک همه' : '☑️ انتخاب همه'}
            </button>
          )}
          {hasAnyFilter && (
            <button type="button" className="outline clear-filters-btn" onClick={clearAllFilters}>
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

      {metaProg && (
        <div className="meta-progress">
          <div className="meta-progress-track">
            <div
              className="meta-progress-bar"
              style={{
                width: `${metaProg.total ? Math.round((metaProg.done / metaProg.total) * 100) : 100}%`,
              }}
            />
          </div>
          <div className="meta-progress-pct">
            🔄 پیدا کردن کانال و بازدید: {metaProg.done} از {metaProg.total}
          </div>
        </div>
      )}

      {filteredVideos.length === 0 ? (
        <p style={{ color: '#777' }}>خالی</p>
      ) : (
        <div>
          {batches.map(([k, items]) => {
            const isCol = Boolean(k && collapsedBatches.has(k));
            const label = k
              ? k === 'old'
                ? '🕰️ بدون تاریخ (قدیمی)'
                : '📅 استخراج‌شده: ' + fmtDate(k)
              : `🌐 همه ویدیوهای پیش‌نمایش (${SORT_LABELS[sort] || sort})`;
            return (
              <section key={k || 'all'} className={`batch ${isCol ? 'collapsed' : ''}`}>
                <div className="batch-head">
                  {k && (
                    <button
                      type="button"
                      className="batch-toggle"
                      title="جمع/باز کردن این دسته"
                      aria-label="جمع یا باز کردن دسته"
                      onClick={() => toggleBatch(k)}
                    >
                      {isCol ? dirClosed : '▼'}
                    </button>
                  )}
                  <span>
                    {label} — {items.length} ویدیو
                  </span>
                  <button
                    type="button"
                    className="outline"
                    style={{ padding: '5px 11px', borderRadius: 4, fontSize: 13.5 }}
                    onClick={() => refreshMeta(k ? 'batch' : 'preview', k || undefined)}
                    title="دریافت نام کانال و بازدید برای این دسته"
                  >
                    🔄 کانال و بازدید
                  </button>
                  <button
                    type="button"
                    className="btn-select"
                    style={{ padding: '5px 11px', borderRadius: 4 }}
                    onClick={() => (k ? selectBatch(k) : selectIds(items.map(v => v.id)))}
                  >
                    ✅ {k ? 'انتخاب این دسته' : 'انتخاب همه'}
                  </button>
                  {k && (
                    <button
                      type="button"
                      className="danger"
                      onClick={() => discardBatch(k)}
                    >
                      🗑️ حذف دسته
                    </button>
                  )}
                </div>
                {!isCol && (
                  <IncrementalGrid
                    items={items}
                    className={`grid view-${viewMode}`}
                    keyExtractor={v => v.id}
                    renderItem={v => (
                      <VideoCard
                        video={v}
                        mode="preview"
                        onFilterChannel={ch => setChannel(ch)}
                      />
                    )}
                  />
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
};
