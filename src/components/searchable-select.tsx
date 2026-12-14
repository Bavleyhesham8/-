"use client";

import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";

type ParsedOption = {
  value: string;
  label: string;
  disabled: boolean;
};

type PopoverPosition = {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
};

type SearchableSelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  /** نص حقل البحث داخل قائمة الاختيار. */
  searchPlaceholder?: string;
};

/** يستخرج النص الظاهر من محتوى خيار مكوّن من نصوص وعناصر. */
function extractText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
}

function parseOptions(children: ReactNode): ParsedOption[] {
  const parsed: ParsedOption[] = [];

  const visit = (nodes: ReactNode) => {
    Children.forEach(nodes, (node) => {
      if (!isValidElement<{ value?: unknown; disabled?: boolean; children?: ReactNode }>(node)) {
        return;
      }
      if (node.type === "option") {
        const rawLabel = extractText(node.props.children);
        const label = rawLabel.replace(/\s+/g, " ").trim();
        const value =
          node.props.value === undefined ? label : String(node.props.value);
        parsed.push({
          value,
          label: label || value,
          disabled: Boolean(node.props.disabled),
        });
      } else if (node.type === "optgroup") {
        visit(node.props.children);
      }
    });
  };

  visit(children);
  return parsed;
}

/** يوحّد الحروف العربية (الهمزات والتشكيل) والأرقام لتسهيل البحث. */
export function normalizeSelectSearchText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[\u0660-\u0669]/g, (digit) =>
      String(digit.charCodeAt(0) - 0x0660),
    )
    .replace(/[\u06F0-\u06F9]/g, (digit) =>
      String(digit.charCodeAt(0) - 0x06f0),
    )
    .toLocaleLowerCase("ar");
}

function computePosition(element: HTMLSelectElement): PopoverPosition {
  const rect = element.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(Math.max(rect.width, 260), viewportWidth - 16);
  const direction = window.getComputedStyle(element).direction;
  const preferredLeft =
    direction === "rtl" ? rect.right - width : rect.left;
  const left = Math.min(
    Math.max(8, preferredLeft),
    Math.max(8, viewportWidth - width - 8),
  );

  const spaceBelow = viewportHeight - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const openUp = spaceBelow < 240 && spaceAbove > spaceBelow;
  const maxHeight = Math.max(140, Math.min(360, openUp ? spaceAbove : spaceBelow));

  return openUp
    ? {
        left,
        width,
        maxHeight,
        bottom: viewportHeight - rect.top + 6,
      }
    : {
        left,
        width,
        maxHeight,
        top: rect.bottom + 6,
      };
}

/**
 * قائمة اختيار بنفس سلوك <select> لكن مع حقل بحث فوري، حتى يكتب المستخدم
 * جزءًا من اسم الصنف أو النزيل أو الموظف بدل التمرير داخل قائمة طويلة.
 * تبقى عنصر <select> الأصلي في النموذج، فيظل التحقق المطلوب (required)
 * ويعمل كل كود onChange الحالي دون تغيير.
 */
export default function SearchableSelect({
  children,
  className,
  disabled,
  multiple,
  searchPlaceholder = "اكتب للبحث في الخيارات...",
  onKeyDown,
  onPointerDown,
  onClick,
  ...rest
}: SearchableSelectProps) {
  const selectRef = useRef<HTMLSelectElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedValue, setSelectedValue] = useState("");
  const [position, setPosition] = useState<PopoverPosition | null>(null);

  const options = useMemo(() => parseOptions(children), [children]);
  // قوائم الخيارين فقط تُعرض بدون حقل بحث؛ ما زاد عليها يقبل الكتابة للتصفية.
  const showSearch = options.length > 2;

  const filteredOptions = useMemo(() => {
    const tokens = normalizeSelectSearchText(query.trim())
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) return options;
    return options.filter((option) => {
      const haystack = normalizeSelectSearchText(option.label);
      return tokens.every((token) => haystack.includes(token));
    });
  }, [options, query]);

  function openList() {
    const select = selectRef.current;
    if (!select || select.disabled || select.multiple) return;

    const selectedIndex = options.findIndex(
      (option) => option.value === select.value,
    );
    setSelectedValue(select.value);
    setQuery("");
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setPosition(computePosition(select));
    setOpen(true);
  }

  function closeList(refocus = true) {
    setOpen(false);
    setPosition(null);
    if (refocus) selectRef.current?.focus({ preventScroll: true });
  }

  function commitValue(value: string) {
    const select = selectRef.current;
    if (!select) return;

    // نغيّر القيمة عبر setter الأصلي ثم نطلق حدث change متصاعدًا، فيصل الحدث
    // إلى معالج onChange الموجود في React بنفس سلوك اختيار المستخدم اليدوي.
    const setter = Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      "value",
    )?.set;
    if (setter) setter.call(select, value);
    else select.value = value;

    select.dispatchEvent(new Event("change", { bubbles: true }));
    setSelectedValue(value);
    closeList();
  }

  function handleSelectPointerDown(event: ReactPointerEvent<HTMLSelectElement>) {
    onPointerDown?.(event);
    if (event.defaultPrevented || disabled || multiple) return;
    event.preventDefault();
    if (open) closeList(false);
    else openList();
  }

  function handleSelectKeyDown(event: KeyboardEvent<HTMLSelectElement>) {
    onKeyDown?.(event);
    if (event.defaultPrevented || disabled || multiple || open) return;
    if (
      event.key === "Enter" ||
      event.key === " " ||
      event.key === "ArrowDown" ||
      event.key === "ArrowUp"
    ) {
      event.preventDefault();
      openList();
    }
  }

  // يتابع موضع القائمة عند التمرير أو تغيير حجم النافذة، ويغلقها عند النقر خارجها.
  useEffect(() => {
    if (!open) return;

    const reposition = () => {
      const select = selectRef.current;
      if (!select) return;
      setPosition(computePosition(select));
    };

    const handleOutsidePointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (selectRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
      setPosition(null);
    };

    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    document.addEventListener("pointerdown", handleOutsidePointerDown, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      document.removeEventListener(
        "pointerdown",
        handleOutsidePointerDown,
        true,
      );
    };
  }, [open]);

  // يضع المؤشر مباشرة في حقل البحث حتى يبدأ المستخدم الكتابة فورًا.
  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      if (showSearch) searchRef.current?.focus();
      else listRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, showSearch]);

  // يبقي الخيار النشط مرئيًا أثناء التنقل بالأسهم.
  useEffect(() => {
    if (!open) return;
    const active = popoverRef.current?.querySelector<HTMLElement>(
      '[data-active="true"]',
    );
    active?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  function handlePopoverKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filteredOptions.length === 0) return;
      setActiveIndex((current) => (current + 1) % filteredOptions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filteredOptions.length === 0) return;
      setActiveIndex(
        (current) => (current - 1 + filteredOptions.length) % filteredOptions.length,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = filteredOptions[activeIndex];
      if (option && !option.disabled) commitValue(option.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeList();
    } else if (event.key === "Tab") {
      setOpen(false);
      setPosition(null);
    }
  }

  function handleQueryChange(nextQuery: string) {
    setQuery(nextQuery);
    setActiveIndex(0);
  }

  const popoverStyle: CSSProperties | null = position
    ? {
        left: position.left,
        width: position.width,
        maxHeight: position.maxHeight,
        ...(position.top !== undefined ? { top: position.top } : {}),
        ...(position.bottom !== undefined ? { bottom: position.bottom } : {}),
      }
    : null;

  return (
    <>
      <select
        {...rest}
        ref={selectRef}
        className={className}
        disabled={disabled}
        multiple={multiple}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        data-searchable-select="true"
        onPointerDown={handleSelectPointerDown}
        onMouseDown={(event) => {
          // يمنع قائمة المتصفح الأصلية في كل الحالات، حتى لو لم يلغِ
          // المتصفح حدث mousedown تلقائيًا بعد إلغاء pointerdown.
          if (!disabled && !multiple) event.preventDefault();
        }}
        onKeyDown={handleSelectKeyDown}
        onClick={(event) => {
          onClick?.(event);
          // نقرات المؤشر يعالجها pointerdown أعلاه؛ هذا المسار للنقرات
          // المولّدة من لوحة المفاتيح أو قارئ الشاشة (detail = 0).
          if (event.defaultPrevented || open || multiple) return;
          if (event.detail === 0) openList();
        }}
      >
        {children}
      </select>

      {open && position && popoverStyle && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={popoverRef}
              className="searchable-select-popover no-print"
              style={popoverStyle}
              onKeyDown={handlePopoverKeyDown}
            >
              {showSearch && (
                <div className="searchable-select-search">
                  <input
                    ref={searchRef}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={query}
                    placeholder={searchPlaceholder}
                    aria-label={searchPlaceholder}
                    onChange={(event) => handleQueryChange(event.target.value)}
                  />
                </div>
              )}

              <div
                ref={listRef}
                id={listId}
                className="searchable-select-list"
                role="listbox"
                tabIndex={-1}
                aria-label="الخيارات"
              >
                {filteredOptions.length === 0 && (
                  <p className="searchable-select-empty">
                    لا توجد نتائج مطابقة لما كتبت
                  </p>
                )}

                {filteredOptions.map((option, index) => {
                  const isSelected = option.value === selectedValue;
                  const isActive = index === activeIndex;
                  return (
                    <button
                      key={`${index}-${option.value}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={option.disabled}
                      className="searchable-select-option"
                      data-active={isActive ? "true" : "false"}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseMove={() => {
                        if (index !== activeIndex) setActiveIndex(index);
                      }}
                      onClick={() => commitValue(option.value)}
                    >
                      <span>{option.label}</span>
                      {isSelected && (
                        <span className="searchable-select-check" aria-hidden="true">
                          ✓
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
