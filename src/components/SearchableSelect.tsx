import React, { useEffect, useMemo, useRef, useState } from 'react';
import { normSearchText } from '../core/utils';

export interface SelectOptionItem {
  value: string;
  label: string;
  color?: string;
  icon?: string;
  count?: number;
}

interface SearchableSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOptionItem[];
  placeholder?: string;
  ariaLabel?: string;
  mode?: 'default' | 'channel';
  up?: boolean;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  id,
  value,
  onChange,
  options,
  placeholder = 'جستجو...',
  ariaLabel,
  mode = 'default',
  up = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedOpt = useMemo(
    () => options.find(o => o.value === value) || options[0],
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = normSearchText(query);
    if (!q) return options;
    return options.filter(o => normSearchText(o.label).includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const timer = setTimeout(() => inputRef.current?.focus(), 10);
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div
      ref={wrapRef}
      id={id}
      className={`cdd ${open ? 'open' : ''} ${up ? 'up' : ''}`}
      data-value={value}
    >
      <button
        type="button"
        className="cdd-btn"
        aria-label={ariaLabel || selectedOpt?.label || placeholder}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={e => {
          e.stopPropagation();
          setOpen(o => !o);
        }}
      >
        {selectedOpt?.color && selectedOpt.value !== 'all' ? (
          <span className="cdd-dot" style={{ background: selectedOpt.color }} />
        ) : mode === 'channel' && selectedOpt?.value !== 'all' ? (
          <span aria-hidden="true">📺</span>
        ) : null}
        {selectedOpt?.icon && <span aria-hidden="true">{selectedOpt.icon}</span>}
        <span className="cdd-lbl">{selectedOpt?.label || placeholder}</span>
        {selectedOpt?.count !== undefined && (
          <span className="cdd-cnt">{selectedOpt.count}</span>
        )}
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="cdd-pop" role="listbox" onClick={e => e.stopPropagation()}>
          <input
            ref={inputRef}
            type="search"
            className="cdd-q"
            placeholder="جستجو..."
            aria-label="جستجو در فهرست"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <div className="cdd-list">
            {filtered.length === 0 ? (
              <div style={{ padding: 10, opacity: 0.65, fontSize: 12.5 }}>موردی پیدا نشد</div>
            ) : (
              filtered.map(opt => {
                const isSel = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSel}
                    className={`cdd-it ${isSel ? 'sel' : ''}`}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                  >
                    {opt.color && opt.value !== 'all' ? (
                      <span className="cdd-dot" style={{ background: opt.color }} />
                    ) : mode === 'channel' && opt.value !== 'all' ? (
                      <span aria-hidden="true">📺</span>
                    ) : null}
                    {opt.icon && <span aria-hidden="true">{opt.icon}</span>}
                    <span className="cdd-lbl">{opt.label}</span>
                    {opt.count !== undefined && (
                      <span className="cdd-cnt">{opt.count}</span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
