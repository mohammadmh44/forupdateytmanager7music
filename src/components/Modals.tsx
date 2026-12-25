import React, { useEffect, useMemo, useRef, useState } from 'react';
import { searchLibraryAll } from '../core/filters';
import { parseLinks } from '../core/parsers';
import { safeReaddIso } from '../core/sync';
import type { SearchHit } from '../core/types';
import {
  decodeHtml,
  EMOJIS,
  formatViews,
  getVideoThumbUrl,
  isFallbackVideoTitle,
  normSearchText,
  PALETTE,
  previewCats,
  setVideoCats,
  stampCatsUpdated,
  videoCats,
} from '../core/utils';
import { copyTextWithFallback, exportLibraryJson, getServerNowMs } from '../lib/fileSync';
import {
  fetchCobaltUrl,
  fetchPublicStreamLinks,
  fetchVideosMetaSmart,
  fetchYtFormatsServer,
  getStoredDlEndpoint,
  getStoredYtCookie,
  isHttpOrigin,
  setStoredYtCookie,
} from '../lib/youtubeApi';
import { useLibrary } from '../state/useLibraryStore';
import type { DownloadOption } from '../ytHelpers';

export const Modals: React.FC = () => {
  const { modal, closeModal } = useLibrary();
  if (modal.type === 'none') return null;
  return (
    <div
      className="ym-modal"
      role="dialog"
      aria-modal="true"
      onClick={e => {
        if (e.target === e.currentTarget) closeModal();
      }}
    >
      {modal.type === 'video-cats' && (
        <VideoCatsPopup id={modal.id} mode={modal.mode} />
      )}
      {modal.type === 'video-queues' && <VideoQueuesPopup id={modal.id} />}
      {modal.type === 'channel-cats' && <ChannelCatsPopup id={modal.id} />}
      {(modal.type === 'new-group' || modal.type === 'group-editor') && (
        <GroupModal
          kind={modal.kind}
          editName={modal.type === 'group-editor' ? modal.name : undefined}
          onCreated={modal.type === 'new-group' ? modal.onCreated : undefined}
        />
      )}
      {modal.type === 'direct-archive' && <DirectArchiveModal />}
      {modal.type === 'global-search' && (
        <GlobalSearchModal initialQuery={modal.initialQuery} />
      )}
      {modal.type === 'download' && <DownloadModal videoId={modal.videoId} />}
      {modal.type === 'copy-fallback' && <CopyFallbackModal text={modal.text} />}
      {modal.type === 'factory-reset' && <FactoryResetModal />}
      {modal.type === 'prompt' && (
        <PromptModal
          title={modal.title}
          defaultValue={modal.defaultValue}
          onConfirm={modal.onConfirm}
        />
      )}
    </div>
  );
};

/* ---------- Shared Checklist Popup ---------- */
interface PopupItem {
  key: string;
  name: string;
  color?: string;
  icon?: string;
  on: boolean;
}

const ChecklistPopup: React.FC<{
  title: string;
  sub: string;
  chipsLabel: string;
  listLabel: string;
  emptyText: string;
  newLabel: string;
  minOne?: boolean;
  minOneMsg?: string;
  items: PopupItem[];
  primaryLabel?: string;
  primaryClassName?: string;
  secondaryAction?: {
    label: string;
    className?: string;
    onClick: (keys: string[]) => void;
  };
  onConfirm: (keys: string[]) => void;
  onNew: (addKey: (k: string) => void) => void;
}> = ({
  title,
  sub,
  chipsLabel,
  listLabel,
  emptyText,
  newLabel,
  minOne = false,
  minOneMsg,
  items,
  primaryLabel = 'تایید',
  primaryClassName = 'btn-primary',
  secondaryAction,
  onConfirm,
  onNew,
}) => {
  const { closeModal, toast } = useLibrary();
  const [selected, setSelected] = useState<string[]>(() =>
    items.filter(x => x.on).map(x => x.key)
  );
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeout(() => searchRef.current?.focus(), 20);
  }, []);

  const itemMap = useMemo(() => new Map(items.map(i => [i.key, i])), [items]);
  const filtered = useMemo(() => {
    const q = normSearchText(query);
    if (!q) return items;
    return items.filter(i => normSearchText(i.name).includes(q));
  }, [items, query]);

  const toggleKey = (key: string) => {
    setSelected(prev => {
      if (prev.includes(key)) {
        if (minOne && prev.length <= 1) {
          toast(minOneMsg || 'حداقل یک مورد باید انتخاب بماند');
          return prev;
        }
        return prev.filter(k => k !== key);
      }
      return [...prev, key];
    });
  };

  return (
    <div className="ym-box wide">
      <h3>{title}</h3>
      <div className="pp-sub">{sub}</div>
      <div className="pp-sec">{chipsLabel}</div>
      <div className="pp-chips">
        {selected.length === 0 ? (
          <span className="pp-empty">{emptyText}</span>
        ) : (
          selected.map(k => {
            const it = itemMap.get(k);
            return (
              <span
                key={k}
                className="pp-chip"
                style={{ background: it?.color || '#3b82f6' }}
              >
                {it?.icon || ''} {it?.name || k}
                <button
                  type="button"
                  aria-label={`حذف ${it?.name || k}`}
                  onClick={() => toggleKey(k)}
                >
                  ✕
                </button>
              </span>
            );
          })
        )}
      </div>
      <div className="pp-sec">{listLabel}</div>
      <input
        ref={searchRef}
        type="search"
        placeholder="🔍 جستجو..."
        aria-label="جستجو در فهرست"
        value={query}
        onChange={e => setQuery(e.target.value)}
      />
      <div className="pp-list">
        {filtered.length === 0 ? (
          <div style={{ padding: 12, opacity: 0.65, textAlign: 'center', fontSize: 13.5 }}>
            موردی پیدا نشد
          </div>
        ) : (
          filtered.map(it => {
            const on = selected.includes(it.key);
            return (
              <button
                key={it.key}
                type="button"
                className={`pp-row ${on ? 'on' : ''}`}
                onClick={() => toggleKey(it.key)}
              >
                <span className="pp-check">{on ? '✓' : ''}</span>
                {it.color && (
                  <span className="cdd-dot" style={{ background: it.color }} />
                )}
                {it.icon && <span>{it.icon}</span>}
                <span style={{ flex: 1, textAlign: 'start' }}>{it.name}</span>
              </button>
            );
          })
        )}
      </div>
      <div className="ym-act">
        <button
          type="button"
          className={primaryClassName}
          onClick={() => {
            onConfirm(selected);
            closeModal();
          }}
        >
          {primaryLabel}
        </button>
        {secondaryAction && (
          <button
            type="button"
            className={secondaryAction.className || 'outline'}
            onClick={() => {
              secondaryAction.onClick(selected);
              closeModal();
            }}
          >
            {secondaryAction.label}
          </button>
        )}
        <button
          type="button"
          className="success"
          onClick={() =>
            onNew(newKey => {
              setSelected(prev => (prev.includes(newKey) ? prev : [...prev, newKey]));
            })
          }
        >
          ➕ {newLabel}
        </button>
        <button type="button" className="outline" onClick={closeModal}>
          انصراف
        </button>
      </div>
    </div>
  );
};

const VideoCatsPopup: React.FC<{ id: string; mode: 'saved' | 'preview' }> = ({
  id,
  mode,
}) => {
  const {
    appData,
    savedMap,
    previewMap,
    colOf,
    iconOf,
    setVideoCategoriesList,
    savePreviewVideoWithCats,
    openModal,
  } = useLibrary();

  const video = mode === 'saved' ? savedMap.get(id) : previewMap.get(id);
  if (!video) return null;
  const current =
    mode === 'saved'
      ? videoCats(video)
      : previewCats(video, appData.lastCategory);

  const items: PopupItem[] = appData.categories.map(c => ({
    key: c,
    name: c,
    color: colOf(c),
    icon: iconOf(c),
    on: current.includes(c),
  }));

  return (
    <ChecklistPopup
      title={mode === 'saved' ? '📁 مدیریت گروه‌های ویدیو' : '📝 انتخاب گروه برای پیش‌نمایش'}
      sub={decodeHtml(video.title)}
      chipsLabel={
        mode === 'saved'
          ? 'در این گروه‌ها هست (با ✕ حذفش کن):'
          : 'گروه‌های انتخاب‌شده (قبل از ذخیره):'
      }
      listLabel={
        mode === 'saved'
          ? 'انتخاب / تغییر گروه‌ها:'
          : 'تیک بزنید (با ✕ می‌توانید بردارید):'
      }
      emptyText="—"
      newLabel="گروه جدید"
      minOne
      minOneMsg="ویدیو باید حداقل در یک گروه باشد"
      items={items}
      primaryLabel={mode === 'preview' ? '✅ افزودن به گروه و حذف از پیش‌نمایش' : 'تایید'}
      primaryClassName={mode === 'preview' ? 'success' : 'btn-primary'}
      secondaryAction={
        mode === 'preview'
          ? {
              label: '📝 فقط تغییر گروه در پیش‌نمایش',
              className: 'outline',
              onClick: keys => setVideoCategoriesList(id, 'preview', keys),
            }
          : undefined
      }
      onConfirm={keys => {
        if (mode === 'preview') savePreviewVideoWithCats(id, keys);
        else setVideoCategoriesList(id, 'saved', keys);
      }}
      onNew={() =>
        openModal({
          type: 'new-group',
          kind: 'video',
          onCreated: newName => {
            const nextKeys = current.includes(newName) ? current : [...current, newName];
            setVideoCategoriesList(id, mode, nextKeys);
            openModal({ type: 'video-cats', id, mode });
          },
        })
      }
    />
  );
};

const VideoQueuesPopup: React.FC<{ id: string }> = ({ id }) => {
  const { appData, findVideoAny, setVideoQueuesList, createQueue, openModal } = useLibrary();
  const video = findVideoAny(id);
  if (!video) return null;

  const items: PopupItem[] = appData.queues.map(q => ({
    key: q.id,
    name: q.name,
    icon: '📺',
    on: q.items.some(x => x.id === id),
  }));

  return (
    <ChecklistPopup
      title="📺 افزودن / حذف از صف‌ها"
      sub={decodeHtml(video.title)}
      chipsLabel="در این صف‌ها هست:"
      listLabel="انتخاب صف‌ها:"
      emptyText="در هیچ صفی نیست"
      newLabel="صف جدید"
      items={items}
      onConfirm={keys => setVideoQueuesList(id, keys)}
      onNew={() =>
        openModal({
          type: 'prompt',
          title: 'صف جدید',
          onConfirm: val => createQueue(val),
        })
      }
    />
  );
};

const ChannelCatsPopup: React.FC<{ id: string }> = ({ id }) => {
  const { appData, chColOf, chIconOf, mutate, openModal } = useLibrary();
  const ch = appData.channels.find(x => x.id === id);
  if (!ch) return null;
  const current = videoCats(ch);

  const items: PopupItem[] = appData.channelCategories.map(c => ({
    key: c,
    name: c,
    color: chColOf(c),
    icon: chIconOf(c),
    on: current.includes(c),
  }));

  return (
    <ChecklistPopup
      title="📡 دسته‌بندی کانال"
      sub={decodeHtml(ch.name)}
      chipsLabel="در این دسته‌ها هست (با ✕ حذفش کن):"
      listLabel="انتخاب دسته موضوعی:"
      emptyText="—"
      newLabel="دسته جدید"
      minOne
      minOneMsg="هر کانال باید حداقل در یک دسته باشد"
      items={items}
      onConfirm={keys => {
        const nowMs = getServerNowMs();
        mutate(d => {
          const target = d.channels.find(x => x.id === id);
          if (!target) return;
          setVideoCats(target, keys.length ? keys : ['عمومی']);
          stampCatsUpdated(target, nowMs);
          d.lastChannelCategory = keys[0] || 'عمومی';
        });
      }}
      onNew={() =>
        openModal({
          type: 'new-group',
          kind: 'channel',
          onCreated: newName => {
            const nowMs = getServerNowMs();
            const nextKeys = current.includes(newName) ? current : [...current, newName];
            mutate(d => {
              const target = d.channels.find(x => x.id === id);
              if (!target) return;
              setVideoCats(target, nextKeys);
              stampCatsUpdated(target, nowMs);
              d.lastChannelCategory = newName;
            });
            openModal({ type: 'channel-cats', id });
          },
        })
      }
    />
  );
};

/* ---------- Group Create / Edit Modal ---------- */
const GroupModal: React.FC<{
  kind: 'video' | 'channel';
  editName?: string;
  onCreated?: (name: string) => void;
}> = ({ kind, editName, onCreated }) => {
  const {
    colOf,
    iconOf,
    chColOf,
    chIconOf,
    addCategory,
    updateCategoryMeta,
    deleteCategories,
    closeModal,
  } = useLibrary();

  const isEdit = Boolean(editName);
  const locked = editName === 'عمومی';
  const defaultIcon = kind === 'channel' ? '📡' : '📁';

  const [name, setName] = useState(editName || '');
  const [color, setColor] = useState(() => {
    if (!editName) return PALETTE[0];
    return kind === 'channel' ? chColOf(editName) : colOf(editName);
  });
  const [icon, setIcon] = useState(() => {
    if (!editName) return defaultIcon;
    return kind === 'channel' ? chIconOf(editName) : iconOf(editName);
  });

  const inpRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setTimeout(() => {
      if (!locked) {
        inpRef.current?.focus();
        inpRef.current?.select();
      }
    }, 20);
  }, [locked]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    if (isEdit && editName) {
      const ok = updateCategoryMeta(kind, editName, clean, color, icon || defaultIcon);
      if (ok) closeModal();
    } else {
      const ok = addCategory(kind, clean, color, icon || defaultIcon);
      if (ok) {
        onCreated?.(clean);
        closeModal();
      }
    }
  };

  return (
    <form className="ym-box" onSubmit={handleSubmit}>
      <h3>
        {isEdit
          ? kind === 'channel'
            ? 'ویرایش دسته کانال‌ها'
            : 'ویرایش گروه'
          : kind === 'channel'
            ? 'دسته جدید کانال‌ها'
            : 'ساخت گروه جدید'}
      </h3>
      <input
        ref={inpRef}
        type="text"
        value={name}
        disabled={locked}
        onChange={e => setName(e.target.value)}
        placeholder="نام دسته‌بندی..."
        aria-label="نام دسته‌بندی"
      />
      <div className="pp-sec">ایموجی:</div>
      <div className="emoji-grid">
        {EMOJIS.map(em => (
          <button
            key={em}
            type="button"
            className={`em-btn ${em === icon ? 'active' : ''}`}
            onClick={() => setIcon(em)}
          >
            {em}
          </button>
        ))}
        <input
          type="text"
          value={icon}
          maxLength={6}
          onChange={e => setIcon(e.target.value)}
          style={{ width: 52, textAlign: 'center' }}
          aria-label="ایموجی دلخواه"
        />
      </div>
      <div className="ym-colors">
        {PALETTE.map(c => (
          <button
            key={c}
            type="button"
            className={`sw ${color.toLowerCase() === c.toLowerCase() ? 'active' : ''}`}
            style={{ background: c }}
            aria-label={`انتخاب رنگ ${c}`}
            onClick={() => setColor(c)}
          />
        ))}
        <input
          type="color"
          value={color}
          onChange={e => setColor(e.target.value)}
          aria-label="انتخاب رنگ دلخواه"
        />
      </div>
      <div className="ym-act">
        <button type="submit" className="btn-primary">
          {isEdit ? 'ذخیره' : 'تایید'}
        </button>
        {isEdit && editName && !locked && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              deleteCategories(kind, [editName]);
              closeModal();
            }}
          >
            🗑️ حذف دسته
          </button>
        )}
        <button type="button" className="outline" onClick={closeModal}>
          انصراف
        </button>
      </div>
    </form>
  );
};

/* ---------- Direct Add To Archive Modal ---------- */
const DirectArchiveModal: React.FC = () => {
  const {
    appData,
    archiveCat,
    savedMap,
    colOf,
    iconOf,
    mutate,
    closeModal,
    setArchiveCat,
    openModal,
    toast,
  } = useLibrary();

  const [links, setLinks] = useState('');
  const [selectedCats, setSelectedCats] = useState<string[]>(() => {
    const start =
      archiveCat && archiveCat !== 'all' && appData.categories.includes(archiveCat)
        ? archiveCat
        : appData.lastCategory || 'عمومی';
    return [start];
  });
  const [incShorts, setIncShorts] = useState(true);
  const [updateDup, setUpdateDup] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progText, setProgText] = useState('');
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setTimeout(() => taRef.current?.focus(), 20);
  }, []);

  const toggleCat = (c: string) => {
    setSelectedCats(prev => {
      if (prev.includes(c)) {
        if (prev.length === 1) {
          toast('حداقل یک گروه باید انتخاب باشد');
          return prev;
        }
        return prev.filter(x => x !== c);
      }
      return [...prev, c];
    });
  };

  const handleSubmit = async () => {
    const found = parseLinks(links);
    const valid = found.filter(f => f.id && (incShorts || !f.short));
    if (!valid.length) {
      toast('لینک ویدیوی معتبری پیدا نشد');
      return;
    }
    const seen = new Map<string, (typeof valid)[0]>();
    valid.forEach(f => {
      if (f.id && !seen.has(f.id)) seen.set(f.id, f);
    });
    const uniq = [...seen.values()];
    const toFetch = uniq.filter(f => f.id && !savedMap.has(f.id));

    setBusy(true);
    setProgText(`⏳ در حال دریافت اطلاعات ${uniq.length} ویدیو...`);
    try {
      const metaMap = toFetch.length
        ? await fetchVideosMetaSmart(
            toFetch.map(f => f.id!),
            (done, total) => setProgText(`⏳ دریافت ${done} از ${total}...`)
          )
        : new Map();
      let added = 0;
      let updated = 0;

      const nowMs = getServerNowMs();
      mutate(d => {
        toFetch.forEach((item, i) => {
          const id = item.id!;
          const rawInfo = metaMap.get(id);
          const info = rawInfo
            ? {
                ...rawInfo,
                title: isFallbackVideoTitle(rawInfo.title, id)
                  ? `Video (ID: ${id})`
                  : rawInfo.title,
              }
            : {
                id,
                title: `Video (ID: ${id})`,
                channel: '',
                channelUrl: '',
                thumbnail: getVideoThumbUrl(id, 'mq'),
                priority: 0,
              };
          const prevDel = Math.max(d.deletedLog['v:' + id] || 0, d.deletedLog['pv:' + id] || 0);
          delete d.deletedLog['v:' + id];
          delete d.deletedLog['pv:' + id];
          const nv: any = {
            ...info,
            short: Boolean(item.short),
            addedAt: safeReaddIso(prevDel, i, nowMs),
          };
          setVideoCats(nv, selectedCats);
          stampCatsUpdated(nv, nowMs);
          d.savedVideos.push(nv);
          d.previewQueue = d.previewQueue.filter(x => x.id !== id);
          added++;
        });
        if (updateDup) {
          uniq.forEach((f, i) => {
            const id = f.id!;
            const prevDel = d.deletedLog['v:' + id] || 0;
            delete d.deletedLog['v:' + id];
            const ex = d.savedVideos.find(x => x.id === id);
            if (ex) {
              setVideoCats(ex, [...videoCats(ex), ...selectedCats]);
              stampCatsUpdated(ex, nowMs);
              ex.addedAt = safeReaddIso(prevDel, i, nowMs);
              updated++;
            }
          });
        }
        d.lastCategory = selectedCats[0] || 'عمومی';
      });
      if (selectedCats.length === 1) setArchiveCat(selectedCats[0]);
      closeModal();
      toast(
        `✅ ${added} ویدیو مستقیماً ذخیره شد${
          updated ? ` (${updated} مورد به گروه اضافه شد)` : ''
        }`,
        true
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ym-box wide">
      <h3>➕ اضافه کردن مستقیم لینک به آرشیو</h3>
      <textarea
        ref={taRef}
        value={links}
        onChange={e => setLinks(e.target.value)}
        placeholder="لینک‌های یوتیوب را اینجا بچسبان..."
        style={{ height: 100, margin: 0 }}
      />
      <div className="pp-sec">انتخاب گروه(ها):</div>
      <div className="pp-list" style={{ maxHeight: 170 }}>
        {appData.categories.map(c => {
          const on = selectedCats.includes(c);
          return (
            <button
              key={c}
              type="button"
              className={`pp-row ${on ? 'on' : ''}`}
              onClick={() => toggleCat(c)}
            >
              <span className="pp-check">{on ? '✓' : ''}</span>
              <span className="cdd-dot" style={{ background: colOf(c) }} />
              <span>{iconOf(c)}</span>
              <span style={{ flex: 1, textAlign: 'start' }}>{c}</span>
            </button>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13.5 }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <input
            type="checkbox"
            checked={incShorts}
            onChange={e => setIncShorts(e.target.checked)}
          />
          شورت‌ها را هم بیاور
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <input
            type="checkbox"
            checked={updateDup}
            onChange={e => setUpdateDup(e.target.checked)}
          />
          اگر تکراری بود به گروه اضافه کن
        </label>
      </div>
      {progText && <div style={{ fontSize: 13.5, color: '#28a745' }}>{progText}</div>}
      <div className="ym-act">
        <button type="button" className="btn-primary" disabled={busy} onClick={handleSubmit}>
          ✅ افزودن مستقیم
        </button>
        <button
          type="button"
          className="success"
          disabled={busy}
          onClick={() => openModal({ type: 'new-group', kind: 'video' })}
        >
          ➕ گروه جدید
        </button>
        <button type="button" className="outline" onClick={closeModal}>
          انصراف
        </button>
      </div>
    </div>
  );
};

/* ---------- Global Search Modal (Ctrl+K) ---------- */
const GlobalSearchModal: React.FC<{ initialQuery?: string }> = ({ initialQuery }) => {
  const {
    appData,
    setActiveTab,
    setArchiveCat,
    setArchiveChannelFilter,
    setActiveChannelCat,
    setActiveQueueId,
    setGlobalSearchViewQuery,
    openModal,
    closeModal,
  } = useLibrary();

  const [query, setQuery] = useState(initialQuery || '');
  const inpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeout(() => inpRef.current?.focus(), 20);
  }, []);

  const hits = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    return searchLibraryAll(appData, q);
  }, [appData, query]);

  const jumpTo = (kind: SearchHit['kind'], id: string) => {
    closeModal();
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
    <div className="ym-box wide">
      <h3>🔍 جستجوی سریع در کل ویدیوها، کانال‌ها و پلی‌لیست‌ها</h3>
      <input
        ref={inpRef}
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && query.trim()) {
            e.preventDefault();
            setGlobalSearchViewQuery(query.trim());
            closeModal();
          }
        }}
        placeholder="مثلاً: بلک فرایدی، اسم کانال یا قسمتی از عنوان..."
        aria-label="عبارت جستجوی سراسری"
      />
      <div style={{ fontSize: 12.5, opacity: 0.75 }}>
        {!query.trim()
          ? 'عبارت مورد نظر را تایپ کنید (آرشیو، پیش‌نمایش، صف‌ها، پلی‌لیست‌ها و کانال‌ها)'
          : hits.length
            ? `${hits.length} نتیجه پیدا شد`
            : 'نتیجه‌ای پیدا نشد'}
      </div>
      <div className="ym-search-results">
        {hits.slice(0, 60).map((h, idx) => {
          const it = h.item;
          if (h.kind === 'channel') {
            return (
              <div key={`ch_${it.id}_${idx}`} className="ym-search-hit">
                {it.thumb ? (
                  <img
                    src={it.thumb}
                    style={{ width: 48, height: 48, borderRadius: 5 }}
                    alt=""
                  />
                ) : (
                  <div
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 5,
                      background: 'var(--card)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 22,
                    }}
                  >
                    📡
                  </div>
                )}
                <div className="ym-search-hit-body">
                  <div className="ym-search-hit-title">{decodeHtml(it.name)}</div>
                  <div className="ym-search-hit-meta">
                    <span>{h.whereLabel}</span>
                    {it.handle && <span>{it.handle}</span>}
                    {h.extra && <span>{h.extra}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  className="outline"
                  style={{ fontSize: 12.5, padding: '5px 10px' }}
                  onClick={() => jumpTo('channel', it.id)}
                >
                  نمایش
                </button>
                <a
                  className="btn-primary"
                  style={{ fontSize: 12.5, padding: '5px 10px', borderRadius: 6, textDecoration: 'none' }}
                  href={it.url || `https://www.youtube.com/results?search_query=${encodeURIComponent(it.name)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  باز کردن
                </a>
              </div>
            );
          }
          if (h.kind === 'playlist') {
            const thumb = it.thumb || (it.vid ? getVideoThumbUrl(it.vid, 'mq') : '');
            return (
              <div key={`pl_${it.id}_${idx}`} className="ym-search-hit">
                {thumb ? (
                  <img loading="lazy" src={thumb} alt="" />
                ) : (
                  <div className="search-unified-pl-ph">📃</div>
                )}
                <div className="ym-search-hit-body">
                  <div className="ym-search-hit-title">{decodeHtml(it.title || it.id)}</div>
                  <div className="ym-search-hit-meta">
                    <span>{h.whereLabel}</span>
                    {it.channel && <span>📺 {decodeHtml(it.channel)}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  className="outline"
                  style={{ fontSize: 12.5, padding: '5px 10px' }}
                  onClick={() => jumpTo('playlist', it.id)}
                >
                  نمایش
                </button>
                <a
                  className="btn-primary"
                  style={{ fontSize: 12.5, padding: '5px 10px', borderRadius: 6, textDecoration: 'none' }}
                  href={`https://www.youtube.com/playlist?list=${encodeURIComponent(it.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  باز کردن
                </a>
              </div>
            );
          }
          const vw = formatViews(it.viewCount);
          return (
            <div key={`${h.kind}_${it.id}_${idx}`} className="ym-search-hit">
              <img
                loading="lazy"
                src={getVideoThumbUrl(it.id, 'mq')}
                alt=""
              />
              <div className="ym-search-hit-body">
                <div className="ym-search-hit-title">{decodeHtml(it.title)}</div>
                <div className="ym-search-hit-meta">
                  <span>{h.whereLabel}</span>
                  {it.channel && <span>📺 {decodeHtml(it.channel)}</span>}
                  {vw && <span>👁️ {vw}</span>}
                  {h.extra && <span>{h.extra}</span>}
                </div>
              </div>
              <button
                type="button"
                className="outline"
                style={{ fontSize: 12.5, padding: '5px 10px' }}
                title="دانلود"
                onClick={() => openModal({ type: 'download', videoId: it.id })}
              >
                ⬇️
              </button>
              <button
                type="button"
                className="outline"
                style={{ fontSize: 12.5, padding: '5px 10px' }}
                onClick={() => jumpTo(h.kind, it.id)}
              >
                نمایش
              </button>
              <a
                className="btn-primary"
                style={{ fontSize: 12.5, padding: '5px 10px', borderRadius: 6, textDecoration: 'none' }}
                href={`https://www.youtube.com/watch?v=${encodeURIComponent(it.id)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                ▶
              </a>
            </div>
          );
        })}
      </div>
      <div className="ym-act">
        <button
          type="button"
          className="btn-primary"
          disabled={!query.trim()}
          onClick={() => {
            const q = query.trim();
            if (!q) return;
            setGlobalSearchViewQuery(q);
            closeModal();
          }}
        >
          📋 نمایش همه نتایج یکجا ({hits.length})
        </button>
        <button type="button" className="outline" onClick={closeModal}>
          بستن (Esc)
        </button>
      </div>
    </div>
  );
};

/* ---------- Multi-Quality Downloader Modal ---------- */
const DownloadModal: React.FC<{ videoId: string }> = ({ videoId }) => {
  const { findVideoAny, closeModal, toast } = useLibrary();
  const video = findVideoAny(videoId) || { id: videoId, title: `YouTube Video (${videoId})` };
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const ytdlp360Cmd = `yt-dlp -f "best[height<=360]/bv*[height<=360]+ba/b[height<=360]" --merge-output-format mp4 "${watchUrl}"`;
  const ytdlpBestCmd = `yt-dlp -f "bv*+ba/b" --merge-output-format mp4 "${watchUrl}"`;
  const ytdlpMp3Cmd = `yt-dlp -x --audio-format mp3 --audio-quality 0 "${watchUrl}"`;

  const [cookieInput, setCookieInput] = useState(() => getStoredYtCookie());
  const [activeCookie, setActiveCookie] = useState(() => getStoredYtCookie());
  const [retryTick, setRetryTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [serverOptions, setServerOptions] = useState<DownloadOption[] | null>(null);
  const [dlTicket, setDlTicket] = useState<string>('');
  const [botBlocked, setBotBlocked] = useState(false);
  const [directLinks, setDirectLinks] = useState<Array<{ label: string; url: string }> | null>(
    null
  );
  const [dlBusyKey, setDlBusyKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setServerOptions(null);
    setDlTicket('');
    setDirectLinks(null);
    setBotBlocked(false);

    (async () => {
      if (isHttpOrigin()) {
        const res = await fetchYtFormatsServer(videoId, activeCookie);
        if (!active) return;
        if (res && res.options.length) {
          setServerOptions(res.options);
          setDlTicket(res.dlTicket || '');
          setLoading(false);
          return;
        }
        if (res?.errorCode === 'BOT_CHECK') {
          setBotBlocked(true);
        }
      }
      const customEndpoint = getStoredDlEndpoint();
      if (customEndpoint) {
        const list: Array<{ label: string; url: string }> = [];
        for (const q of ['360', '720', '1080']) {
          const u = await fetchCobaltUrl(customEndpoint, watchUrl, q, false);
          if (u) {
            list.push({
              label: q === '360' ? '🎬 360p MP4 (⭐ پیش‌فرض)' : `🎬 ${q}p MP4`,
              url: u,
            });
          }
        }
        const mp3u = await fetchCobaltUrl(customEndpoint, watchUrl, '360', true);
        if (mp3u) list.push({ label: '🎵 فقط صدا MP3', url: mp3u });
        if (!active) return;
        if (list.length) {
          setDirectLinks(list);
          setLoading(false);
          return;
        }
      }
      const pub = await fetchPublicStreamLinks(videoId);
      if (!active) return;
      pub.sort((a, b) => {
        const a360 = /360p/i.test(a.label) ? 0 : 1;
        const b360 = /360p/i.test(b.label) ? 0 : 1;
        return a360 - b360;
      });
      setDirectLinks(pub);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [videoId, watchUrl, activeCookie, retryTick]);

  const handleDownloadWithCookie = async (opt: DownloadOption) => {
    if (dlBusyKey) return;
    setDlBusyKey(opt.key);
    try {
      const res = await fetch('/api/yt-download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: videoId,
          itag: opt.itag,
          audioItag: opt.audioItag,
          mode: opt.mode,
          cookie: activeCookie,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        toast(err?.error || 'خطا در دانلود فایل با کوکی');
        return;
      }
      const blob = await res.blob();
      const disp = res.headers.get('content-disposition') || '';
      const fnMatch =
        disp.match(/filename\*=UTF-8''([^;]+)/i) || disp.match(/filename="([^"]+)"/i);
      const filename = fnMatch
        ? decodeURIComponent(fnMatch[1])
        : `${videoId}_${opt.quality}.${opt.ext}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      toast('ارتباط با سرور دانلود برقرار نشد');
    } finally {
      setDlBusyKey(null);
    }
  };

  const copyIdmUrl = async (urlOrPath: string) => {
    const absUrl = urlOrPath.startsWith('http')
      ? urlOrPath
      : `${window.location.origin}${urlOrPath}`;
    if (await copyTextWithFallback(absUrl)) {
      toast('🔗 لینک مستقیم IDM کپی شد (در IDM گزینه Add URL را بزنید)');
    }
  };

  return (
    <div className="ym-box wide">
      <h3>⬇️ دانلود ویدیو / صدا</h3>
      <div className="pp-sub">{decodeHtml(video.title)}</div>
      <div style={{ fontSize: 13.5 }}>
        {loading ? (
          <div>⏳ در حال دریافت کیفیت‌های موجود از یوتیوب (پیش‌فرض: 360p)...</div>
        ) : serverOptions && serverOptions.length > 0 ? (
          <>
            <div className="ym-dl-list">
              {serverOptions.map(opt => {
                const isDef = Boolean(opt.isDefaultRecommended);
                const labelText = isDef ? `${opt.label} · ⭐ پیش‌فرض` : opt.label;
                if (activeCookie && !dlTicket) {
                  const isBusyThis = dlBusyKey === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      className={`ym-dl-opt ${isDef ? 'dl-opt-default' : ''}`}
                      disabled={Boolean(dlBusyKey)}
                      onClick={() => handleDownloadWithCookie(opt)}
                    >
                      <span style={{ fontWeight: 700 }}>{labelText}</span>
                      <span className="ym-dl-pill">
                        {isBusyThis ? '⏳ در حال آماده‌سازی...' : '⬇️ دانلود'}
                      </span>
                    </button>
                  );
                }
                const dlUrl = `/api/yt-download?id=${encodeURIComponent(videoId)}&itag=${encodeURIComponent(opt.itag)}&mode=${encodeURIComponent(opt.mode)}${
                  opt.audioItag ? `&audioItag=${encodeURIComponent(opt.audioItag)}` : ''
                }${dlTicket ? `&ticket=${encodeURIComponent(dlTicket)}` : ''}`;
                return (
                  <div key={opt.key} className="ym-dl-row">
                    <a
                      className={`ym-dl-opt ${isDef ? 'dl-opt-default' : ''}`}
                      style={{ textDecoration: 'none', flex: 1 }}
                      href={dlUrl}
                      download
                    >
                      <span style={{ fontWeight: 700 }}>{labelText}</span>
                      <span className="ym-dl-pill">⬇️ دانلود</span>
                    </a>
                    <button
                      type="button"
                      className="outline ym-dl-copy"
                      title="کپی لینک مستقیم برای چسباندن در IDM (Add URL)"
                      aria-label={`کپی لینک IDM برای ${opt.label}`}
                      onClick={() => copyIdmUrl(dlUrl)}
                    >
                      🔗 IDM
                    </button>
                  </div>
                );
              })}
            </div>
            <div style={{ fontSize: 12.5, opacity: 0.78, marginTop: 6 }}>
              کیفیت <b>360p</b> به‌عنوان گزینه سریع پیش‌فرض در صدر فهرست قرار دارد؛ لینک‌ها با <b>IDM</b> (گرفتن مستقیم یا کپی لینک «🔗 IDM» و قابلیت Resume روی فرمت‌های مستقیم) سازگار هستند و کیفیت‌های بالاتر با ffmpeg ترکیب می‌شوند.
            </div>
          </>
        ) : directLinks && directLinks.length > 0 ? (
          <div className="ym-dl-list">
            {directLinks.map((x, idx) => (
              <div key={idx} className="ym-dl-row">
                <a
                  className={`ym-dl-opt ${/360p/i.test(x.label) ? 'dl-opt-default' : ''}`}
                  style={{ textDecoration: 'none', flex: 1 }}
                  href={x.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                >
                  <span style={{ fontWeight: 700 }}>{x.label}</span>
                  <span className="ym-dl-pill">⬇️ دانلود</span>
                </a>
                <button
                  type="button"
                  className="outline ym-dl-copy"
                  title="کپی لینک مستقیم برای IDM"
                  aria-label={`کپی لینک IDM برای ${x.label}`}
                  onClick={() => copyIdmUrl(x.url)}
                >
                  🔗 IDM
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div
            style={{
              padding: 10,
              border: '1px solid var(--border)',
              borderRadius: 5,
              background: 'var(--hover)',
              lineHeight: 1.75,
            }}
          >
            {botBlocked ? (
              <>
                <b>⚠️ سرور مستقیم دانلود برای این ویدیو قفل شده بود:</b> IP سرورهای ابری توسط یوتیوب
                موقتاً به عنوان ربات تشخیص داده شده‌اند (<i>Sign in to confirm you’re not a bot</i>)
                و سرورهای عمومی آینه‌ای هم پاسخ ندادند.
                <div style={{ marginTop: 4, opacity: 0.88 }}>
                  راه‌حل سریع: از کادر <b>«🔑 باز کردن قفل با کوکی یوتیوب»</b> زیر استفاده کنید، یا
                  یک آدرس Cobalt در «تنظیمات ← سرور دانلود» بگذارید، یا دستور آماده{' '}
                  <b>yt-dlp (پیش‌فرض 360p)</b> را روی کامپیوتر خودتان اجرا کنید.
                </div>
              </>
            ) : (
              <>
                ⚠️ سرور مستقیم دانلود برای این ویدیو در دسترس نبود. می‌توانید از{' '}
                <b>کوکی یوتیوب</b> زیر، آدرس سرور دانلود اختصاصی در تنظیمات، یا دستور آماده{' '}
                <b>yt-dlp (پیش‌فرض 360p)</b> استفاده کنید.
              </>
            )}
          </div>
        )}
      </div>

      <details
        key={`cookie_${botBlocked && !activeCookie ? 'open' : 'closed'}`}
        open={botBlocked && !activeCookie}
        style={{
          border: '1px solid var(--border)',
          borderRadius: 5,
          padding: '8px 10px',
          background: 'var(--hover)',
        }}
      >
        <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 13.5 }}>
          🔑 باز کردن قفل با کوکی یوتیوب (اختیاری){activeCookie ? ' · ✅ فعال' : ''}
        </summary>
        <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12.5, opacity: 0.85, lineHeight: 1.65 }}>
            اگر یوتیوب دانلود مستقیم روی سرور را محدود کرد، می‌توانید محتوای{' '}
            <code>cookies.txt</code> یا هدر <code>Cookie</code> مرورگر خودتان روی youtube.com را
            اینجا قرار دهید (فقط در مرورگر خودتان ذخیره می‌شود و با فرمت 360p یا هر کیفیت دیگر دانلود
            می‌کند):
          </div>
          <textarea
            value={cookieInput}
            onChange={e => setCookieInput(e.target.value)}
            placeholder="محتوای cookies.txt یا رشته Cookie (مثلاً HSID=...; SSID=...; SAPISID=...)"
            aria-label="کوکی یوتیوب"
            style={{ height: 68, marginBottom: 0, fontSize: 12.5 }}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-primary"
              style={{ fontSize: 12.5, padding: '6px 12px' }}
              onClick={() => {
                setStoredYtCookie(cookieInput);
                setActiveCookie(cookieInput.trim());
                setRetryTick(n => n + 1);
                toast('کوکی ذخیره شد — در حال دریافت مجدد کیفیت‌ها...');
              }}
            >
              ✅ ذخیره و تلاش مجدد
            </button>
            {activeCookie && (
              <button
                type="button"
                className="outline"
                style={{ fontSize: 12.5, padding: '6px 12px' }}
                onClick={() => {
                  setCookieInput('');
                  setStoredYtCookie('');
                  setActiveCookie('');
                  setRetryTick(n => n + 1);
                  toast('کوکی حذف شد');
                }}
              >
                🧹 حذف کوکی
              </button>
            )}
          </div>
        </div>
      </details>

      <div style={{ borderTop: '1px solid var(--border)', paddingTop: 8 }}>
        <div style={{ fontSize: 12.5, opacity: 0.85 }}>
          دستور آماده <b>yt-dlp</b> — پیش‌فرض روی کیفیت <b>360p MP4</b>:
        </div>
        <div className="ym-dl-cmd">{ytdlp360Cmd}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
          <button
            type="button"
            className="btn-primary"
            style={{ fontSize: 12.5, padding: '5px 10px' }}
            onClick={async () => {
              if (await copyTextWithFallback(ytdlp360Cmd)) {
                toast('📋 دستور 360p MP4 کپی شد');
              }
            }}
          >
            📋 کپی دستور 360p (پیش‌فرض)
          </button>
          <button
            type="button"
            className="outline"
            style={{ fontSize: 12.5, padding: '5px 10px' }}
            onClick={async () => {
              if (await copyTextWithFallback(ytdlpBestCmd)) {
                toast('📋 دستور بهترین کیفیت MP4 کپی شد');
              }
            }}
          >
            📋 کپی بهترین کیفیت MP4
          </button>
          <button
            type="button"
            className="outline"
            style={{ fontSize: 12.5, padding: '5px 10px' }}
            onClick={async () => {
              if (await copyTextWithFallback(ytdlpMp3Cmd)) {
                toast('📋 دستور دانلود MP3 کپی شد');
              }
            }}
          >
            📋 کپی دستور MP3
          </button>
        </div>
      </div>

      <div className="ym-act">
        <button type="button" className="outline" onClick={closeModal}>
          بستن
        </button>
      </div>
    </div>
  );
};

/* ---------- Clipboard Copy Fallback Modal (Restored from App 1) ---------- */
const CopyFallbackModal: React.FC<{ text: string }> = ({ text }) => {
  const { closeModal, toast } = useLibrary();
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setTimeout(() => {
      taRef.current?.focus();
      taRef.current?.select();
    }, 30);
  }, []);

  return (
    <div className="ym-box wide">
      <h3>📋 کپی لینک‌ها</h3>
      <div className="pp-sub">
        دسترسی مستقیم به کلیپ‌بورد مسدود است؛ لینک‌ها را از کادر زیر کپی کنید:
      </div>
      <textarea
        ref={taRef}
        readOnly
        value={text}
        aria-label="فهرست لینک‌ها برای کپی"
        style={{ height: 150, margin: 0, fontSize: 12.5 }}
      />
      <div className="ym-act">
        <button
          type="button"
          className="btn-primary"
          onClick={async () => {
            taRef.current?.select();
            const ok = await copyTextWithFallback(text);
            if (ok) {
              toast('📋 کپی شد');
              closeModal();
            }
          }}
        >
          📋 تلاش مجدد کپی
        </button>
        <button type="button" className="outline" onClick={closeModal}>
          بستن
        </button>
      </div>
    </div>
  );
};

/* ---------- Simple Input Prompt Modal ---------- */
const PromptModal: React.FC<{
  title: string;
  defaultValue?: string;
  onConfirm: (val: string) => void;
}> = ({ title, defaultValue = '', onConfirm }) => {
  const { closeModal } = useLibrary();
  const [val, setVal] = useState(defaultValue);
  const inpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeout(() => {
      inpRef.current?.focus();
      inpRef.current?.select();
    }, 20);
  }, []);

  return (
    <form
      className="ym-box"
      onSubmit={e => {
        e.preventDefault();
        if (!val.trim()) return;
        onConfirm(val.trim());
        closeModal();
      }}
    >
      <h3>{title}</h3>
      <input
        ref={inpRef}
        type="text"
        value={val}
        onChange={e => setVal(e.target.value)}
        placeholder="نام..."
        aria-label={title}
      />
      <div className="ym-act">
        <button type="submit" className="btn-primary">
          تایید
        </button>
        <button type="button" className="outline" onClick={closeModal}>
          انصراف
        </button>
      </div>
    </form>
  );
};

/* ---------- Factory Reset Confirmation Modal ---------- */
const FactoryResetModal: React.FC = () => {
  const { appData, factoryReset, closeModal, toast } = useLibrary();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmed || busy) return;
    setBusy(true);
    try {
      await factoryReset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="ym-box wide" dir="rtl" onSubmit={handleReset} style={{ maxWidth: 500, textAlign: 'right' }}>
      <h3 style={{ color: '#ef4444' }}>🏭 بازنشانی کارخانه (شروع از صفر)</h3>
      <div style={{ fontSize: 13.5, opacity: 0.9, lineHeight: 1.8 }}>
        <p style={{ margin: '0 0 8px' }}>
          با انجام ریست فکتوری، همه موارد زیر در این مرورگر به‌طور کامل پاک می‌شوند و اپ دقیقاً مثل
          بار اول باز می‌شود:
        </p>
        <ul
          style={{
            margin: '0 0 4px',
            paddingRight: 22,
            paddingLeft: 0,
            listStyleType: 'disc',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <li>همه ویدیوهای آرشیو، پیش‌نمایش، صف‌ها و پلی‌لیست‌ها</li>
          <li>همه کانال‌ها، دسته‌بندی‌ها، رنگ‌ها، ایموجی‌ها و پیشرفت تماشا</li>
          <li>کلید YouTube API، آدرس سرور دانلود، تنظیمات GitHub Gist و اتصال OneDrive/گوگل</li>
          <li>تنظیمات ظاهری (حالت نمایش، تم، اندازه کارت و پین فیلتر)</li>
        </ul>
      </div>
      <div style={{ margin: '10px 0' }}>
        <button
          type="button"
          className="outline"
          style={{ width: '100%' }}
          onClick={() => {
            exportLibraryJson(appData);
            toast('📤 فایل پشتیبان دانلود شد');
          }}
        >
          📤 اول یک فایل پشتیبان (Export JSON) بگیر
        </button>
      </div>
      <label
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 8,
          fontSize: 13,
          lineHeight: 1.6,
          cursor: 'pointer',
          padding: '8px 10px',
          borderRadius: 5,
          border: '1px solid rgba(239, 68, 68, 0.35)',
          background: 'rgba(239, 68, 68, 0.08)',
        }}
      >
        <input
          type="checkbox"
          checked={confirmed}
          onChange={e => setConfirmed(e.target.checked)}
          style={{ marginTop: 3, flexShrink: 0 }}
        />
        <span>متوجه هستم و تایید می‌کنم همه داده‌ها و تنظیمات این مرورگر پاک شوند.</span>
      </label>
      <div className="ym-act" style={{ marginTop: 14 }}>
        <button
          type="submit"
          className="danger"
          disabled={!confirmed || busy}
          style={{ opacity: !confirmed || busy ? 0.55 : 1 }}
        >
          {busy ? '⏳ در حال پاکسازی...' : '🗑️ بله، ریست فکتوری کامل'}
        </button>
        <button type="button" className="outline" disabled={busy} onClick={closeModal}>
          انصراف
        </button>
      </div>
    </form>
  );
};
