import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Compass, Sparkles, X } from "lucide-react";
import { tPair, tr, type Lang } from "../i18n";
import { Badge, Button, Kbd, usePortalContainer } from "../ui";
import type { OnboardingStepDef } from "../onboarding/steps";

export interface OnboardingTourProps {
  open: boolean;
  lang: Lang;
  steps: OnboardingStepDef[];
  stepIndex: number;
  isDemoScore?: boolean;
  onStepChange: (nextIndex: number) => void;
  onSkip: () => void;
  onFinish: () => void;
}

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

const SPOTLIGHT_PAD = 6;
const CARD_WIDTH = 432;
const CARD_EST_HEIGHT = 360;
const VIEWPORT_MARGIN = 14;

function resolveTargetElement(step: OnboardingStepDef): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const primary = document.querySelector<HTMLElement>(step.selector);
  if (primary) {
    const r = primary.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return primary;
  }
  if (step.fallbackSelector) {
    const fb = document.querySelector<HTMLElement>(step.fallbackSelector);
    if (fb) {
      const r = fb.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return fb;
    }
  }
  return primary || (step.fallbackSelector ? document.querySelector<HTMLElement>(step.fallbackSelector) : null);
}

function computeCardPosition(
  rect: RectBox | null,
  preferred: OnboardingStepDef["placement"] = "bottom",
  cardW: number,
  cardH: number,
): { top: number; left: number; centered: boolean } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const safeW = Math.min(cardW, Math.max(280, vw - VIEWPORT_MARGIN * 2));
  const safeH = Math.min(cardH, Math.max(200, vh - VIEWPORT_MARGIN * 2));

  if (!rect || (rect.width <= 0 && rect.height <= 0)) {
    return {
      left: Math.max(VIEWPORT_MARGIN, Math.round((vw - safeW) / 2)),
      top: Math.max(VIEWPORT_MARGIN, Math.round((vh - safeH) / 2)),
      centered: true,
    };
  }

  const gap = 14;
  const padRect = {
    top: Math.max(0, rect.top - SPOTLIGHT_PAD),
    left: Math.max(0, rect.left - SPOTLIGHT_PAD),
    right: Math.min(vw, rect.left + rect.width + SPOTLIGHT_PAD),
    bottom: Math.min(vh, rect.top + rect.height + SPOTLIGHT_PAD),
  };

  const candidates: Array<{ side: "bottom" | "top" | "right" | "left"; left: number; top: number; fits: boolean }> = [
    {
      side: "bottom",
      left: padRect.left,
      top: padRect.bottom + gap,
      fits: padRect.bottom + gap + safeH + VIEWPORT_MARGIN <= vh,
    },
    {
      side: "top",
      left: padRect.left,
      top: padRect.top - gap - safeH,
      fits: padRect.top - gap - safeH >= VIEWPORT_MARGIN,
    },
    {
      side: "right",
      left: padRect.right + gap,
      top: padRect.top,
      fits: padRect.right + gap + safeW + VIEWPORT_MARGIN <= vw,
    },
    {
      side: "left",
      left: padRect.left - gap - safeW,
      top: padRect.top,
      fits: padRect.left - gap - safeW >= VIEWPORT_MARGIN,
    },
  ];

  // Prioritize preferred placement, then any fitting side, then fall back to clamped bottom/right.
  const ordered = [
    ...candidates.filter((c) => c.side === preferred),
    ...candidates.filter((c) => c.side !== preferred),
  ];
  const chosen = ordered.find((c) => c.fits) || ordered[0];

  const clampedLeft = Math.max(VIEWPORT_MARGIN, Math.min(vw - safeW - VIEWPORT_MARGIN, Math.round(chosen.left)));
  const clampedTop = Math.max(VIEWPORT_MARGIN, Math.min(vh - safeH - VIEWPORT_MARGIN, Math.round(chosen.top)));
  return { left: clampedLeft, top: clampedTop, centered: false };
}

export const OnboardingTour: React.FC<OnboardingTourProps> = ({
  open,
  lang,
  steps,
  stepIndex,
  isDemoScore = false,
  onStepChange,
  onSkip,
  onFinish,
}) => {
  const portalContainer = usePortalContainer();
  const cardRef = useRef<HTMLDivElement>(null);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [cardSize, setCardSize] = useState<{ w: number; h: number }>({ w: CARD_WIDTH, h: CARD_EST_HEIGHT });
  const [tocOpen, setTocOpen] = useState(false);

  const clampedIdx = Math.max(0, Math.min(steps.length - 1, stepIndex));
  const step = steps[clampedIdx];
  const isFirst = clampedIdx === 0;
  const isLast = clampedIdx === steps.length - 1;

  useEffect(() => {
    setTocOpen(false);
  }, [clampedIdx, open]);

  const measureTarget = useCallback(() => {
    if (!open || !step) return;
    const el = resolveTargetElement(step);
    if (!el) {
      setTargetRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      setTargetRect(null);
      return;
    }
    setTargetRect({
      top: Math.round(r.top),
      left: Math.round(r.left),
      width: Math.round(r.width),
      height: Math.round(r.height),
    });
  }, [open, step]);

  // Scroll the target into view cleanly when switching steps, then re-measure after layout settles.
  useEffect(() => {
    if (!open || !step) return;
    const el = resolveTargetElement(step);
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    measureTarget();
    const raf = window.requestAnimationFrame(measureTarget);
    const timer = window.setTimeout(measureTarget, 120);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [measureTarget, open, step]);

  useEffect(() => {
    if (!open || !step) return;
    const onUpdate = () => measureTarget();
    window.addEventListener("resize", onUpdate);
    window.addEventListener("scroll", onUpdate, true);
    let ro: ResizeObserver | undefined;
    const el = resolveTargetElement(step);
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(onUpdate);
      ro.observe(el);
    }
    return () => {
      window.removeEventListener("resize", onUpdate);
      window.removeEventListener("scroll", onUpdate, true);
      ro?.disconnect();
    };
  }, [measureTarget, open, step]);

  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setCardSize((prev) =>
        Math.abs(prev.w - rect.width) > 2 || Math.abs(prev.h - rect.height) > 2
          ? { w: Math.round(rect.width), h: Math.round(rect.height) }
          : prev,
      );
    }
  }, [open, clampedIdx, lang]);

  if (!open || !step) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const hasCutout = Boolean(targetRect && targetRect.width > 0 && targetRect.height > 0);
  const cutTop = hasCutout ? Math.max(0, targetRect!.top - SPOTLIGHT_PAD) : 0;
  const cutLeft = hasCutout ? Math.max(0, targetRect!.left - SPOTLIGHT_PAD) : 0;
  const cutRight = hasCutout ? Math.min(vw, targetRect!.left + targetRect!.width + SPOTLIGHT_PAD) : 0;
  const cutBottom = hasCutout ? Math.min(vh, targetRect!.top + targetRect!.height + SPOTLIGHT_PAD) : 0;

  const pos = computeCardPosition(hasCutout ? targetRect : null, step.placement, cardSize.w, cardSize.h);
  const regionLabel = tr(lang, "guidedTour");

  const content = (
    <div className="wb-onboarding-layer no-print" data-step-id={step.id}>
      {hasCutout ? (
        <>
          {/* 4-panel spotlight scrim leaves the highlighted target interactive */}
          <div className="wb-onboarding-scrim" style={{ top: 0, left: 0, right: 0, height: cutTop }} />
          <div className="wb-onboarding-scrim" style={{ top: cutBottom, left: 0, right: 0, bottom: 0 }} />
          <div
            className="wb-onboarding-scrim"
            style={{ top: cutTop, left: 0, width: cutLeft, height: Math.max(0, cutBottom - cutTop) }}
          />
          <div
            className="wb-onboarding-scrim"
            style={{ top: cutTop, left: cutRight, right: 0, height: Math.max(0, cutBottom - cutTop) }}
          />
          <div
            className="wb-onboarding-highlight"
            aria-hidden="true"
            style={{
              top: cutTop,
              left: cutLeft,
              width: Math.max(0, cutRight - cutLeft),
              height: Math.max(0, cutBottom - cutTop),
            }}
          />
        </>
      ) : (
        <div className="wb-onboarding-scrim is-full" />
      )}

      <section
        ref={cardRef}
        id="onboardingTour"
        role="region"
        aria-label={regionLabel}
        aria-live="polite"
        className={`wb-onboarding-card ${pos.centered ? "is-centered" : ""}`}
        style={{ top: pos.top, left: pos.left }}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape" && tocOpen) {
            e.preventDefault();
            e.stopPropagation();
            setTocOpen(false);
            return;
          }
          if (e.key === "ArrowRight") {
            e.preventDefault();
            if (isLast) onFinish();
            else onStepChange(clampedIdx + 1);
          } else if (e.key === "ArrowLeft" && !isFirst) {
            e.preventDefault();
            onStepChange(clampedIdx - 1);
          }
        }}
      >
        <div className="wb-onboarding-head">
          <div className="wb-onboarding-badge-row">
            <span className="wb-onboarding-icon" aria-hidden="true">
              <Compass size={14} />
            </span>
            <span className="wb-onboarding-kicker">{regionLabel}</span>
            <button
              id="onboardingTocToggle"
              type="button"
              className={`wb-onboarding-toc-btn ${tocOpen ? "is-open" : ""}`}
              aria-expanded={tocOpen}
              aria-controls="onboardingTocList"
              title={tPair(lang, "展开引导目录以快速跳转任意步骤", "Toggle step directory to jump to any topic")}
              onClick={() => setTocOpen((v) => !v)}
            >
              <span className="wb-onboarding-counter">
                {clampedIdx + 1} / {steps.length}
              </span>
              <ChevronDown size={11} aria-hidden="true" />
            </button>
            {step.category && (
              <Badge variant="primary">{tPair(lang, step.category.zh, step.category.en)}</Badge>
            )}
            {isDemoScore && (
              <Badge>{tPair(lang, "示例沙盒", "Demo Sandbox")}</Badge>
            )}
          </div>
          <Button
            id="onboardingCloseBtn"
            size="icon"
            variant="ghost"
            title={tPair(lang, "跳过并关闭", "Skip and close")}
            aria-label={tPair(lang, "跳过并关闭", "Skip and close")}
            onClick={onSkip}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </div>

        {tocOpen && (
          <nav
            id="onboardingTocList"
            className="wb-onboarding-toc-list"
            aria-label={tPair(lang, "引导目录", "Tour directory")}
          >
            {steps.map((s, idx) => {
              const active = idx === clampedIdx;
              const done = idx < clampedIdx;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`wb-onboarding-toc-item ${active ? "is-active" : done ? "is-done" : ""}`}
                  aria-current={active ? "step" : undefined}
                  onClick={() => {
                    setTocOpen(false);
                    onStepChange(idx);
                  }}
                >
                  <span className="wb-onboarding-toc-num">{idx + 1}</span>
                  <span className="wb-onboarding-toc-text">
                    {s.category ? `${tPair(lang, s.category.zh, s.category.en)} · ` : ""}
                    {tPair(lang, s.title.zh, s.title.en)}
                  </span>
                </button>
              );
            })}
          </nav>
        )}

        <div className="wb-onboarding-body">
          <h3 className="wb-onboarding-title">{tPair(lang, step.title.zh, step.title.en)}</h3>
          <p className="wb-onboarding-summary">{tPair(lang, step.summary.zh, step.summary.en)}</p>
          <ul className="wb-onboarding-list">
            {step.highlights.map((item, idx) => (
              <li key={idx}>
                {item.kbd && <Kbd>{item.kbd}</Kbd>}
                <span>{tPair(lang, item.text.zh, item.text.en)}</span>
              </li>
            ))}
          </ul>
          {step.tryHint && (
            <div className="wb-onboarding-try">
              <Sparkles size={13} aria-hidden="true" />
              <span>{tPair(lang, step.tryHint.zh, step.tryHint.en)}</span>
            </div>
          )}
        </div>

        <div className="wb-onboarding-progress" role="tablist" aria-label={tPair(lang, "教程步骤", "Tutorial steps")}>
          {steps.map((s, idx) => {
            const active = idx === clampedIdx;
            const done = idx < clampedIdx;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`${idx + 1}. ${tPair(lang, s.title.zh, s.title.en)}`}
                title={`${idx + 1}. ${tPair(lang, s.title.zh, s.title.en)}`}
                className={`wb-onboarding-dot ${active ? "is-active" : done ? "is-done" : ""}`}
                onClick={() => onStepChange(idx)}
              />
            );
          })}
        </div>

        <div className="wb-onboarding-foot">
          <Button id="onboardingSkipBtn" size="sm" variant="ghost" onClick={onSkip}>
            {tPair(lang, "跳过引导", "Skip")}
          </Button>
          <div className="wb-onboarding-nav">
            {!isFirst && (
              <Button id="onboardingPrevBtn" size="sm" onClick={() => onStepChange(clampedIdx - 1)}>
                <ArrowLeft size={13} aria-hidden="true" />
                {tPair(lang, "上一步", "Back")}
              </Button>
            )}
            <Button
              id="onboardingNextBtn"
              size="sm"
              variant="primary"
              onClick={isLast ? onFinish : () => onStepChange(clampedIdx + 1)}
            >
              {isLast ? (
                <>
                  <Check size={13} aria-hidden="true" />
                  {tPair(lang, "开始使用", "Get Started")}
                </>
              ) : (
                <>
                  {tPair(lang, "下一步", "Next")}
                  <ArrowRight size={13} aria-hidden="true" />
                </>
              )}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );

  if (portalContainer) {
    return createPortal(content, portalContainer);
  }
  return content;
};
