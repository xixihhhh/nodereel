import React, { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import {
  NODE_CATEGORIES,
  type NodeCategoryId,
  type NodeDefinitionMetadata,
} from "../../../src/browser-engine.js";
import { type Locale, t } from "../i18n.js";

export interface NodeLibraryProps {
  locale: Locale;
  nodes: NodeDefinitionMetadata[];
  visible: boolean;
  onAddNode: (nodeType: string) => void;
}

export const NodeLibrary: React.FC<NodeLibraryProps> = ({
  locale,
  nodes,
  visible,
  onAddNode,
}) => {
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<NodeCategoryId | "all">("all");

  const filteredByCategory = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = nodes.filter((n) => {
      if (activeCategory !== "all" && n.category !== activeCategory) return false;
      if (!q) return true;
      return (
        n.type.toLowerCase().includes(q) ||
        n.labelEn.toLowerCase().includes(q) ||
        n.labelZh.toLowerCase().includes(q) ||
        n.descriptionEn.toLowerCase().includes(q) ||
        n.descriptionZh.toLowerCase().includes(q)
      );
    });

    return NODE_CATEGORIES.map((cat) => ({
      category: cat,
      items: matched.filter((n) => n.category === cat.id),
    })).filter((g) => g.items.length > 0);
  }, [nodes, query, activeCategory]);

  const totalShown = filteredByCategory.reduce((acc, g) => acc + g.items.length, 0);

  return (
    <aside className={`nr-left-rail${visible ? "" : " mobile-hidden"}`} aria-label={t(locale, "nodesLibrary")}>
      <div className="nr-rail-head">
        <div className="nr-rail-title-row">
          <span className="nr-rail-title">{t(locale, "nodesLibrary")}</span>
          <span className="nr-count-pill">{totalShown}/{nodes.length}</span>
        </div>

        <div className="nr-search-box">
          <Search size={13} className="nr-search-icon" />
          <input
            type="search"
            className="nr-input with-icon"
            placeholder={t(locale, "searchNodes")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="node-library-search"
          />
        </div>

        <div className="nr-cat-chips">
          <button
            type="button"
            className={`nr-cat-chip${activeCategory === "all" ? " active" : ""}`}
            onClick={() => setActiveCategory("all")}
          >
            {t(locale, "allCategories")}
          </button>
          {NODE_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`nr-cat-chip${activeCategory === cat.id ? " active" : ""}`}
              onClick={() => setActiveCategory(cat.id)}
            >
              <span className="nr-cat-dot" style={{ background: cat.accentColor }} />
              <span>{locale === "zh" ? cat.labelZh.split(" ")[0] : cat.labelEn.split(" ")[0]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="nr-library-list">
        {filteredByCategory.map(({ category, items }) => (
          <div key={category.id}>
            <div className="nr-cat-group-title">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span className="nr-cat-dot" style={{ background: category.accentColor }} />
                {locale === "zh" ? category.labelZh : category.labelEn}
              </span>
              <span className="mono" style={{ fontSize: 10, color: "#64748B" }}>
                {items.length}
              </span>
            </div>

            {items.map((node) => (
              <button
                key={node.type}
                type="button"
                className="nr-node-palette-item"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-nodereel-type", node.type);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => onAddNode(node.type)}
                title={locale === "zh" ? node.descriptionZh : node.descriptionEn}
              >
                <div className="nr-palette-main">
                  <div className="nr-palette-name">
                    {locale === "zh" ? node.labelZh : node.labelEn}
                  </div>
                  <div className="nr-palette-type mono">{node.type}</div>
                </div>
                {node.capability === "demo" ? (
                  <span className="nr-micro-tag demo">{t(locale, "demo")}</span>
                ) : node.capability === "media" ? (
                  <span className="nr-micro-tag ffmpeg">FFmpeg</span>
                ) : node.capability === "byok" ? (
                  <span className="nr-micro-tag byok">BYOK</span>
                ) : (
                  <Plus size={13} color="#64748B" />
                )}
              </button>
            ))}
          </div>
        ))}
      </div>
    </aside>
  );
};
