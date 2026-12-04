"use client";

import { useEffect, useState } from "react";

export type SortDirection = "newest-first" | "oldest-first";

export type SortPreferences = {
  displayOrder: SortDirection;
  printOrder: SortDirection;
};

const STORAGE_KEY = "qithara.sortPreferences.v1";
const CHANGE_EVENT = "qithara:sort-preferences-changed";

export const DEFAULT_SORT_PREFERENCES: SortPreferences = {
  displayOrder: "newest-first",
  printOrder: "oldest-first",
};

function isSortDirection(value: unknown): value is SortDirection {
  return value === "newest-first" || value === "oldest-first";
}

export function readSortPreferences(): SortPreferences {
  if (typeof window === "undefined") return DEFAULT_SORT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SORT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<SortPreferences>;
    return {
      displayOrder: isSortDirection(parsed.displayOrder)
        ? parsed.displayOrder
        : DEFAULT_SORT_PREFERENCES.displayOrder,
      printOrder: isSortDirection(parsed.printOrder)
        ? parsed.printOrder
        : DEFAULT_SORT_PREFERENCES.printOrder,
    };
  } catch {
    return DEFAULT_SORT_PREFERENCES;
  }
}

export function applySortPreferencesToBody(prefs: SortPreferences) {
  if (typeof document === "undefined") return;
  document.body.dataset.displayOrder = prefs.displayOrder;
  document.body.dataset.printOrder = prefs.printOrder;
}

export function writeSortPreferences(next: SortPreferences) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // تجاهل أخطاء التخزين المحلي في التصفح الخاص.
  }
  applySortPreferencesToBody(next);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
}

export function useSortPreferences(): [
  SortPreferences,
  (next: SortPreferences) => void,
] {
  const [prefs, setPrefs] = useState<SortPreferences>(DEFAULT_SORT_PREFERENCES);

  useEffect(() => {
    const initial = readSortPreferences();
    setPrefs(initial);
    applySortPreferencesToBody(initial);

    const onChange = (event: Event) => {
      const custom = event as CustomEvent<SortPreferences>;
      if (custom.detail) {
        setPrefs(custom.detail);
      } else {
        setPrefs(readSortPreferences());
      }
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => window.removeEventListener(CHANGE_EVENT, onChange);
  }, []);

  return [
    prefs,
    (next: SortPreferences) => {
      setPrefs(next);
      writeSortPreferences(next);
    },
  ];
}

/**
 * يرتب مصفوفة زمنية حسب اتجاه العرض المطلوب مع الحفاظ على ثبات العناصر
 * المتساوية في المفتاح.
 */
export function sortByDateKey<T>(
  items: readonly T[],
  direction: SortDirection,
  getDateKey: (item: T) => string,
  getTieKey?: (item: T) => string | number,
): T[] {
  const sign = direction === "newest-first" ? -1 : 1;
  return [...items].sort((left, right) => {
    const leftKey = getDateKey(left) || "";
    const rightKey = getDateKey(right) || "";
    if (leftKey !== rightKey) {
      if (!leftKey) return 1;
      if (!rightKey) return -1;
      return leftKey.localeCompare(rightKey) * sign;
    }
    if (getTieKey) {
      const a = getTieKey(left);
      const b = getTieKey(right);
      if (typeof a === "number" && typeof b === "number") {
        return (a - b) * sign;
      }
      return String(a).localeCompare(String(b), "ar") * sign;
    }
    return 0;
  });
}
