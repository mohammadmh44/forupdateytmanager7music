import React, { useMemo, useState } from 'react';
import { normSearchText } from '../core/utils';
import { useLibrary } from '../state/useLibraryStore';

export const Sidebar: React.FC = () => {
  const {
    appData,
    sidebarOpen,
    setSidebarOpen,
    archiveCat,
    setArchiveCat,
    setActiveTab,
    openCategoryManagerInSettings,
    categoryCounts,
    colOf,
    iconOf,
    changeVideoPrimaryCategory,
    reorderCategories,
    openModal,
  } = useLibrary();

  const [query, setQuery] = useState('');
  const [dragCat, setDragCat] = useState<string | null>(null);

  const visibleCats = useMemo(() => {
    const q = normSearchText(query);
    if (!q) return appData.categories;
    return appData.categories.filter(c => normSearchText(c).includes(q));
  }, [appData.categories, query]);

  const handleSelectCat = (cat: string) => {
    setArchiveCat(cat);
    setActiveTab('archive');
    setSidebarOpen(false);
  };

  return (
    <>
      {sidebarOpen && (
        <div
          className="sidebar-overlay"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="سایدبار دسته‌بندی‌ها">
        <div className="sidebar-header">
          <span>📁 دسته‌بندی‌ها</span>
          <button
            type="button"
            className="outline"
            onClick={() => setSidebarOpen(false)}
            aria-label="بستن سایدبار"
            style={{ padding: '4px 10px' }}
          >
            ✕
          </button>
        </div>
        <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
          <input
            type="search"
            placeholder="جستجوی گروه..."
            aria-label="جستجوی گروه در سایدبار"
            style={{ width: '100%' }}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>
        <div className="sidebar-list">
          {!normSearchText(query) && (
            <button
              type="button"
              className={`sidebar-cat ${archiveCat === 'all' ? 'active' : ''}`}
              onClick={() => handleSelectCat('all')}
            >
              <span>📁 همه پوشه‌ها</span>
              <small>({appData.savedVideos.length})</small>
            </button>
          )}
          {visibleCats.map(cat => {
            const count = categoryCounts.get(cat) || 0;
            const col = colOf(cat);
            const realIdx = appData.categories.indexOf(cat);
            const totalCats = appData.categories.length;
            return (
              <div
                key={cat}
                className={`sidebar-cat-row ${archiveCat === cat ? 'active' : ''} ${dragCat === cat ? 'drag-over' : ''}`}
                style={{ borderInlineStart: `4px solid ${col}` }}
                draggable={!normSearchText(query)}
                onDragStart={e => {
                  if (normSearchText(query)) return;
                  e.dataTransfer.setData('catIndex', String(realIdx));
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={e => {
                  e.preventDefault();
                  setDragCat(cat);
                }}
                onDragLeave={() => setDragCat(prev => (prev === cat ? null : prev))}
                onDrop={e => {
                  e.preventDefault();
                  setDragCat(null);
                  const vid = e.dataTransfer.getData('vId');
                  if (vid) {
                    changeVideoPrimaryCategory(vid, cat);
                    setSidebarOpen(false);
                    return;
                  }
                  const rawFrom = e.dataTransfer.getData('catIndex');
                  if (rawFrom !== '') {
                    const fromIdx = Number(rawFrom);
                    if (Number.isInteger(fromIdx) && realIdx >= 0 && fromIdx !== realIdx) {
                      reorderCategories('video', fromIdx, realIdx);
                    }
                  }
                }}
              >
                <button
                  type="button"
                  className="sidebar-cat-btn"
                  onClick={() => handleSelectCat(cat)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 22,
                        height: 22,
                        borderRadius: 4,
                        background: col,
                        fontSize: 12.5,
                        flex: 'none',
                      }}
                    >
                      {iconOf(cat)}
                    </span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {cat}
                    </span>
                  </span>
                  <small>({count})</small>
                </button>
                <div className="cat-order-btns">
                  <button
                    type="button"
                    className="cat-ord-btn"
                    title="انتقال به بالا"
                    aria-label={`انتقال ${cat} به بالا`}
                    disabled={realIdx <= 0}
                    onClick={e => {
                      e.stopPropagation();
                      reorderCategories('video', realIdx, realIdx - 1);
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="cat-ord-btn"
                    title="انتقال به پایین"
                    aria-label={`انتقال ${cat} به پایین`}
                    disabled={realIdx < 0 || realIdx >= totalCats - 1}
                    onClick={e => {
                      e.stopPropagation();
                      reorderCategories('video', realIdx, realIdx + 1);
                    }}
                  >
                    ↓
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 12, borderTop: '1px solid var(--border)' }}>
          <button
            type="button"
            className="success"
            onClick={() => openModal({ type: 'new-group', kind: 'video' })}
          >
            ➕ ساخت گروه جدید
          </button>
          <button
            type="button"
            className="outline"
            style={{ justifyContent: 'center' }}
            onClick={openCategoryManagerInSettings}
          >
            🗂️ مدیریت کامل دسته‌بندی‌ها
          </button>
        </div>
      </aside>
    </>
  );
};
