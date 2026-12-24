import fs from "node:fs";
import path from "node:path";
import React, { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen, waitFor } from "@testing-library/react";
import { ContextMenu } from "../components/ContextMenu";
import { TopBar } from "../components/TopBar";
import {
  Badge,
  Button,
  Input,
  Kbd,
  ModalDialog,
  PortalContainerProvider,
  Separator,
  Slider,
  TabsContent,
  TabsList,
  TabsRoot,
  TabsTrigger,
  TooltipProvider,
  UiTooltip,
} from "./index";

describe("Owned UI Primitives (Shadcn pattern + @base-ui/react)", () => {
  it("Button supports variants, sizes, active toggle state, disabled, click, and ref forwarding", () => {
    const ref = React.createRef<HTMLButtonElement>();
    const onClick = vi.fn();

    const { rerender } = render(
      <Button ref={ref} variant="primary" size="sm" onClick={onClick}>
        Save
      </Button>,
    );

    expect(ref.current).toBeInstanceOf(HTMLButtonElement);
    expect(ref.current).toHaveAttribute("data-variant", "primary");
    expect(ref.current).toHaveAttribute("data-size", "sm");
    fireEvent.click(ref.current!);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button ref={ref} variant="toggle" size="xs" active disabled>
        Toggle
      </Button>,
    );
    expect(ref.current).toHaveAttribute("data-active", "true");
    expect(ref.current).toHaveClass("active-toggle");
    expect(ref.current).toBeDisabled();
  });

  it("Badge renders variants, Input forwards ref, Kbd and Separator render semantics", () => {
    const inputRef = React.createRef<HTMLInputElement>();
    const { container } = render(
      <div>
        <Badge variant="ok" mono>
          Annotated
        </Badge>
        <Badge variant="warn">Check</Badge>
        <Input ref={inputRef} mono uiSize="sm" placeholder="Filter..." />
        <Kbd>Ctrl+K</Kbd>
        <Separator orientation="vertical" />
      </div>,
    );

    const okBadge = screen.getByText("Annotated");
    expect(okBadge).toHaveAttribute("data-variant", "ok");
    expect(screen.getByText("Check")).toHaveAttribute("data-variant", "warn");
    expect(inputRef.current).toBeInstanceOf(HTMLInputElement);
    expect(inputRef.current).toHaveClass("ui-input");
    expect(screen.getByText("Ctrl+K")).toHaveClass("ui-kbd");
    expect(container.querySelector('[role="separator"]')).toHaveAttribute(
      "aria-orientation",
      "vertical",
    );
  });

  it("ModalDialog portals into PortalContainerProvider and closes on Escape and close button", async () => {
    const onOpenChange = vi.fn();
    const Harness: React.FC<{ open: boolean }> = ({ open }) => {
      const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);
      return (
        <div ref={setPortalRoot} id="scoped-root">
          <PortalContainerProvider container={portalRoot}>
            <ModalDialog
              open={open}
              onOpenChange={onOpenChange}
              title="Score Info"
              id="testModal"
              footer={<Button onClick={() => onOpenChange(false)}>Done</Button>}
            >
              <p>Dialog body content</p>
            </ModalDialog>
          </PortalContainerProvider>
        </div>
      );
    };

    const { container } = render(<Harness open />);
    const root = container.querySelector("#scoped-root")!;
    await waitFor(() => {
      expect(root.querySelector("#testModal")).toBeInTheDocument();
    });
    const dialog = root.querySelector('[role="dialog"]')!;
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText("Score Info")).toBeInTheDocument();
    expect(screen.getByText("Dialog body content")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Close|关闭/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("Slider renders Base UI accessible range slider with filled indicator and updates value", () => {
    const onValueChange = vi.fn();
    const { container } = render(
      <Slider
        ariaLabel="Drum Volume"
        value={0.85}
        min={0}
        max={1.2}
        step={0.05}
        onValueChange={onValueChange}
      />,
    );

    const sliderInput = screen.getByRole("slider", { name: "Drum Volume" }) as HTMLInputElement;
    expect(sliderInput).toBeInTheDocument();
    expect(Number(sliderInput.getAttribute("aria-valuenow"))).toBeCloseTo(0.85, 2);
    expect(container.querySelector(".ui-slider-indicator")).toBeInTheDocument();

    fireEvent.change(sliderInput, { target: { value: "0.5" } });
    expect(onValueChange).toHaveBeenCalledWith(0.5);
  });

  it("Tabs switches panels via Base UI TabsRoot / TabsList / TabsTrigger / TabsContent", async () => {
    const TabsHarness: React.FC = () => {
      const [tab, setTab] = useState("chat");
      return (
        <TabsRoot value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="chat">Chat</TabsTrigger>
            <TabsTrigger value="skills">Skills</TabsTrigger>
          </TabsList>
          <TabsContent value="chat">Chat Panel</TabsContent>
          <TabsContent value="skills">Skills Panel</TabsContent>
        </TabsRoot>
      );
    };

    render(<TabsHarness />);
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Chat Panel")).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Skills" }));
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Skills" })).toHaveAttribute("aria-selected", "true");
      expect(screen.getByText("Skills Panel")).toBeVisible();
    });
  });

  it("UiTooltip renders trigger inside TooltipProvider and shows tooltip on hover/focus", async () => {
    render(
      <TooltipProvider delay={0}>
        <UiTooltip content="Play score (Space)">
          <Button>Play</Button>
        </UiTooltip>
      </TooltipProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Play" });
    fireEvent.focus(trigger);
    await waitFor(() => {
      expect(screen.getByText("Play score (Space)")).toBeInTheDocument();
    });
  });

  it("ContextMenu renders ui-kbd shortcuts and an SVG check mark inside wb-context-check", () => {
    const { container } = render(
      <ContextMenu
        x={40}
        y={60}
        onClose={vi.fn()}
        items={[
          { id: "checked-item", label: "System Break", checked: true, shortcut: "B", onSelect: vi.fn() },
          { id: "plain-item", label: "Copy Bar", shortcut: "Ctrl+C", onSelect: vi.fn() },
        ]}
      />,
    );

    const kbd = screen.getByText("Ctrl+C");
    expect(kbd.tagName).toBe("KBD");
    expect(kbd).toHaveClass("ui-kbd");

    const checkedCheck = container.querySelector('.wb-context-item.checked .wb-context-check');
    expect(checkedCheck).toBeInTheDocument();
    expect(checkedCheck?.querySelector("svg")).toBeInTheDocument();
  });

  it("TopBar Help button opens ShortcutsModal directly without a dropdown submenu", () => {
    const onOpenShortcuts = vi.fn();
    const onStartTour = vi.fn();
    render(
      <TooltipProvider delay={0}>
        <TopBar
          lang="zh"
          sidebarOpen
          updateState={{ status: "idle", currentVersion: "0.3.2", canInstall: false }}
          onToggleSidebar={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenShortcuts={onOpenShortcuts}
          onStartTour={onStartTour}
        />
      </TooltipProvider>,
    );

    const helpBtn = document.getElementById("shortcutsBtn")!;
    expect(helpBtn).not.toHaveAttribute("aria-haspopup", "menu");
    fireEvent.click(helpBtn);
    expect(onOpenShortcuts).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("ui.css and workbench.css prevent white-on-white hover states and keep dropdown chevrons padded from right edges", () => {
    const uiCss = fs.readFileSync(path.resolve(__dirname, "../styles/ui.css"), "utf-8");
    const wbCss = fs.readFileSync(path.resolve(__dirname, "../styles/workbench.css"), "utf-8");

    // Global bare button fallback must use :where(button) so custom buttons (switches, tabs, chips, pills) are never hijacked on hover.
    expect(uiCss).toMatch(/:where\(button:hover:not\(:disabled\)\)/);
    // Accent and active-toggle button variants must have explicit hover states so they never turn washed-out white.
    expect(uiCss).toMatch(/\.ui-btn\[data-variant="accent"\]:hover:not\(:disabled\)/);
    expect(uiCss).toMatch(/\.ui-btn\[data-active="true"\]:hover:not\(:disabled\)/);
    // Checked Switch & active Tabs must preserve their active visual style on hover.
    expect(uiCss).toMatch(/\.ui-switch-checked:hover/);
    expect(uiCss).toMatch(/\.ui-tabs-trigger\[data-active\]:hover/);
    // Primary button styling must also work on <a class="ui-btn primary">.
    expect(uiCss).toMatch(/\.ui-btn\.primary/);

    // WheelSelect label truncates cleanly and trigger has comfortable right padding for its chevron; SplitExportButton menu chevron has balanced padding.
    expect(wbCss).toMatch(/\.wb-wheel-trigger-label[\s\S]*?text-overflow:\s*ellipsis/);
    expect(wbCss).toMatch(/\.wb-split-btn-menu\s*\{[^}]*padding:\s*0\s+(8|9|10)px/);
  });

  it("keeps focus outlines unclipped and prevents English descender clipping on single-line ellipsis labels", () => {
    const wbCss = fs.readFileSync(path.resolve(__dirname, "../styles/workbench.css"), "utf-8");

    // 1. Scrollable / clipped containers reserve breathing room for outer focus/open rings.
    expect(wbCss).toMatch(
      /\.wb-toolbar-lead\s*\{[^}]*overflow-x:\s*auto[^}]*scrollbar-width:\s*none[^}]*padding:\s*4px[^}]*margin:\s*-4px/
    );
    expect(wbCss).toMatch(
      /@container\s+wb-toolbar\s*\(max-width:\s*1300px\)[\s\S]*?#barlineShiftBtn\s+\.wb-btn-label[\s\S]*?#removeBgmDrumsBtn\s+\.wb-btn-label[\s\S]*?display:\s*none/
    );
    expect(wbCss).toMatch(/\.wb-song-rename-row\s*\{[^}]*overflow:\s*visible;/);
    expect(wbCss).toMatch(/\.wb-song-list\s*\{[^}]*padding:\s*[3-9]\d*px\s+10px\s+12px;/);
    expect(wbCss).toMatch(/\.wb-draft-pack-tabs\s*\{[^}]*padding:\s*3px\s+3px\s+4px;[^}]*margin:\s*-3px\s+-3px\s+-2px;/);
    expect(wbCss).toMatch(/\.wb-draft-rhythm-grid\s*\{[^}]*padding:\s*3px;/);
    expect(wbCss).toMatch(/\.wb-agent-steps-toggle:focus-visible\s*\{[^}]*box-shadow:\s*inset\s+0\s+0\s+0\s+2px\s+var\(--accent-glow\)/);
    expect(wbCss).toMatch(/\.wb-wheel-trigger\.open,\s*\.wb-wheel-trigger:focus-visible\s*\{[^}]*box-shadow:\s*0\s+0\s+0\s+2px\s+var\(--accent-glow\)/);

    // 2. Agent tool-call strip uses elevated (white in Light theme) background.
    expect(wbCss).toMatch(/\.wb-agent-steps\s*\{[^}]*background:\s*var\(--ui-surface-elevated\);/);

    // 3. Single-line ellipsis labels and their button hosts use line-height >= 1.4 and descender clearance.
    const ruleBody = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = wbCss.match(new RegExp(`(?:^|\\r?\\n)${escaped}\\s*\\{([^}]*)\\}`));
      expect(match, `Expected top-level rule for ${selector}`).not.toBeNull();
      return match![1];
    };

    expect(ruleBody(".wb-agent-steps-toggle")).toMatch(/line-height:\s*1\.45;/);
    expect(ruleBody(".wb-status-pill")).toMatch(/line-height:\s*1\.4;/);

    for (const sel of [
      ".wb-agent-steps-summary",
      ".wb-agent-model-pill-text",
      ".wb-context-label",
      ".wb-cmd-label",
      ".wb-cmd-detail",
      ".wb-onboarding-toc-text",
      ".wb-draft-rhythm-card-title",
      ".wb-song-name",
      ".wb-agent-mcp-url",
      ".wb-hud-song",
      ".wb-hud-status",
    ]) {
      const body = ruleBody(sel);
      expect(body, `${sel} should set line-height >= 1.4`).toMatch(/line-height:\s*1\.45?;/);
      expect(body, `${sel} should set padding-block: 1px`).toMatch(/padding-block:\s*1px;/);
    }
  });
});
