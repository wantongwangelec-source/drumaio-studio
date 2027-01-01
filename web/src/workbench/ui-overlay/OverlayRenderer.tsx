import React, { useEffect, useMemo, useRef } from "react";
import { evalBoolean, evaluateExpression } from "./expression";
import type { UINode, UISlotName, UIWidget, WorkspaceUISpec } from "./types";
import { isChinese, type Lang } from "../i18n";

const VALID_CSS_VAR_NAME = /^--[a-zA-Z0-9_-]+$/;
const UNSAFE_CSS_VALUE = /[;{}]|expression\s*\(|javascript:|url\s*\(/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Apply validated `--*` CSS custom properties onto documentElement and clear stale keys.
 */
export function applyOverlayThemeTokens(
  tokens: Record<string, string>,
  prevKeys: string[],
): string[] {
  if (typeof document === "undefined") return [];
  const rootStyle = document.documentElement.style;
  const nextKeys: string[] = [];
  const nextSet = new Set<string>();

  for (const [key, val] of Object.entries(tokens || {})) {
    if (!VALID_CSS_VAR_NAME.test(key)) continue;
    if (typeof val !== "string" || val.trim() === "" || UNSAFE_CSS_VALUE.test(val)) continue;
    rootStyle.setProperty(key, val);
    nextKeys.push(key);
    nextSet.add(key);
  }

  for (const oldKey of prevKeys) {
    if (VALID_CSS_VAR_NAME.test(oldKey) && !nextSet.has(oldKey)) {
      rootStyle.removeProperty(oldKey);
    }
  }

  return nextKeys;
}

/**
 * Remove all previously applied overlay CSS custom properties.
 */
export function clearOverlayThemeTokens(keys: string[]): void {
  if (typeof document === "undefined") return;
  const rootStyle = document.documentElement.style;
  for (const key of keys) {
    if (VALID_CSS_VAR_NAME.test(key)) {
      rootStyle.removeProperty(key);
    }
  }
}

export interface OverlayErrorBoundaryProps {
  children: React.ReactNode;
  lang?: Lang;
  onResetSafe?: () => void;
  onRollback?: () => void;
}

interface OverlayErrorBoundaryState {
  error: Error | null;
}

/**
 * Isolates custom overlay / widget rendering errors so the parent workbench stays alive.
 */
export class OverlayErrorBoundary extends React.Component<
  OverlayErrorBoundaryProps,
  OverlayErrorBoundaryState
> {
  constructor(props: OverlayErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): OverlayErrorBoundaryState {
    return { error };
  }

  render(): React.ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    const isZh = isChinese(this.props.lang ?? "en");
    return (
      <div className="wb-overlay-error" role="alert">
        <span className="wb-overlay-error-msg">
          {isZh ? "UI 覆盖层渲染异常：" : "Overlay render error: "}
          {error.message}
        </span>
        {this.props.onRollback && (
          <button
            type="button"
            className="wb-overlay-btn"
            onClick={() => {
              this.setState({ error: null });
              this.props.onRollback?.();
            }}
          >
            {isZh ? "回滚" : "Rollback"}
          </button>
        )}
        {this.props.onResetSafe && (
          <button
            type="button"
            className="wb-overlay-btn"
            onClick={() => {
              this.setState({ error: null });
              this.props.onResetSafe?.();
            }}
          >
            {isZh ? "安全模式" : "Safe Mode"}
          </button>
        )}
      </div>
    );
  }
}

function interpolateText(template: string | undefined, scope: Record<string, unknown>): string {
  if (typeof template !== "string") return "";
  return template.replace(/\{\{([\s\S]+?)\}\}/g, (_match, expr: string) => {
    const val = evaluateExpression(expr.trim(), scope, { strict: false });
    if (val === undefined || val === null) return "";
    return String(val);
  });
}

function buildWidgetSrcDoc(widgetHtml: string): string {
  return [
    "<!DOCTYPE html>",
    "<html>",
    "<head>",
    '<meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\';">',
    "<style>html,body{margin:0;padding:0;font-family:sans-serif;background:transparent;color:inherit;}</style>",
    "</head>",
    `<body>${widgetHtml}</body>`,
    "</html>",
  ].join("");
}

interface SandboxedWidgetProps {
  widget: UIWidget;
  onDispatchAction?: (action: string, args?: Record<string, unknown>) => void;
  onRunMacro?: (macroId: string) => void;
}

const SandboxedWidget: React.FC<SandboxedWidgetProps> = ({
  widget,
  onDispatchAction,
  onRunMacro,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const srcDoc = useMemo(() => buildWidgetSrcDoc(widget.html), [widget.html]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const targetWin = iframeRef.current?.contentWindow;
      if (!targetWin || event.source !== targetWin) return;
      const data = event.data;
      if (!isRecord(data) || data.type !== "widget:dispatch") return;
      if (typeof data.macroId === "string" && data.macroId) {
        onRunMacro?.(data.macroId);
      } else if (typeof data.action === "string" && data.action) {
        onDispatchAction?.(data.action, isRecord(data.args) ? data.args : undefined);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onDispatchAction, onRunMacro]);

  return (
    <div className="wb-overlay-widget" data-widget-id={widget.id}>
      {widget.title && <div className="wb-overlay-widget-title">{widget.title}</div>}
      <iframe
        ref={iframeRef}
        title={widget.title || widget.id}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        style={{
          width: "100%",
          height: typeof widget.height === "number" ? widget.height : 160,
          border: "none",
        }}
      />
    </div>
  );
};

export interface OverlaySlotProps {
  slot: UISlotName;
  spec: WorkspaceUISpec;
  scope: Record<string, unknown>;
  lang?: Lang;
  onDispatchAction?: (action: string, args?: Record<string, unknown>) => void;
  onRunMacro?: (macroId: string) => void;
  onUpdateState?: (key: string, value: unknown) => void;
  onRollbackLast?: () => void;
  onResetSafe?: () => void;
}

/**
 * Render declarative L2 overlay nodes and L3 sandboxed widgets assigned to a workbench slot.
 */
export const OverlaySlot: React.FC<OverlaySlotProps> = ({
  slot,
  spec,
  scope,
  lang = "en",
  onDispatchAction,
  onRunMacro,
  onUpdateState,
  onRollbackLast,
  onResetSafe,
}) => {
  const fullScope = useMemo(() => {
    const mergedState: Record<string, unknown> = {
      ...(spec.state || {}),
      ...(isRecord(scope.state) ? scope.state : {}),
    };
    const computedAcc: Record<string, unknown> = {};
    const evalBase: Record<string, unknown> = {
      ...scope,
      state: mergedState,
      computed: computedAcc,
    };
    for (const [key, expr] of Object.entries(spec.computed || {})) {
      computedAcc[key] = evaluateExpression(expr, evalBase, { strict: false });
    }
    const finalComputed: Record<string, unknown> = {
      ...computedAcc,
      ...(isRecord(scope.computed) ? scope.computed : {}),
    };
    return {
      ...scope,
      state: mergedState,
      computed: finalComputed,
    };
  }, [scope, spec.computed, spec.state]);

  const slotNodeIds = spec.slots?.[slot]?.nodeIds || [];
  const slotWidgets = useMemo(
    () =>
      Object.values(spec.widgets || {}).filter(
        (w) => (w.slot || "rightDock.widgets") === slot,
      ),
    [slot, spec.widgets],
  );

  if (slotNodeIds.length === 0 && slotWidgets.length === 0) {
    return null;
  }

  const renderNode = (nodeId: string, visited: Set<string>): React.ReactNode => {
    if (visited.has(nodeId)) return null;
    const node: UINode | undefined = spec.nodes?.[nodeId];
    if (!node) return null;

    if (
      node.visibleWhen !== undefined &&
      node.visibleWhen.trim() !== "" &&
      !evalBoolean(node.visibleWhen, fullScope)
    ) {
      return null;
    }

    const nextVisited = new Set(visited);
    nextVisited.add(nodeId);
    const children = (node.children || []).map((childId) => (
      <React.Fragment key={childId}>{renderNode(childId, nextVisited)}</React.Fragment>
    ));

    const labelText = interpolateText(node.label, fullScope);
    const bodyText = interpolateText(node.text, fullScope);
    const stateObj = isRecord(fullScope.state) ? fullScope.state : {};

    switch (node.type) {
      case "panel":
        return (
          <div className="wb-overlay-panel" data-node-id={node.id}>
            {labelText && <div className="wb-overlay-panel-title">{labelText}</div>}
            {bodyText && <div className="wb-overlay-panel-body">{bodyText}</div>}
            {children}
          </div>
        );

      case "row":
        return (
          <div
            className="wb-overlay-row"
            data-node-id={node.id}
            style={{ display: "flex", flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}
          >
            {children}
          </div>
        );

      case "column":
        return (
          <div
            className="wb-overlay-column"
            data-node-id={node.id}
            style={{ display: "flex", flexDirection: "column", gap: 6 }}
          >
            {children}
          </div>
        );

      case "text":
        return (
          <span className="wb-overlay-text" data-node-id={node.id}>
            {bodyText || labelText}
          </span>
        );

      case "badge":
        return (
          <span className="wb-overlay-badge" data-node-id={node.id}>
            {bodyText || labelText}
          </span>
        );

      case "metric":
        return (
          <div className="wb-overlay-metric" data-node-id={node.id}>
            {labelText && <span className="wb-overlay-metric-label">{labelText}</span>}
            <span className="wb-overlay-metric-value">
              {bodyText || (node.props?.value !== undefined ? String(node.props.value) : "")}
            </span>
          </div>
        );

      case "button":
        return (
          <button
            type="button"
            className="wb-overlay-btn"
            data-node-id={node.id}
            onClick={() => {
              if (node.macroId) {
                onRunMacro?.(node.macroId);
              } else if (node.action) {
                onDispatchAction?.(node.action, node.actionArgs);
              }
            }}
          >
            {labelText || bodyText || node.id}
          </button>
        );

      case "toggle": {
        const checked = node.bindState
          ? Boolean(stateObj[node.bindState])
          : Boolean(node.props?.checked);
        return (
          <label className="wb-overlay-toggle" data-node-id={node.id}>
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => {
                const nextVal = e.target.checked;
                if (node.bindState) {
                  onUpdateState?.(node.bindState, nextVal);
                }
                if (node.action) {
                  onDispatchAction?.(node.action, { ...(node.actionArgs || {}), value: nextVal });
                }
              }}
            />
            {(labelText || bodyText) && <span>{labelText || bodyText}</span>}
          </label>
        );
      }

      case "slider": {
        const min = Number(node.props?.min ?? 0);
        const max = Number(node.props?.max ?? 100);
        const step = Number(node.props?.step ?? 1);
        const rawVal = node.bindState ? stateObj[node.bindState] : node.props?.value;
        const numVal = typeof rawVal === "number" && Number.isFinite(rawVal) ? rawVal : min;
        return (
          <label className="wb-overlay-slider" data-node-id={node.id}>
            {(labelText || bodyText) && <span>{labelText || bodyText}</span>}
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={numVal}
              onChange={(e) => {
                const nextVal = Number(e.target.value);
                if (node.bindState) {
                  onUpdateState?.(node.bindState, nextVal);
                }
                if (node.action) {
                  onDispatchAction?.(node.action, { ...(node.actionArgs || {}), value: nextVal });
                }
              }}
            />
            <span className="wb-overlay-slider-val">{numVal}</span>
          </label>
        );
      }

      default:
        return null;
    }
  };

  return (
    <OverlayErrorBoundary
      lang={lang}
      onRollback={onRollbackLast}
      onResetSafe={onResetSafe}
    >
      <div className="wb-overlay-slot" data-slot={slot}>
        {slotNodeIds.map((nodeId) => (
          <React.Fragment key={nodeId}>{renderNode(nodeId, new Set())}</React.Fragment>
        ))}
        {slotWidgets.map((widget) => (
          <SandboxedWidget
            key={widget.id}
            widget={widget}
            onDispatchAction={onDispatchAction}
            onRunMacro={onRunMacro}
          />
        ))}
      </div>
    </OverlayErrorBoundary>
  );
};
