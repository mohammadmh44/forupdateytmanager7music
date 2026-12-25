import React, { useMemo, useState } from 'react';
import { t } from '../lib/i18n';
import { useLibrary } from '../state/useLibraryStore';
import { SearchableSelect, type SelectOptionItem } from './SearchableSelect';

export const MultiSelectBar: React.FC = () => {
  const {
    appData,
    activeTab,
    activeQueueObj,
    selectedIds,
    selectIds,
    deselectIds,
    deselectAll,
    bulkMoveCategory,
    bulkAddCategory,
    bulkSavePreviewToArchive,
    bulkDeleteVideos,
    bulkAddToQueue,
    bulkRemoveFromActiveQueue,
    bulkCopyLinks,
    openSelectedTabs,
    openModal,
    colOf,
    iconOf,
    lang,
  } = useLibrary();

  const [bulkCatVal, setBulkCatVal] = useState(
    appData.lastCategory || appData.categories[0] || 'عمومی'
  );
  const [bulkQueueId, setBulkQueueId] = useState(activeQueueObj?.id || '');

  const catOptions = useMemo<SelectOptionItem[]>(
    () =>
      appData.categories.map(c => ({
        value: c,
        label: c,
        color: colOf(c),
        icon: iconOf(c),
      })),
    [appData.categories, colOf, iconOf]
  );

  const effectiveCat = appData.categories.includes(bulkCatVal)
    ? bulkCatVal
    : appData.categories[0] || 'عمومی';

  const effectiveQueueId = appData.queues.some(q => q.id === bulkQueueId)
    ? bulkQueueId
    : activeQueueObj?.id || appData.queues[0]?.id || '';

  const getVisibleIds = (): string[] => {
    const ids: string[] = [];
    document
      .querySelectorAll<HTMLInputElement>('.container .card-checkbox, .container .queue-item .card-checkbox')
      .forEach(cb => {
        const card = cb.closest<HTMLElement>('[data-vid]');
        if (card?.dataset.vid) ids.push(card.dataset.vid);
      });
    if (ids.length) return ids;
    if (activeTab === 'queue') return (activeQueueObj?.items || []).map(v => v.id);
    return [];
  };

  const handleSelectVisible = () => {
    const ids = getVisibleIds();
    if (!ids.length) return;
    const allSelected = ids.every(id => selectedIds.has(id));
    if (allSelected) deselectIds(ids);
    else selectIds(ids);
  };

  if (selectedIds.size === 0) return null;

  const visibleIds = getVisibleIds();
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));

  return (
    <div id="multiSelectBar" className="multi-select-bar" role="region" aria-label="عملیات انتخاب چندگانه">
      <span style={{ fontWeight: 'bold', color: 'var(--text)' }}>
        <span style={{ color: 'var(--primary)', fontSize: 18 }}>{selectedIds.size}</span>
      </span>

      <button type="button" className="btn-select" onClick={handleSelectVisible}>
        {allVisibleSelected ? t(lang, 'selAllDone') : t(lang, 'selAll')}
      </button>

      <button type="button" className="btn-select" onClick={deselectAll}>
        {t(lang, 'deselAll')}
      </button>

      <span style={{ borderInlineStart: '1px solid var(--border)', height: 20 }} />

      <SearchableSelect
        value={effectiveCat}
        onChange={val => setBulkCatVal(val)}
        options={catOptions}
        up
        ariaLabel="انتخاب گروه"
      />
      <button
        type="button"
        className="plus-btn"
        title="گروه جدید"
        aria-label="گروه جدید"
        onClick={() =>
          openModal({
            type: 'new-group',
            kind: 'video',
            onCreated: name => setBulkCatVal(name),
          })
        }
      >
        +
      </button>
      <button
        type="button"
        className="success"
        onClick={() => bulkMoveCategory(effectiveCat)}
        title="انتقال ویدیوها به این گروه (جایگزینی گروه قبلی)"
      >
        📁 انتقال
      </button>
      <button
        type="button"
        style={{ background: '#0d9488', color: '#fff' }}
        onClick={() => bulkAddCategory(effectiveCat)}
        title="ویدیوها در گروه قبلی‌شان می‌مانند و به این گروه هم اضافه می‌شوند"
      >
        ➕ افزودن به گروه
      </button>

      {activeTab === 'preview' && (
        <button
          type="button"
          className="btn-primary"
          onClick={() => bulkSavePreviewToArchive(effectiveCat)}
          title="ذخیره موارد انتخاب‌شده در آرشیو با گروه انتخابی هر ویدیو"
        >
          ✅ ذخیره در آرشیو
        </button>
      )}

      <select
        value={effectiveQueueId}
        onChange={e => setBulkQueueId(e.target.value)}
        aria-label="انتخاب صف"
        style={{ borderRadius: 4, padding: '5px 8px' }}
      >
        {appData.queues.map(q => (
          <option key={q.id} value={q.id}>
            {q.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        style={{ background: '#17a2b8', color: '#fff' }}
        onClick={() => bulkAddToQueue(effectiveQueueId)}
      >
        📺 صف
      </button>

      {activeTab === 'queue' && (
        <button
          type="button"
          className="outline"
          onClick={bulkRemoveFromActiveQueue}
        >
          🧹 حذف از این صف
        </button>
      )}

      <button
        type="button"
        style={{ background: '#2563eb', color: '#fff' }}
        onClick={bulkCopyLinks}
        title="کپی کردن لینک همه ویدیوهای انتخاب شده"
      >
        📋 کپی لینک‌ها
      </button>
      <button
        type="button"
        style={{ background: '#7c3aed', color: '#fff' }}
        onClick={openSelectedTabs}
        title="باز کردن ویدیوهای انتخاب شده در تب‌های همین گروه"
      >
        🔗 باز کردن همه
      </button>

      <button type="button" className="danger" onClick={bulkDeleteVideos}>
        🗑️ حذف
      </button>
    </div>
  );
};
