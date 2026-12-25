import React, { useEffect, useRef, useState } from 'react';

interface IncrementalGridProps<T> {
  items: T[];
  className: string;
  renderItem: (item: T, index: number) => React.ReactNode;
  keyExtractor: (item: T, index: number) => string;
  initialBatch?: number;
  stepBatch?: number;
}

export function IncrementalGrid<T>({
  items,
  className,
  renderItem,
  keyExtractor,
  initialBatch = 30,
  stepBatch = 36,
}: IncrementalGridProps<T>) {
  const [visibleCount, setVisibleCount] = useState(initialBatch);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVisibleCount(initialBatch);
  }, [items.length, initialBatch]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || visibleCount >= items.length) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setVisibleCount(c => Math.min(items.length, c + stepBatch));
        }
      },
      { rootMargin: '420px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [items.length, stepBatch, visibleCount]);

  const slice = items.slice(0, visibleCount);
  const remaining = items.length - slice.length;

  return (
    <>
      <div className={className}>
        {slice.map((item, idx) => (
          <React.Fragment key={keyExtractor(item, idx)}>
            {renderItem(item, idx)}
          </React.Fragment>
        ))}
      </div>
      {remaining > 0 && (
        <div ref={sentinelRef} className="load-more-wrap">
          <button
            type="button"
            className="outline"
            onClick={() => setVisibleCount(c => Math.min(items.length, c + stepBatch))}
          >
            نمایش بیشتر ({remaining} باقی‌مانده)
          </button>
        </div>
      )}
    </>
  );
}
