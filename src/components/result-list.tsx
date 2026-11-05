import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import * as virtual from '@tanstack/react-virtual';
import { ResultRow } from '@/components/result-row';
import { useRows } from '@/hooks/use-rows';

/** Row height in px (UI-SPEC: fixed 128px so the virtualizer never measures). */
const ROW_HEIGHT = 128;
/** Height of the sticky search block, so a scrolled-to row clears it. */
const STICKY_BLOCK = 116;

export interface ResultListHandle {
  scrollToIndex(index: number, options?: { align?: 'auto' | 'start' | 'center' | 'end' }): void;
}

export interface ResultListProps {
  ids: string[];
  /** Matched terms for highlighting; an empty set in browse mode. */
  terms: Set<string>;
  /** Ids shown with the "Similar in meaning" Badge (in the meaning results, not the keyword results). */
  meaningOnly?: ReadonlySet<string>;
  selectedIndex: number;
  /** The listbox id; row ids are derived from it (`{listId}-option-{index}`). */
  listId: string;
  ref?: Ref<ResultListHandle>;
}

const NO_IDS: ReadonlySet<string> = new Set();

export function optionId(listId: string, index: number): string {
  return `${listId}-option-${index}`;
}

/**
 * The virtualized listbox: only the visible rows (plus overscan) are in the DOM, and their data is
 * bulkGet from Dexie in blocks as they scroll into view (D-08, D-12).
 */
export function ResultList({ ids, terms, meaningOnly = NO_IDS, selectedIndex, listId, ref }: ResultListProps) {
  const rows = useRows(ids);
  const [now] = useState(() => Date.now());
  const [scrollMargin, setScrollMargin] = useState(0);

  // The list's distance from the top of the document (the header above it scrolls away).
  const measure = useCallback((element: HTMLDivElement | null) => {
    if (element) setScrollMargin(element.getBoundingClientRect().top + window.scrollY);
  }, []);

  const virtualizer = virtual.useWindowVirtualizer({
    count: ids.length,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    scrollMargin,
    scrollPaddingStart: STICKY_BLOCK,
  });

  useImperativeHandle(
    ref,
    () => ({
      scrollToIndex: (index, options) => virtualizer.scrollToIndex(index, options),
    }),
    [virtualizer],
  );

  // Items arriving from a background sync must not move what the user is looking at: when the id list
  // changes while the page is scrolled, keep the row under the sticky block where it was.
  const previousIds = useRef(ids);
  useLayoutEffect(() => {
    const before = previousIds.current;
    previousIds.current = ids;
    if (before === ids || window.scrollY <= 0) return;
    const anchorIndex = Math.max(0, Math.floor((window.scrollY + STICKY_BLOCK - scrollMargin) / ROW_HEIGHT));
    const anchorId = before[anchorIndex];
    if (anchorId === undefined) return;
    const now = ids.indexOf(anchorId);
    if (now >= 0 && now !== anchorIndex) window.scrollBy({ top: (now - anchorIndex) * ROW_HEIGHT });
  }, [ids, scrollMargin]);

  const virtualItems = virtualizer.getVirtualItems();
  const first = virtualItems[0]?.index ?? 0;
  const last = virtualItems[virtualItems.length - 1]?.index ?? -1;
  const { ensure } = rows;
  useEffect(() => {
    if (last >= first) ensure(first, last);
  }, [first, last, ensure]);

  return (
    <div
      ref={measure}
      id={listId}
      role="listbox"
      aria-label="Results"
      // The total height is the one value the virtualizer owns; this file is the only one allowed a style prop.
      style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
    >
      {virtualItems.map((virtualRow) => {
        const id = ids[virtualRow.index]!;
        const item = rows.get(id);
        return (
          <div
            key={virtualRow.key}
            role="presentation"
            data-index={virtualRow.index}
            className="absolute top-0 left-0 w-full"
            // Absolute offset from the virtualizer: the only inline style in the app (lint-exempt file).
            style={{ height: ROW_HEIGHT, transform: `translateY(${virtualRow.start - scrollMargin}px)` }}
          >
            <ResultRow
              item={item}
              loading={item === undefined}
              withMedia={virtualRow.index % 2 === 1}
              terms={terms}
              meaningOnly={meaningOnly.has(id)}
              selected={virtualRow.index === selectedIndex}
              id={optionId(listId, virtualRow.index)}
              posInSet={virtualRow.index + 1}
              setSize={ids.length}
              now={now}
            />
          </div>
        );
      })}
    </div>
  );
}
