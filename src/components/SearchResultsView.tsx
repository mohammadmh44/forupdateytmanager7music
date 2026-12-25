import React, { useMemo, useState } from 'react';
import { searchLibraryAll } from '../core/filters';
import type { SearchHit } from '../core/types';
import { decodeHtml, fmtDate, formatViews, getVideoThumbUrl } from '../core/utils';
import { copyTextWithFallback } from '../lib/fileSync';
import { useLibrary } from '../state/useLibraryStore';

type HitScope = 'all' | SearchHit['kind'];

function hitTargetUrl(h: SearchHit): string {
  const it = h.item;
  if (h.kind === 'channel') {
    return (
      it.url ||
      `https://www.youtube.com/results?search_query=${encodeURIComponent(it.name || '')}`
    );
  }
  if (h.kind === 'playlist') {
    return `https://www.youtube.com/playlist?list=${encodeURIComponent(it.id)}`;
  }
  if (it.short) {
    return `https://www.youtube.com/shorts/${encodeURIComponent(it.id)}`;
  }
  return `https://www.youtube.com/watch?v=${encodeURIComponent(it.id)}`;
}

export const SearchResultsView: React.FC = () => {
  const {
    appData,
    globalSearchViewQuery,
    setGlobalSearchViewQuery,
    setActiveTab,
    setArchiveCat,
    setArchiveChannelFilter,
    setActiveChannelCat,
    setActiveQueueId,
    openModal,
    toast,
  } = useLibrary();

  const [scope, setScope] = useState<HitScope>('all');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());

  const query = globalSearchViewQuery || '';

  const allHits = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    return searchLibraryAll(appData, q);
  }, [appData, query]);

  const counts = useMemo(() => {
    const c = { saved: 0, preview: 0, queue: 0, playlist: 0, channel: 0 };
    for (const h of allHits) c[h.kind]++;
    return c;
  }, [allHits]);

  const filteredHits = useMemo(() => {
    if (scope === 'all') return allHits;
    return allHits.filter(h => h.kind === scope);
  }, [allHits, scope]);

  const hitKeys = useMemo(
    () => filteredHits.map((h, i) => `${h.kind}:${h.item.id}:${i}`),
    [filteredHits]
  );

  const selectedList = useMemo(() => {
    const out: SearchHit[] = [];
    filteredHits.forEach((h, i) => {
      if (selectedKeys.has(`${h.kind}:${h.item.id}:${i}`)) out.push(h);
    });
    return out;
  }, [filteredHits, selectedKeys]);

  const allSelected = hitKeys.length > 0 && hitKeys.every(k => selectedKeys.has(k));

  const toggleKey = (key: string) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(hitKeys));
    }
  };

  const copyLinks = async (urls: string[]) => {
    if (!urls.length) return;
    const unique = [...new Set(urls)];
    const text = unique.join('\n');
    const ok = await copyTextWithFallback(text);
    if (ok) toast(`📋 ${unique.length} لینک در کلیپ‌بورد کپی شد`);
    else openModal({ type: 'copy-fallback', text });
  };

  const openUrls = (urls: string[]) => {
    const unique = [...new Set(urls)];
    if (!unique.length) return;
    for (const href of unique) {
      const a = document.createElement('a');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    if (unique.length > 1) {
      toast(
        `🚀 درخواست باز شدن ${unique.length} تب ارسال شد (در صورت نیاز مجوز Pop-up مرورگر را فعال کنید)`
      );
    }
  };

  const jumpTo = (kind: SearchHit['kind'], id: string) => {
    setGlobalSearchViewQuery(null);
    if (kind === 'saved') {
      setArchiveCat('all');
      setArchiveChannelFilter('all');
      setActiveTab('archive');
    } else if (kind === 'preview') {
      setActiveTab('preview');
    } else if (kind === 'queue') {
      const targetQ = appData.queues.find(q => q.items.some(x => x.id === id));
      if (targetQ) setActiveQueueId(targetQ.id);
      setActiveTab('queue');
    } else if (kind === 'playlist') {
      setActiveTab('playlists');
    } else if (kind === 'channel') {
      setActiveChannelCat('all');
      setActiveTab('channels');
    }
    setTimeout(() => {
      const sel =
        kind === 'playlist'
          ? `.card[data-pid="${CSS.escape(id)}"]`
          : kind === 'channel'
            ? `.card[data-chid="${CSS.escape(id)}"]`
            : `[data-vid="${CSS.escape(id)}"]`;
      const el = document.querySelector<HTMLElement>(sel);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.style.outline = '3px solid #2563eb';
        setTimeout(() => {
          el.style.outline = '';
        }, 2000);
      }
    }, 100);
  };

  return (
    <section className="tab-panel search-results-page" aria-label="نتایج یکجای جستجو">
      <div className="archive-header-card compact-filter-card">
        <div className="compact-head-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: 14.5 }}>
              🔍 نتایج جستجو ({filteredHits.length})
            </h2>
            <input
              type="search"
              value={query}
              onChange={e => {
                setGlobalSearchViewQuery(e.target.value);
                setSelectedKeys(new Set());
              }}
              placeholder="عبارت جستجو..."
              aria-label="جستجو در کل کتابخانه"
              style={{ width: 240, maxWidth: '100%' }}
            />
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {filteredHits.length > 0 && (
              <button type="button" className="outline" onClick={toggleSelectAll}>
                {allSelected ? '✖️ لغو انتخاب همه' : '☑️ انتخاب همه'}
              </button>
            )}
            {selectedList.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => openUrls(selectedList.map(hitTargetUrl))}
                >
                  🔗 باز کردن انتخاب‌شده‌ها ({selectedList.length})
                </button>
                <button
                  type="button"
                  className="outline"
                  onClick={() => copyLinks(selectedList.map(hitTargetUrl))}
                >
                  📋 کپی لینک‌ها ({selectedList.length})
                </button>
              </>
            )}
            {filteredHits.length > 0 && selectedList.length === 0 && (
              <button
                type="button"
                className="outline"
                onClick={() => copyLinks(filteredHits.map(hitTargetUrl))}
              >
                📋 کپی همه لینک‌ها ({filteredHits.length})
              </button>
            )}
            <button
              type="button"
              className="danger"
              onClick={() => setGlobalSearchViewQuery(null)}
            >
              ✕ بستن نتایج
            </button>
          </div>
        </div>

        <div className="ch-cats-bar" style={{ marginBottom: 0 }}>
          <button
            type="button"
            className={`chip ${scope === 'all' ? 'active' : ''}`}
            onClick={() => setScope('all')}
          >
            🌐 همه ({allHits.length})
          </button>
          {counts.saved > 0 && (
            <button
              type="button"
              className={`chip ${scope === 'saved' ? 'active' : ''}`}
              onClick={() => setScope('saved')}
            >
              ✅ آرشیو ({counts.saved})
            </button>
          )}
          {counts.preview > 0 && (
            <button
              type="button"
              className={`chip ${scope === 'preview' ? 'active' : ''}`}
              onClick={() => setScope('preview')}
            >
              📝 پیش‌نمایش ({counts.preview})
            </button>
          )}
          {counts.queue > 0 && (
            <button
              type="button"
              className={`chip ${scope === 'queue' ? 'active' : ''}`}
              onClick={() => setScope('queue')}
            >
              📺 صف‌ها ({counts.queue})
            </button>
          )}
          {counts.playlist > 0 && (
            <button
              type="button"
              className={`chip ${scope === 'playlist' ? 'active' : ''}`}
              onClick={() => setScope('playlist')}
            >
              📃 پلی‌لیست‌ها ({counts.playlist})
            </button>
          )}
          {counts.channel > 0 && (
            <button
              type="button"
              className={`chip ${scope === 'channel' ? 'active' : ''}`}
              onClick={() => setScope('channel')}
            >
              📡 کانال‌ها ({counts.channel})
            </button>
          )}
        </div>
      </div>

      {!query.trim() ? (
        <p style={{ color: '#888' }}>عبارت جستجو را وارد کنید.</p>
      ) : filteredHits.length === 0 ? (
        <p style={{ color: '#888' }}>نتیجه‌ای پیدا نشد.</p>
      ) : (
        <div className="search-unified-list">
          {filteredHits.map((h, idx) => {
            const it = h.item;
            const key = `${h.kind}:${it.id}:${idx}`;
            const url = hitTargetUrl(h);
            const checked = selectedKeys.has(key);
            const isCh = h.kind === 'channel';
            const isPl = h.kind === 'playlist';
            const titleText = decodeHtml(isCh ? it.name : it.title || it.id);
            const thumbUrl = isCh
              ? it.thumb
              : isPl
                ? it.thumb || (it.vid ? getVideoThumbUrl(it.vid, 'mq') : '')
                : getVideoThumbUrl(it.id, 'mq');
            const vw = !isCh && !isPl ? formatViews(it.viewCount) : '';
            const dateStr = it.extractedAt || it.addedAt;

            return (
              <div
                key={key}
                className={`ym-search-hit search-unified-row ${checked ? 'selected' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleKey(key)}
                  aria-label={`انتخاب ${titleText}`}
                  style={{ width: 18, height: 18, accentColor: '#2563eb', flex: 'none', cursor: 'pointer' }}
                />

                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="search-unified-thumb"
                  title="باز کردن لینک در تب جدید"
                >
                  {isCh && !thumbUrl ? (
                    <div className="search-unified-ch-ph">📡</div>
                  ) : isPl && !thumbUrl ? (
                    <div className="search-unified-pl-ph">📃</div>
                  ) : (
                    <img
                      loading="lazy"
                      src={thumbUrl}
                      alt={titleText}
                      style={isCh ? { width: 52, height: 52, borderRadius: 5 } : undefined}
                    />
                  )}
                </a>

                <div className="ym-search-hit-body">
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ym-search-hit-title search-unified-link"
                  >
                    {titleText}
                  </a>
                  <div className="ym-search-hit-meta">
                    <span className="tag">{h.whereLabel}</span>
                    {!isCh && it.channel && <span>📺 {decodeHtml(it.channel)}</span>}
                    {isCh && it.handle && <span>{it.handle}</span>}
                    {vw && <span>👁️ {vw}</span>}
                    {h.extra && <span>{h.extra}</span>}
                    {dateStr && <span>🕒 {fmtDate(dateStr)}</span>}
                  </div>
                </div>

                <div
                  className="search-unified-actions"
                  style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', flex: 'none' }}
                >
                  {!isCh && !isPl && (
                    <button
                      type="button"
                      className="outline"
                      style={{ fontSize: 12.5, padding: '5px 9px' }}
                      title="دانلود"
                      onClick={() => openModal({ type: 'download', videoId: it.id })}
                    >
                      ⬇️
                    </button>
                  )}
                  <button
                    type="button"
                    className="outline"
                    style={{ fontSize: 12.5, padding: '5px 9px' }}
                    title="کپی لینک"
                    onClick={() => copyLinks([url])}
                  >
                    📋
                  </button>
                  <button
                    type="button"
                    className="outline"
                    style={{ fontSize: 12.5, padding: '5px 9px' }}
                    onClick={() => jumpTo(h.kind, it.id)}
                  >
                    نمایش در بخش
                  </button>
                  <a
                    className="btn-primary"
                    style={{ fontSize: 12.5, padding: '5px 10px', borderRadius: 6, textDecoration: 'none' }}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    ↗️ تب جدید
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
