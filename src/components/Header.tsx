import React from 'react';
import type { TabId } from '../core/types';
import { t } from '../lib/i18n';
import { useLibrary } from '../state/useLibraryStore';

export const Header: React.FC = () => {
  const {
    appData,
    activeTab,
    setActiveTab,
    setGlobalSearchViewQuery,
    activeQueueObj,
    darkMode,
    toggleDarkMode,
    lang,
    toggleLang,
    cardSize,
    setCardSize,
    stepCardSize,
    viewMode,
    setViewMode,
    setSidebarOpen,
    openModal,
    canUndo,
    canRedo,
    undo,
    redo,
    syncStates,
    quickSyncAll,
    syncingQuick,
  } = useLibrary();

  const headerSyncState =
    syncStates.firebase.state === 'syncing' ||
    syncStates.gist.state === 'syncing' ||
    syncStates.oneDrive.state === 'syncing'
      ? 'syncing'
      : syncStates.firebase.state === 'connected' ||
          syncStates.gist.state === 'connected' ||
          syncStates.oneDrive.state === 'connected'
        ? 'connected'
        : 'offline';

  const headerSyncTitle =
    headerSyncState === 'connected'
      ? [
          syncStates.firebase.state === 'connected' ? `گوگل: ${syncStates.firebase.label}` : '',
          syncStates.gist.state === 'connected' ? syncStates.gist.label : '',
          syncStates.oneDrive.state === 'connected' ? syncStates.oneDrive.label : '',
        ]
          .filter(Boolean)
          .join(' | ')
      : headerSyncState === 'syncing'
        ? 'در حال همگام‌سازی...'
        : 'وضعیت همگام‌سازی: آفلاین (کلیک برای تنظیمات)';

  const tabs: Array<{ id: TabId; label: string; badge?: number }> = [
    { id: 'import', label: t(lang, 'import') },
    {
      id: 'preview',
      label: t(lang, 'preview'),
      badge: appData.previewQueue.length > 0 ? appData.previewQueue.length : undefined,
    },
    { id: 'archive', label: t(lang, 'archive') },
    { id: 'playlists', label: t(lang, 'playlists') },
    { id: 'channels', label: t(lang, 'channels') },
    { id: 'categories', label: t(lang, 'categoriesTab') },
    {
      id: 'queue',
      label: t(lang, 'queue'),
      badge: activeQueueObj.items.length > 0 ? activeQueueObj.items.length : undefined,
    },
    { id: 'settings', label: t(lang, 'settings') },
  ];

  return (
    <header>
      <div className="header-content">
        <div className="header-left">
          <button
            type="button"
            className="btn-icon"
            onClick={() => setSidebarOpen(true)}
            aria-label="باز کردن منوی دسته‌بندی‌ها"
            title="دسته‌بندی‌ها"
          >
            ☰
          </button>
          <h1 className="app-brand">{t(lang, 'title')}</h1>
          <div className="header-tools">
            <button
              type="button"
              className="header-search-btn"
              title={t(lang, 'searchAllTip')}
              aria-label="جستجوی سراسری"
              onClick={() => openModal({ type: 'global-search' })}
            >
              <span>🔍 {t(lang, 'searchBtn')}</span>
              <span className="header-search-kbd">Ctrl+K</span>
            </button>
            <button
              type="button"
              className="btn-icon"
              onClick={toggleLang}
              aria-label="تغییر زبان"
              title="FA / EN"
            >
              {lang === 'fa' ? '🌐 EN' : '🌐 FA'}
            </button>
            <button
              type="button"
              className="btn-icon"
              onClick={toggleDarkMode}
              aria-label="تغییر تم روشن و تاریک"
              title="تغییر تم"
            >
              {darkMode ? '☀️' : '🌙'}
            </button>
            <div className="sync-cluster">
              <button
                type="button"
                id="headerSyncBtn"
                className="sync-cloud-btn"
                data-sync-state={headerSyncState}
                onClick={() => {
                  setGlobalSearchViewQuery(null);
                  setActiveTab('settings');
                }}
                title={headerSyncTitle}
                aria-label="وضعیت همگام‌سازی"
              >
                <svg className="sync-cloud-svg" viewBox="0 0 36 24" width="34" height="24" aria-hidden="true">
                  <path
                    className="cloud-back"
                    d="M22.8 8.2a6.2 6.2 0 0 0-11.6 1.5A4.6 4.6 0 0 0 7 14.3a4.7 4.7 0 0 0 4.7 4.7h15.1a4.2 4.2 0 0 0 1.4-8.16 5.6 5.6 0 0 0-5.4-2.64z"
                  />
                  <path
                    className="cloud-front"
                    d="M16.2 19h10.6a4.2 4.2 0 0 0 1.3-8.2 5.4 5.4 0 0 0-8.6-1.5 6.4 6.4 0 0 1 1.7 4.3c0 2.1-1.9 5.4-5 5.4z"
                  />
                  <g className="cloud-slash">
                    <line x1="6" y1="21" x2="30" y2="3" className="slash-casing" />
                    <line x1="6" y1="21" x2="30" y2="3" className="slash-stroke" />
                  </g>
                  <g className="cloud-check">
                    <rect x="23.5" y="13.2" width="10" height="10" rx="2" className="check-bg" />
                    <path className="check-mark" d="M25.9 18.2l1.8 1.9 3.6-3.7" />
                  </g>
                  <g className="cloud-reload">
                    <rect x="23.5" y="13.2" width="10" height="10" rx="2" className="reload-bg" />
                    <path
                      className="reload-arrows"
                      d="M31.3 17.5a3 3 0 0 0-5.3-1.1l-.9-.9v2.7h2.7l-1-1a1.9 1.9 0 0 1 3.3.7l1.2-.4zm-5.6 1.4a3 3 0 0 0 5.3 1.1l.9.9v-2.7h-2.7l1 1a1.9 1.9 0 0 1-3.3-.7l-1.2.4z"
                    />
                  </g>
                </svg>
              </button>
              <button
                type="button"
                id="headerQuickSyncBtn"
                className="sync-quick-btn"
                data-syncing={syncingQuick ? '1' : '0'}
                disabled={syncingQuick}
                onClick={quickSyncAll}
                title="همگام‌سازی فوری (بدون ورود به تنظیمات)"
                aria-label="همگام‌سازی فوری"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 12a9 9 0 0 0-15.5-6.3L3 8" />
                  <path d="M3 3v5h5" />
                  <path d="M3 12a9 9 0 0 0 15.5 6.3L21 16" />
                  <path d="M16 16h5v5" />
                </svg>
              </button>
            </div>
            <div className="size-slider-container" title="تغییر اندازه کارت‌ها">
              <button
                type="button"
                className="btn-icon"
                onClick={() => stepCardSize(-20)}
                style={{ padding: '2px 9px' }}
                aria-label="کوچک کردن کارت‌ها"
              >
                −
              </button>
              <input
                type="range"
                min={160}
                max={400}
                value={cardSize}
                aria-label="اندازه کارت‌ها"
                onChange={e => setCardSize(Number(e.target.value))}
              />
              <button
                type="button"
                className="btn-icon"
                onClick={() => stepCardSize(20)}
                style={{ padding: '2px 9px' }}
                aria-label="بزرگ کردن کارت‌ها"
              >
                +
              </button>
            </div>
            <div className="view-switch" role="group" aria-label="حالت نمایش">
              <button
                type="button"
                className={`vs-btn ${viewMode === 'large' ? 'active' : ''}`}
                onClick={() => setViewMode('large')}
                title="آیکون بزرگ"
                aria-label="نمایش آیکون بزرگ"
              >
                ▣
              </button>
              <button
                type="button"
                className={`vs-btn ${viewMode === 'small' ? 'active' : ''}`}
                onClick={() => setViewMode('small')}
                title="آیکون کوچک"
                aria-label="نمایش آیکون کوچک"
              >
                ▦
              </button>
              <button
                type="button"
                className={`vs-btn ${viewMode === 'list' ? 'active' : ''}`}
                onClick={() => setViewMode('list')}
                title="لیست"
                aria-label="نمایش لیست"
              >
                ☰
              </button>
            </div>
          </div>
        </div>

        <nav className="tabs" aria-label="بخش‌ها">
          {tabs.map(tb => (
            <button
              key={tb.id}
              type="button"
              className={`tab-btn ${activeTab === tb.id ? 'active' : ''}`}
              onClick={() => {
                setGlobalSearchViewQuery(null);
                setActiveTab(tb.id);
              }}
            >
              <span>{tb.label}</span>
              {tb.badge !== undefined && <span className="tab-badge">{tb.badge}</span>}
            </button>
          ))}
        </nav>

        <div className="undo-bar">
          <button
            type="button"
            disabled={!canUndo}
            onClick={undo}
            title="برگرداندن آخرین تغییر (Ctrl+Z)"
            aria-label="برگرداندن"
          >
            ↶
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={redo}
            title="جلو بردن (Ctrl+Y)"
            aria-label="جلو بردن"
          >
            ↷
          </button>
        </div>
      </div>
    </header>
  );
};
