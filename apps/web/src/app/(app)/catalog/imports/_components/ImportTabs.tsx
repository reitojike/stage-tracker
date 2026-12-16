"use client";

import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "cn";

export type ImportTabKey = "review" | "sources";

export interface ImportTabsProps {
  /** Candidates listed on the review tab; `null` when the queue was not read. */
  readonly reviewCount: number | null;
  /** Sources whose latest run failed. */
  readonly failedSourceCount: number;
  readonly reviewPanel: ReactNode;
  readonly sourcesPanel: ReactNode;
  readonly initialTab?: ImportTabKey;
}

const TAB_ORDER: readonly ImportTabKey[] = ["review", "sources"];

/**
 * The two tabs of the official import screen. Both panels stay mounted (the
 * inactive one is `hidden`) so a running manual fetch keeps polling while the
 * other tab is shown.
 */
export function ImportTabs({
  reviewCount,
  failedSourceCount,
  reviewPanel,
  sourcesPanel,
  initialTab = "review",
}: ImportTabsProps) {
  const baseId = useId();
  const [selected, setSelected] = useState<ImportTabKey>(initialTab);
  const tabRefs = useRef<Record<ImportTabKey, HTMLButtonElement | null>>({
    review: null,
    sources: null,
  });

  const tabId = (key: ImportTabKey) => `${baseId}-tab-${key}`;
  const panelId = (key: ImportTabKey) => `${baseId}-panel-${key}`;

  function select(key: ImportTabKey) {
    setSelected(key);
    tabRefs.current[key]?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = TAB_ORDER.indexOf(selected);
    let next: ImportTabKey | undefined;
    if (event.key === "ArrowRight") {
      next = TAB_ORDER[(index + 1) % TAB_ORDER.length];
    } else if (event.key === "ArrowLeft") {
      next = TAB_ORDER[(index - 1 + TAB_ORDER.length) % TAB_ORDER.length];
    } else if (event.key === "Home") {
      next = TAB_ORDER[0];
    } else if (event.key === "End") {
      next = TAB_ORDER[TAB_ORDER.length - 1];
    }
    if (next === undefined) return;
    event.preventDefault();
    select(next);
  }

  function tab(key: ImportTabKey, label: string, suffix: ReactNode) {
    const isSelected = selected === key;
    return (
      <button
        ref={(node) => {
          tabRefs.current[key] = node;
        }}
        id={tabId(key)}
        type="button"
        role="tab"
        aria-selected={isSelected}
        aria-controls={panelId(key)}
        tabIndex={isSelected ? 0 : -1}
        onClick={() => select(key)}
        onKeyDown={onKeyDown}
        className={cn(
          "min-h-[44px] border-0 bg-transparent text-[14px] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          isSelected
            ? "font-bold text-foreground shadow-[inset_0_-3px_0_var(--primary)]"
            : "text-muted-foreground",
        )}
      >
        {label}
        {suffix}
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-compact">
      <div
        role="tablist"
        aria-label="表示の切り替え"
        className="grid grid-cols-2 border-b border-border"
      >
        {tab(
          "review",
          "確認待ち",
          reviewCount === null ? null : (
            <>
              {" "}
              <span className="font-bold">{reviewCount}</span>
            </>
          ),
        )}
        {tab(
          "sources",
          "取得の状況",
          failedSourceCount === 0 ? null : (
            <>
              {" "}
              <span className="font-bold text-destructive">
                失敗 {failedSourceCount}
              </span>
            </>
          ),
        )}
      </div>
      {TAB_ORDER.map((key) => (
        <div
          key={key}
          id={panelId(key)}
          role="tabpanel"
          aria-labelledby={tabId(key)}
          hidden={selected !== key}
          className="flex flex-col"
        >
          {key === "review" ? reviewPanel : sourcesPanel}
        </div>
      ))}
    </div>
  );
}
