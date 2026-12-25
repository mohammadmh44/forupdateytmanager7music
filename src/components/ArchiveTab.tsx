import React, { useMemo, useState } from 'react';
import { computeChannelCounts, filterVideos, sortVideos } from '../core/filters';
import { isFallbackVideoTitle, stampItemUpdated, videoCats } from '../core/utils';
import { getServerNowMs } from '../lib/fileSync';
import { fetchVideosMetaSmart } from '../lib/youtubeApi';
import { useLibrary } from '../state/useLibraryStore';
import { IncrementalGrid } from './IncrementalGrid';
import { SearchableSelect, type SelectOptionItem } from './SearchableSelect';
import { VideoCard } from './VideoCard';

export const ArchiveTab: React.FC = () => {
  const {
    appData,
    archiveCat,
    setArchiveCat,
    archiveChannelFilter,
    setArchiveChannelFilter,
    viewMode,
    filterPinned,
    toggleFilterPinned,
    selectedIds,
    selectIds,
    deselectIds,
    categoryCounts,
    colOf,
    iconOf,
    openModal,
    mutate,
    toast,
  } = useLibrary();

  const [search, setSearch] = useState('');
  const [pri, setPri] = useState('');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('newest');
  const [typeFilter, setTypeFilter] = useState('all');
  const [metaProg, setMetaProg] = useState<{ done: number; total: number } | null>(null);

  const baseList = useMemo(() => {
    if (archiveCat === 'all') return appData.savedVideos;
    return appData.savedVideos.filter(v => videoCats(v).includes(archiveCat));
  }, [appData.savedVideos, archiveCat]);

  const catOptions = useMemo<SelectOptionItem[]>(() => {
    const list: SelectOptionItem[] = [
      { value: 'all', label: 'همه پوشه‌ها', count: appData.savedVideos.length },
    ];
    for (const c of appData.categories) {
      list.push({
        value: c,
        label: c,
        color: colOf(c),
        icon: iconOf(c),
        count: categoryCounts.get(c) || 0,
      });
    }
    return list;
  }, [appData.categories, appData.savedVideos.length, categoryCounts, colOf, iconOf]);

  const channelOptions = useMemo<SelectOptionItem[]>(() => {
    const counts = computeChannelCounts(baseList);
    const list: SelectOptionItem[] = [{ value: 'all', label: 'همه کانال‌ها' }];
    counts.forEach(({ name, count }) => {
      list.push({ value: name, label: name, count });
    });
    return list;
  }, [baseList]);

  const filteredVideos = useMemo(() => {
    const filtered = filterVideos(
      baseList,
      pri,
      status,
      appData.watchProgress,
      typeFilter,
      archiveChannelFilter,
      search
    );
    return sortVideos(filtered, sort);
  }, [archiveChannelFilter, appData.watchProgress, baseList, pri, search, sort, status, typeFilter]);

  const hasScopeFilter =
    archiveCat !== 'all' ||
    archiveChannelFilter !== 'all' ||
    Boolean(search.trim()) ||
    status !== 'all' ||
    typeFilter !== 'all' ||
    Boolean(pri.trim());

  const clearAllFilters = () => {
    setSearch('');
    setPri('');
    setStatus('all');
    setTypeFilter('all');
    setArchiveChannelFilter('all');
    setArchiveCat('all');
  };

  const allFilteredSelected =
    filteredVideos.length > 0 && filteredVideos.every(v => selectedIds.has(v.id));

  const toggleSelectAllFiltered = () => {
    const ids = filteredVideos.map(v => v.id);
    if (!ids.length) return;
    if (allFilteredSelected) deselectIds(ids);
    else selectIds(ids);
  };

  const refreshArchiveMeta = async () => {
    const missing = filteredVideos.filter(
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
          d.savedVideos.forEach(apply);
          d.previewQueue.forEach(apply);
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

  const activeCol = archiveCat === 'all' ? '' : colOf(archiveCat);

  return (
    <section className="tab-panel" aria-label="آرشیو ویدیوها">
      <div
        id="archiveHeaderSection"
        className={`archive-header-card compact-filter-card ${filterPinned ? 'pinned-filter-bar' : ''}`}
        style={
          archiveCat !== 'all'
            ? { borderTop: `4px solid ${activeCol}` }
            : undefined
        }
      >
        <div className="compact-head-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {archiveCat === 'all' ? (
              <h2 style={{ margin: 0, fontSize: 14.5 }}>
                ویدیوهای ذخیره شده ({appData.savedVideos.length})
              </h2>
            ) : (
              <span className="gt">
                <button
                  type="button"
                  className="gt-dot"
                  style={{ background: activeCol }}
                  title="تغییر رنگ، ایموجی و نام"
                  onClick={() => openModal({ type: 'group-editor', kind: 'video', name: archiveCat })}
                >
                  {iconOf(archiveCat)}
                </button>
                <span className="gt-name">{archiveCat}</span>
                <span className="gt-n">{baseList.length}</span>
                <button
                  type="button"
                  className="gt-edit"
                  title="ویرایش گروه"
                  onClick={() => openModal({ type: 'group-editor', kind: 'video', name: archiveCat })}
                >
                  ✏️
                </button>
                <button
                  type="button"
                  className="gt-all"
                  title="نمایش همه‌ی پوشه‌ها"
                  onClick={() => setArchiveCat('all')}
                >
                  ✕
                </button>
              </span>
            )}
            <button
              type="button"
              className="btn-primary"
              style={{ padding: '6px 13px', fontSize: 13.5 }}
              onClick={() => openModal({ type: 'direct-archive' })}
            >
              ➕ اضافه کردن مستقیم لینک
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="outline"
              onClick={refreshArchiveMeta}
              title="دریافت نام کانال و تعداد بازدید برای ویدیوهای این بخش"
            >
              {hasScopeFilter ? '🔄 کانال و بازدید (بخش)' : '🔄 کانال و بازدید'}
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
            {hasScopeFilter && (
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

        <div className="compact-controls-row">
          <input
            id="archiveSearchInput"
            type="search"
            placeholder="🔍 جستجو در عنوان یا کانال..."
            aria-label="جستجو در عنوان یا کانال"
            style={{ flex: '1 1 160px', minWidth: 140 }}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <input
            id="priorityInput"
            type="text"
            placeholder="⭐ اهمیت (6 یا 6-8)"
            aria-label="فیلتر اهمیت"
            style={{ width: 125 }}
            value={pri}
            onChange={e => setPri(e.target.value)}
          />
          <select
            aria-label="فیلتر وضعیت تماشا"
            value={status}
            onChange={e => setStatus(e.target.value)}
          >
            <option value="all">وضعیت: همه</option>
            <option value="watched">دیده شده</option>
            <option value="unwatched">دیده نشده</option>
          </select>
          <select
            aria-label="مرتب‌سازی"
            value={sort}
            onChange={e => setSort(e.target.value)}
          >
            <option value="newest">جدیدترین</option>
            <option value="oldest">قدیمی‌ترین</option>
            <option value="priority_desc">اهمیت: زیاد به کم</option>
            <option value="priority_asc">اهمیت: کم به زیاد</option>
            <option value="views_desc">👁️ پربازدیدترین</option>
            <option value="views_asc">👁️ کم‌بازدیدترین</option>
          </select>
          <SearchableSelect
            value={archiveCat}
            onChange={setArchiveCat}
            options={catOptions}
            ariaLabel="فیلتر پوشه"
          />
          <SearchableSelect
            value={archiveChannelFilter}
            onChange={setArchiveChannelFilter}
            options={channelOptions}
            mode="channel"
            ariaLabel="فیلتر کانال"
          />
          <select
            aria-label="فیلتر نوع ویدیو"
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value)}
          >
            <option value="all">نوع: همه</option>
            <option value="short">🩳 فقط شورت</option>
            <option value="video">🎬 بدون شورت</option>
          </select>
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
        <IncrementalGrid
          items={filteredVideos}
          className={`grid view-${viewMode}`}
          keyExtractor={v => v.id}
          renderItem={v => (
            <VideoCard
              video={v}
              mode="saved"
              onFilterChannel={ch => setArchiveChannelFilter(ch)}
            />
          )}
        />
      )}
    </section>
  );
};
