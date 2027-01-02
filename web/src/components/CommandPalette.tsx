import React, { useEffect, useMemo, useRef, useState } from "react";
import { Command, LayoutGrid, Maximize2, Play, RotateCcw, Search, Workflow } from "lucide-react";
import {
  NODE_CATEGORIES,
  type NodeDefinitionMetadata,
  type WorkflowDocument,
} from "../../../src/browser-engine.js";
import { type Locale, t } from "../i18n.js";

export interface CommandPaletteProps {
  open: boolean;
  locale: Locale;
  nodes: NodeDefinitionMetadata[];
  templates: WorkflowDocument[];
  onClose: () => void;
  onAddNode: (nodeType: string) => void;
  onSelectTemplate: (templateId: string) => void;
  onRunWorkflow: () => void;
  onAutoLayout: () => void;
  onFitView: () => void;
  onClearCache: () => void;
  onExportPack?: () => void;
  onOpenSweep?: () => void;
  onOpenProvenance?: () => void;
}

interface PaletteItem {
  id: string;
  group: "action" | "template" | "node";
  label: string;
  sub: string;
  accent?: string;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  locale,
  nodes,
  templates,
  onClose,
  onAddNode,
  onSelectTemplate,
  onRunWorkflow,
  onAutoLayout,
  onFitView,
  onClearCache,
  onExportPack,
  onOpenSweep,
  onOpenProvenance,
}) => {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const actions: PaletteItem[] = [
      {
        id: "act:run",
        group: "action",
        label: t(locale, "runWorkflow"),
        sub: "⌘↵",
        accent: "#FF4D2E",
        run: onRunWorkflow,
      },
      {
        id: "act:layout",
        group: "action",
        label: t(locale, "autoLayout"),
        sub: "L",
        accent: "#3B82F6",
        run: onAutoLayout,
      },
      {
        id: "act:fit",
        group: "action",
        label: t(locale, "fitView"),
        sub: "F",
        accent: "#94A3B8",
        run: onFitView,
      },
      {
        id: "act:clear",
        group: "action",
        label: t(locale, "clearCache"),
        sub: "SHA-256 CAS",
        accent: "#10B981",
        run: onClearCache,
      },
      ...(onOpenSweep
        ? [
            {
              id: "act:sweep",
              group: "action" as const,
              label: t(locale, "sweepTitle"),
              sub: "2×2 Grid + Flamegraph",
              accent: "#FF4D2E",
              run: onOpenSweep,
            },
          ]
        : []),
      ...(onExportPack
        ? [
            {
              id: "act:pack",
              group: "action" as const,
              label: `${t(locale, "exportPack")} (.nodereel.zip)`,
              sub: "SHA-256 Portable Pack",
              accent: "#10B981",
              run: onExportPack,
            },
          ]
        : []),
      ...(onOpenProvenance
        ? [
            {
              id: "act:provenance",
              group: "action" as const,
              label: t(locale, "provTitle"),
              sub: "nodereel.provenance.v1 · C2PA",
              accent: "#10B981",
              run: onOpenProvenance,
            },
          ]
        : []),
    ];

    const tplItems: PaletteItem[] = templates.map((tpl) => ({
      id: `tpl:${tpl.id}`,
      group: "template",
      label: locale === "zh" && tpl.nameZh ? tpl.nameZh : tpl.name,
      sub: `${tpl.nodes.length} nodes · template`,
      accent: "#EAB308",
      run: () => onSelectTemplate(tpl.id),
    }));

    const nodeItems: PaletteItem[] = nodes.map((n) => ({
      id: `node:${n.type}`,
      group: "node",
      label: locale === "zh" ? n.labelZh : n.labelEn,
      sub: n.type,
      accent: NODE_CATEGORIES.find((c) => c.id === n.category)?.accentColor ?? "#94A3B8",
      run: () => onAddNode(n.type),
    }));

    const all = [...actions, ...tplItems, ...nodeItems];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 28);
    return all
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [
    locale,
    nodes,
    templates,
    query,
    onRunWorkflow,
    onAutoLayout,
    onFitView,
    onClearCache,
    onExportPack,
    onOpenSweep,
    onOpenProvenance,
    onSelectTemplate,
    onAddNode,
  ]);

  if (!open) return null;

  const safeIdx = Math.min(activeIndex, Math.max(0, items.length - 1));

  return (
    <div
      className="nr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, "commandPalette")}
      data-testid="command-palette"
      onClick={onClose}
    >
      <div className="nr-cmdk" onClick={(e) => e.stopPropagation()}>
        <div className="nr-cmdk-input-wrap">
          <Search size={16} color="#94A3B8" />
          <input
            ref={inputRef}
            type="text"
            className="nr-cmdk-input"
            placeholder={t(locale, "cmdPlaceholder")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => Math.min(items.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && items[safeIdx]) {
                e.preventDefault();
                items[safeIdx]!.run();
                onClose();
              }
            }}
          />
          <span className="nr-kbd">ESC</span>
        </div>

        <div className="nr-cmdk-list">
          {items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`nr-cmdk-item${idx === safeIdx ? " active" : ""}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => {
                item.run();
                onClose();
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                {item.group === "action" ? (
                  item.id === "act:run" ? (
                    <Play size={13} color={item.accent} />
                  ) : item.id === "act:layout" ? (
                    <LayoutGrid size={13} color={item.accent} />
                  ) : item.id === "act:fit" ? (
                    <Maximize2 size={13} color={item.accent} />
                  ) : (
                    <RotateCcw size={13} color={item.accent} />
                  )
                ) : item.group === "template" ? (
                  <Workflow size={13} color={item.accent} />
                ) : (
                  <span className="nr-cat-dot" style={{ background: item.accent }} />
                )}
                <span>{item.label}</span>
              </span>
              <span className="mono" style={{ fontSize: 10.5, color: "#64748B" }}>
                {item.sub}
              </span>
            </button>
          ))}
          {items.length === 0 && (
            <div style={{ padding: 20, textAlign: "center", color: "#64748B", fontSize: 12 }}>
              <Command size={16} style={{ marginBottom: 4 }} />
              <div>No matching nodes or commands.</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
