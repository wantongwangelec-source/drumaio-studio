import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { Kbd, usePortalContainer } from "../ui";

function computeMenuPos(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportW: number,
  viewportH: number,
  pad = 8,
): { left: number; top: number } {
  const maxLeft = Math.max(pad, viewportW - width - pad);
  const maxTop = Math.max(pad, viewportH - height - pad);
  const preferredLeft =
    x + width + pad <= viewportW ? x : x - width >= pad ? x - width : maxLeft;
  const preferredTop =
    y + height + pad <= viewportH ? y : y - height >= pad ? y - height : maxTop;
  return {
    left: Math.min(Math.max(pad, preferredLeft), maxLeft),
    top: Math.min(Math.max(pad, preferredTop), maxTop),
  };
}

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  onSelect?: () => void;
}

export interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, items, onClose }) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const portalContainer = usePortalContainer();
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });

  const enabledIndices = useMemo(
    () =>
      items
        .map((item, idx) => (!item.divider && !item.disabled ? idx : -1))
        .filter((idx) => idx >= 0),
    [items],
  );

  useEffect(() => {
    setActiveIdx(-1);
  }, [x, y, items]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || typeof window === "undefined") return;
    const reposition = () => {
      const rect = el.getBoundingClientRect();
      const docW = document.documentElement?.clientWidth || 0;
      const docH = document.documentElement?.clientHeight || 0;
      const viewportW = docW > 0 ? Math.min(window.innerWidth, docW) : window.innerWidth;
      const viewportH = docH > 0 ? Math.min(window.innerHeight, docH) : window.innerHeight;
      setPos(computeMenuPos(x, y, rect.width, rect.height, viewportW, viewportH, 8));
    };
    reposition();
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    menuRef.current?.focus();
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("resize", reposition);
      opener?.focus?.();
    };
  }, [x, y, items]);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      onClose();
    };
    const onBlur = () => onClose();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === "Tab") {
        onClose();
        return;
      }
      if (enabledIndices.length === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx((prev) => {
          const curPos = enabledIndices.indexOf(prev);
          return enabledIndices[(curPos + 1) % enabledIndices.length];
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx((prev) => {
          const curPos = enabledIndices.indexOf(prev);
          if (curPos <= 0) return enabledIndices[enabledIndices.length - 1];
          return enabledIndices[curPos - 1];
        });
      } else if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx(enabledIndices[0]);
      } else if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        setActiveIdx(enabledIndices[enabledIndices.length - 1]);
      } else if (e.key === "Enter" || e.key === " ") {
        const chosen = activeIdx >= 0 ? items[activeIdx] : null;
        if (chosen && !chosen.divider && !chosen.disabled) {
          e.preventDefault();
          e.stopPropagation();
          chosen.onSelect?.();
          onClose();
        }
      }
    };

    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [activeIdx, enabledIndices, items, onClose]);

  const menuElement = (
    <div
      ref={menuRef}
      className="wb-context-menu"
      role="menu"
      tabIndex={-1}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, idx) =>
        item.divider ? (
          <div key={item.id || `div-${idx}`} className="wb-context-divider" role="separator" />
        ) : (
          <button
            key={item.id}
            type="button"
            role={item.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
            disabled={item.disabled}
            aria-checked={item.checked !== undefined ? Boolean(item.checked) : undefined}
            className={[
              "wb-context-item",
              activeIdx === idx ? "active" : "",
              item.danger ? "danger" : "",
              item.checked ? "checked" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onMouseEnter={() => {
              if (!item.disabled) setActiveIdx(idx);
            }}
            onClick={() => {
              if (item.disabled) return;
              item.onSelect?.();
              onClose();
            }}
          >
            <span className="wb-context-check" aria-hidden="true">
              {item.checked ? <Check size={12} strokeWidth={2.4} /> : null}
            </span>
            <span className="wb-context-label">{item.label}</span>
            {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
          </button>
        ),
      )}
    </div>
  );

  return portalContainer ? createPortal(menuElement, portalContainer) : menuElement;
};
