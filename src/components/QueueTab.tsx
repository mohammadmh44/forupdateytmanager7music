import React, { useState } from 'react';
import type { VideoItem } from '../core/types';
import { decodeHtml, formatViews, getVideoThumbUrl } from '../core/utils';
import { fetchVideosMetaSmart } from '../lib/youtubeApi';
import { useLibrary } from '../state/useLibraryStore';

export const QueueTab: React.FC = () => {
  const {
    appData,
    activeQueueObj,
    setActiveQueueId,
    createQueue,
    renameActiveQueue,
    deleteActiveQueue,
    removeFromActiveQueue,
    reorderActiveQueue,
    selectedIds,
    toggleSelection,
    selectIds,
    deselectIds,
    mutate,
    openModal,
    toast,
  } = useLibrary();

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [metaProg, setMetaProg] = useState<{ done: number; total: number } | null>(null);

  const allQueueSelected =
    activeQueueObj.items.length > 0 && activeQueueObj.items.every(v => selectedIds.has(v.id));

  const toggleSelectAllQueue = () => {
    const ids = activeQueueObj.items.map(v => v.id);
    if (!ids.length) return;
    if (allQueueSelected) deselectIds(ids);
    else selectIds(ids);
  };

  const refreshQueueMeta = async () => {
    if (metaProg) return;
    const missing = activeQueueObj.items.filter(
      v => !v.channel || typeof v.viewCount !== 'number'
    );
    if (!missing.length) {
      toast('همه ویدیوهای این صف نام کانال و تعداد بازدید دارند ✅');
      return;
    }
    setMetaProg({ done: 0, total: missing.length });
    try {
      const fetched = await fetchVideosMetaSmart(
        missing.map(m => m.id),
        (done, total) => setMetaProg({ done, total })
      );
      let updated = 0;
      mutate(
        d => {
          const touch = (v: VideoItem) => {
            const info = fetched.get(v.id);
            if (!info) return;
            if (info.channel && !v.channel) {
              v.channel = decodeHtml(info.channel);
              updated++;
            }
            if (info.channelUrl && !v.channelUrl) {
              v.channelUrl = info.channelUrl;
              updated++;
            }
            if (typeof info.viewCount === 'number' && v.viewCount !== info.viewCount) {
              v.viewCount = info.viewCount;
              updated++;
            }
          };
          for (const q of d.queues) q.items.forEach(touch);
          d.savedVideos.forEach(touch);
          d.previewQueue.forEach(touch);
        },
        { pushHistory: false }
      );
      toast(updated ? `✅ اطلاعات ${updated} مورد به‌روزرسانی شد` : 'اطلاعات جدیدی دریافت نشد');
    } finally {
      setTimeout(() => setMetaProg(null), 400);
    }
  };

  return (
    <section className="tab-panel" aria-label="صف‌های تماشا">
      <div className="qbar">
        {appData.queues.map(q => (
          <button
            key={q.id}
            type="button"
            className={`chip ${q.id === activeQueueObj.id ? 'active' : ''}`}
            onClick={() => setActiveQueueId(q.id)}
          >
            📺 {q.name} <small>({q.items.length})</small>
          </button>
        ))}
        <button
          type="button"
          className="chip"
          onClick={() =>
            openModal({
              type: 'prompt',
              title: 'صف جدید',
              onConfirm: val => createQueue(val),
            })
          }
        >
          ➕ صف جدید
        </button>
        <button
          type="button"
          className="chip"
          title="تغییر نام"
          onClick={() =>
            openModal({
              type: 'prompt',
              title: 'تغییر نام صف',
              defaultValue: activeQueueObj.name,
              onConfirm: val => renameActiveQueue(val),
            })
          }
        >
          ✏️
        </button>
        {appData.queues.length > 1 && (
          <button
            type="button"
            className="chip"
            title="حذف صف"
            onClick={deleteActiveQueue}
          >
            🗑️
          </button>
        )}

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginInlineStart: 'auto' }}>
          {activeQueueObj.items.length > 0 && (
            <button
              type="button"
              className="outline"
              style={{ fontSize: 12.5, padding: '5px 11px' }}
              onClick={toggleSelectAllQueue}
            >
              {allQueueSelected ? '✖️ لغو تیک همه' : '☑️ انتخاب همه'}
            </button>
          )}
          <button
            type="button"
            className="outline"
            style={{ fontSize: 12.5, padding: '5px 11px' }}
            onClick={refreshQueueMeta}
            title="دریافت نام کانال و بازدید فقط برای ویدیوهای این صف"
          >
            🔄 کانال و بازدید
          </button>
        </div>
      </div>

      {metaProg && (
        <div className="meta-progress" style={{ margin: '0 0 12px' }}>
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

      {activeQueueObj.items.length === 0 ? (
        <p style={{ color: '#777' }}>خالی</p>
      ) : (
        <div className="queue-list">
          {activeQueueObj.items.map((v, idx) => {
            const sel = selectedIds.has(v.id);
            const vwTxt = formatViews(v.viewCount);
            const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`;
            const thumbSrc = v.thumbnail
              ? v.thumbnail.replace('/hqdefault.jpg', '/mqdefault.jpg')
              : getVideoThumbUrl(v.id, 'mq');
            return (
              <div
                key={v.id}
                className={`queue-item ${sel ? 'selected' : ''} ${dragOverIdx === idx ? 'drag-over' : ''}`}
                data-vid={v.id}
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={e => {
                  e.preventDefault();
                  if (dragOverIdx !== idx) setDragOverIdx(idx);
                }}
                onDragLeave={() => {
                  if (dragOverIdx === idx) setDragOverIdx(null);
                }}
                onDrop={e => {
                  e.preventDefault();
                  if (dragIndex !== null) reorderActiveQueue(dragIndex, idx);
                  setDragIndex(null);
                  setDragOverIdx(null);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setDragOverIdx(null);
                }}
              >
                <input
                  type="checkbox"
                  className="card-checkbox"
                  checked={sel}
                  onChange={() => toggleSelection(v.id)}
                  style={{ position: 'relative', top: 0, insetInlineStart: 0 }}
                  aria-label={`انتخاب ${decodeHtml(v.title)}`}
                />
                <a href={watchUrl} target="_blank" rel="noopener noreferrer">
                  <img
                    loading="lazy"
                    decoding="async"
                    src={thumbSrc}
                    className="queue-thumb"
                    alt=""
                  />
                </a>
                <div style={{ flexGrow: 1 }}>
                  <a
                    href={watchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontWeight: 700, fontSize: 14 }}
                  >
                    {decodeHtml(v.title)}
                  </a>
                  <div
                    style={{
                      marginTop: 5,
                      display: 'flex',
                      gap: 10,
                      alignItems: 'center',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span className="pri-val">★ {v.priority || 0}</span>
                    {v.channel && (
                      <span style={{ fontSize: 12.5, opacity: 0.8 }}>
                        📺 {decodeHtml(v.channel)}
                      </span>
                    )}
                    {vwTxt && (
                      <span style={{ fontSize: 12.5, opacity: 0.8 }}>👁️ {vwTxt}</span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="card-trash inline"
                  title="دانلود ویدیو / صدا"
                  onClick={() => openModal({ type: 'download', videoId: v.id })}
                >
                  ⬇️
                </button>
                <button
                  type="button"
                  className="card-trash inline"
                  title="حذف از این صف"
                  onClick={() => removeFromActiveQueue(idx)}
                >
                  🗑️
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
