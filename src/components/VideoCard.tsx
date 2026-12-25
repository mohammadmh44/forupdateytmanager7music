import React from 'react';
import type { VideoItem } from '../core/types';
import {
  decodeHtml,
  fmtDate,
  formatViews,
  getVideoThumbUrl,
  hexToRgba,
  previewCats,
  videoCats,
} from '../core/utils';
import { useLibrary } from '../state/useLibraryStore';

interface VideoCardProps {
  video: VideoItem;
  mode: 'saved' | 'preview';
  onFilterChannel?: (channelName: string) => void;
}

export const VideoCard: React.FC<VideoCardProps> = React.memo(({ video, mode, onFilterChannel }) => {
  const {
    appData,
    selectedIds,
    toggleSelection,
    toggleWatch,
    setWatchProgress,
    changePriority,
    savePreviewVideo,
    trashVideo,
    openModal,
    setArchiveCat,
    savedMap,
    queuedSet,
    colOf,
    iconOf,
  } = useLibrary();

  const id = video.id;
  const prog = appData.watchProgress[id] || 0;
  const pri = video.priority || 0;
  const cs =
    mode === 'saved'
      ? videoCats(video)
      : previewCats(video, appData.lastCategory);
  const col = colOf(cs[0]);
  const bt = prog === 100 ? '✅' : prog > 0 ? `⏳ ${prog}%` : '👀';
  const bc = prog === 100 ? 'watched' : prog > 0 ? 'watching' : 'unwatched';
  const isSelected = selectedIds.has(id);
  const isDup = mode === 'preview' && savedMap.has(id);
  const when = video.extractedAt || video.addedAt;
  const inQ = queuedSet.has(id);
  const vwTxt = formatViews(video.viewCount);
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  const thumbSrc = video.thumbnail
    ? video.thumbnail.replace('/hqdefault.jpg', '/mqdefault.jpg')
    : getVideoThumbUrl(id, 'mq');

  // Restored App 1 subtle group-colored card gradient tint
  const tint =
    cs.length > 1
      ? `linear-gradient(135deg,${cs.slice(0, 3).map(c => hexToRgba(colOf(c), 0.14)).join(',')}), var(--card)`
      : `linear-gradient(${hexToRgba(col, 0.1)},${hexToRgba(col, 0.1)}), var(--card)`;

  const handleCardClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (selectedIds.size === 0) return;
    const target = e.target as HTMLElement;
    if (
      target.closest('button:not(.card-channel), input, select, textarea, .progress-click-area, .cat-chip')
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    toggleSelection(id);
  };

  const handleProgressClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    let pct = ((e.clientX - r.left) / r.width) * 100;
    if (document.body.dir === 'rtl' || document.documentElement.dir === 'rtl') {
      pct = 100 - pct;
    }
    pct = Math.max(0, Math.min(100, Math.round(pct)));
    if (pct > 92) pct = 100;
    if (pct < 8) pct = 0;
    setWatchProgress(id, pct);
  };

  return (
    <div
      className={`card ${isSelected ? 'selected' : ''}`}
      data-vid={id}
      style={{ background: tint, borderColor: col }}
      onClickCapture={handleCardClickCapture}
    >
      <input
        type="checkbox"
        className="card-checkbox"
        checked={isSelected}
        onChange={() => toggleSelection(id)}
        aria-label={`انتخاب ویدیو ${decodeHtml(video.title)}`}
      />
      <div className="thumb-container">
        <a
          href={watchUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{ display: 'block', width: '100%', height: '100%' }}
        >
          <img loading="lazy" decoding="async" src={thumbSrc} alt={decodeHtml(video.title)} />
        </a>
        <button
          type="button"
          className="progress-click-area"
          onClick={handleProgressClick}
          title="تنظیم پیشرفت تماشا"
          aria-label="تنظیم درصد تماشای ویدیو"
        >
          <span className="yt-progress-bg">
            <span className="yt-progress-bar" style={{ width: `${prog}%` }} />
          </span>
        </button>
      </div>
      <div className="card-content">
        <div className="card-head">
          <span>
            <button
              type="button"
              onClick={() => toggleWatch(id)}
              className={`badge-btn ${bc}`}
              title="تغییر وضعیت تماشا"
            >
              {bt}
            </button>
            {video.short && <span className="tag">🩳 Shorts</span>}
            {isDup && <span className="tag warn">♻️ تکراری (در آرشیو)</span>}
          </span>
          <div className="hb">
            <button
              type="button"
              className="card-trash inline"
              title="دانلود ویدیو / صدا با کیفیت دلخواه"
              aria-label="دانلود ویدیو"
              onClick={() => openModal({ type: 'download', videoId: id })}
            >
              ⬇️
            </button>
            <button
              type="button"
              className={`card-trash inline ${inQ ? 'in-q' : ''}`}
              title="افزودن به صف"
              aria-label="افزودن به صف"
              onClick={() => openModal({ type: 'video-queues', id })}
            >
              📺
            </button>
            <button
              type="button"
              className="card-trash inline"
              title="حذف"
              aria-label="حذف ویدیو"
              onClick={() => trashVideo(id, mode)}
            >
              🗑️
            </button>
          </div>
        </div>

        <a
          href={watchUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="card-title"
        >
          {decodeHtml(video.title)}
        </a>

        {(video.channel || vwTxt) && (
          <div className="card-submeta">
            {video.channel && (
              <button
                type="button"
                className="card-channel"
                title="فیلتر ویدیوهای این کانال"
                onClick={() => onFilterChannel?.(video.channel!)}
              >
                📺 {decodeHtml(video.channel)}
              </button>
            )}
            {vwTxt && (
              <span
                className="card-views"
                title={`تعداد بازدید یوتیوب: ${Number(video.viewCount).toLocaleString('en-US')}`}
              >
                👁️ {vwTxt}
              </span>
            )}
          </div>
        )}

        <div className="priority-control">
          <button
            type="button"
            className="priority-btn"
            onClick={() => changePriority(id, -1)}
            aria-label="کاهش اهمیت"
          >
            −
          </button>
          <span className="pri-val">★ {pri}</span>
          <button
            type="button"
            className="priority-btn"
            onClick={() => changePriority(id, 1)}
            aria-label="افزایش اهمیت"
          >
            +
          </button>
        </div>

        <div className="card-date">🕒 {when ? fmtDate(when) : '—'}</div>

        {mode === 'preview' ? (
          <div className="pv-act" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="cat-chips">
              {cs.map(c => (
                <button
                  key={c}
                  type="button"
                  className="cat-chip"
                  style={{ background: colOf(c) }}
                  title="تغییر گروه"
                  onClick={() => openModal({ type: 'video-cats', id, mode: 'preview' })}
                >
                  {iconOf(c)} {c}
                </button>
              ))}
            </div>
            <div className="cat-row">
              <button
                type="button"
                className="plus-btn"
                title="انتخاب / جستجو / ساخت گروه"
                aria-label="افزودن یا ساخت گروه"
                onClick={() => openModal({ type: 'video-cats', id, mode: 'preview' })}
              >
                +
              </button>
              <button
                type="button"
                className="outline grp-btn"
                onClick={() => openModal({ type: 'video-cats', id, mode: 'preview' })}
              >
                انتخاب گروه{cs.length > 1 ? ` (${cs.length})` : ''}
              </button>
            </div>
            <button
              type="button"
              className="success"
              onClick={() => savePreviewVideo(id)}
            >
              ✅ ذخیره
            </button>
          </div>
        ) : (
          <div className="card-actions-archive">
            <div className="cat-chips">
              {cs.map(c => (
                <button
                  key={c}
                  type="button"
                  className="cat-chip"
                  style={{ background: colOf(c) }}
                  title="فیلتر روی این گروه"
                  onClick={() => setArchiveCat(c)}
                >
                  {iconOf(c)} {c}
                </button>
              ))}
            </div>
            <div className="cat-row">
              <button
                type="button"
                className="plus-btn"
                title="افزودن به گروه دیگر / حذف از گروه"
                aria-label="مدیریت گروه‌های ویدیو"
                onClick={() => openModal({ type: 'video-cats', id, mode: 'saved' })}
              >
                +
              </button>
              <button
                type="button"
                className="outline grp-btn"
                onClick={() => openModal({ type: 'video-cats', id, mode: 'saved' })}
              >
                مدیریت گروه‌ها{cs.length > 1 ? ` (${cs.length})` : ''}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
