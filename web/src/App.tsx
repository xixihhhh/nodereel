import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Boxes,
  SlidersHorizontal,
  Workflow as WorkflowIcon,
} from "lucide-react";
import {
  LOCAL_DELIVERY_TEMPLATE,
  compareWorkflow,
  BUILTIN_TEMPLATES,
  type BatchMatrixRecord,
  type BatchVariant,
  type CacheStats,
  NODE_REGISTRY,
  type NodeDefinitionMetadata,
  type NodeRunRecord,
  type PortDataType,
  type RunEvent,
  type RunRecord,
  type SweepAxis,
  type SweepConfig,
  type SweepMatrixResult,
  type WorkflowDocument,
  type WorkflowNode,
  autoLayoutWorkflow,
  buildProvenanceBundle,
  listNodeMetadata,
  suggestSweepAxes,
  validateWorkflow,
} from "../../src/browser-engine.js";
import { runNotice } from "./utils/run-notice.js";
import { CommandPalette } from "./components/CommandPalette.js";
import { InspectorPanel, type RightTab } from "./components/InspectorPanel.js";
import { NodeCanvas } from "./components/NodeCanvas.js";
import { NodeLibrary } from "./components/NodeLibrary.js";
import { ProvenanceDrawer } from "./components/ProvenanceDrawer.js";
import { TopBar } from "./components/TopBar.js";
import { type Locale, detectInitialLocale, t } from "./i18n.js";
import {
  type PrivacyAuditState,
  type RuntimeHealthInfo,
  StudioRuntime,
  detectInAppWebView,
  startPrivacyObserver,
} from "./runtime.js";
import {
  type HistoryStack,
  type Point,
  type Viewport,
  cloneWorkflow,
  createHistoryStack,
  pushHistory,
  redoHistory,
  undoHistory,
} from "./utils/geometry.js";

type MobileTab = "canvas" | "nodes" | "inspector" | "runs";

interface LaunchParamsLike {
  files?: Array<{ getFile: () => Promise<File> }>;
}

interface LaunchQueueLike {
  setConsumer: (consumer: (params: LaunchParamsLike) => void) => void;
}

const EMPTY_CACHE_STATS: CacheStats = {
  totalArtifacts: 0,
  totalBytes: 0,
  totalHits: 0,
  totalMisses: 0,
  hitRate: 0,
  cumulativeCostSavedUsd: 0,
  byNodeType: {},
};

export const App: React.FC = () => {
  const runtimeRef = useRef<StudioRuntime | null>(null);
  if (!runtimeRef.current) {
    runtimeRef.current = new StudioRuntime();
  }
  const runtime = runtimeRef.current;

  const [locale, setLocale] = useState<Locale>(() => detectInitialLocale());
  const [health, setHealth] = useState<RuntimeHealthInfo>({
    mode: "browser",
    version: "0.7.0",
    ffmpegAvailable: false,
  });
  const [privacyAudit, setPrivacyAudit] = useState<PrivacyAuditState>({
    externalRequests: 0,
    sameOriginRequests: 0,
  });
  const [showWebViewBanner, setShowWebViewBanner] = useState<boolean>(() => detectInAppWebView());

  const [nodesCatalog, setNodesCatalog] = useState<NodeDefinitionMetadata[]>(() =>
    listNodeMetadata()
  );
  const [templates, setTemplates] = useState<WorkflowDocument[]>(() =>
    BUILTIN_TEMPLATES.map((tpl) => cloneWorkflow(tpl))
  );

  const [history, setHistory] = useState<HistoryStack<WorkflowDocument>>(() =>
    createHistoryStack(cloneWorkflow(LOCAL_DELIVERY_TEMPLATE))
  );
  const workflow = history.present;

  // Live preview position during node drag (committed once on pointerup)
  const [dragOverride, setDragOverride] = useState<{ nodeId: string; pos: Point } | null>(null);

  const displayWorkflow = useMemo<WorkflowDocument>(() => {
    if (!dragOverride) return workflow;
    return {
      ...workflow,
      nodes: workflow.nodes.map((n) =>
        n.id === dragOverride.nodeId ? { ...n, position: dragOverride.pos } : n
      ),
    };
  }, [workflow, dragOverride]);

  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, zoom: 0.75 });
  const [fitTrigger, setFitTrigger] = useState(1);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>("inspect");
  const [mobileTab, setMobileTab] = useState<MobileTab>("canvas");
  const [cmdOpen, setCmdOpen] = useState(false);
  const [provenanceOpen, setProvenanceOpen] = useState(false);

  const [isRunning, setIsRunning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [runProgressText, setRunProgressText] = useState<string | undefined>(undefined);
  const [nodeRuns, setNodeRuns] = useState<Record<string, NodeRunRecord>>({});
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStats>(EMPTY_CACHE_STATS);

  const [batches, setBatches] = useState<BatchMatrixRecord[]>([]);
  const [isRunningBatch, setIsRunningBatch] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ completed: number; total: number } | null>(
    null
  );

  const [sweepAxes, setSweepAxes] = useState<SweepAxis[]>(() =>
    suggestSweepAxes(LOCAL_DELIVERY_TEMPLATE)
  );
  const [sweepSchedule, setSweepSchedule] = useState<"parallel" | "serial">("parallel");
  const [sweeps, setSweeps] = useState<SweepMatrixResult[]>([]);
  const [isRunningSweep, setIsRunningSweep] = useState(false);
  const [sweepProgress, setSweepProgress] = useState<{ completed: number; total: number } | null>(
    null
  );

  const [toast, setToast] = useState<{ text: string; kind: "info" | "success" | "error" } | null>(
    null
  );
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, kind: "info" | "success" | "error" = "info") => {
    setToast({ text, kind });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), kind === "error" ? 8000 : 3000);
  }, []);

  const nodeMap = useMemo(
    () => new Map(nodesCatalog.map((n) => [n.type, n])),
    [nodesCatalog]
  );

  const validation = useMemo(
    () => validateWorkflow(workflow, NODE_REGISTRY),
    [workflow]
  );

  const selectedNode = useMemo(
    () => workflow.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [workflow.nodes, selectedNodeId]
  );

  const selectedDef = selectedNode ? nodeMap.get(selectedNode.type) : undefined;

  const activeMatchingRun = useMemo(() => {
    const picked = runs.find((r) => r.id === activeRunId) ?? runs[0];
    if (!picked || picked.workflowId !== workflow.id) return null;
    if (picked.snapshot && compareWorkflow(picked.snapshot, workflow).length > 0) return null;
    return picked;
  }, [runs, activeRunId, workflow]);

  const provenanceBundle = useMemo(
    () =>
      buildProvenanceBundle({
        workflow,
        run: activeMatchingRun ?? undefined,
      }),
    [workflow, activeMatchingRun]
  );

  const commitWorkflow = useCallback((updater: (prev: WorkflowDocument) => WorkflowDocument) => {
    setHistory((prev) => pushHistory(prev, updater(cloneWorkflow(prev.present))));
  }, []);

  // Boot: detect Local Runtime vs Offline Browser Studio, load persisted runs & CAS stats, watch privacy
  useEffect(() => {
    let active = true;
    const stopPrivacy = startPrivacyObserver((audit) => {
      if (active) setPrivacyAudit(audit);
    });

    void (async () => {
      const detected = await runtime.detectMode();
      if (!active) return;
      setHealth(detected);

      const [nodes, tpls, existingRuns, stats, existingBatches] = await Promise.all([
        runtime.listNodes(),
        runtime.listTemplates(),
        runtime.getRuns(),
        runtime.getCacheStats(),
        runtime.getBatches(),
      ]);
      if (!active) return;
      setNodesCatalog(nodes);
      setTemplates(tpls);
      setRuns(existingRuns);
      setCacheStats(stats);
      setBatches(existingBatches);
      if (existingRuns[0]) {
        setActiveRunId(existingRuns[0].id);
      }
    })();

    return () => {
      active = false;
      stopPrivacy();
    };
  }, [runtime]);

  // PWA File Handling API (`window.launchQueue`) for `.nodereel.json`
  const importWorkflowText = useCallback(
    (rawText: string) => {
      try {
        const parsed = JSON.parse(rawText) as WorkflowDocument;
        if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.nodes)) {
          throw new Error("Invalid workflow");
        }
        const normalized: WorkflowDocument = {
          ...parsed,
          id: parsed.id || `imported_${Date.now().toString(36)}`,
          name: parsed.name || "Imported Workflow",
          description: parsed.description || "",
          version: parsed.version || "1.0.0",
          schemaVersion: "1.0",
          edges: Array.isArray(parsed.edges) ? parsed.edges : [],
        };
        setHistory(createHistoryStack(normalized));
        setNodeRuns({});
        setSelectedNodeId(null);
        setFitTrigger((n) => n + 1);
        showToast(`${t(locale, "toastImported")}: ${normalized.name}`, "success");
      } catch {
        showToast(t(locale, "toastImportError"), "error");
      }
    },
    [locale, showToast]
  );

  useEffect(() => {
    const win = window as unknown as { launchQueue?: LaunchQueueLike };
    if (!win.launchQueue?.setConsumer) return;
    win.launchQueue.setConsumer((launchParams) => {
      const handle = launchParams.files?.[0];
      if (!handle) return;
      void handle.getFile().then((file) => file.text()).then(importWorkflowText);
    });
  }, [importWorkflowText]);

  const handleToggleLocale = useCallback(() => {
    setLocale((prev) => {
      const next: Locale = prev === "en" ? "zh" : "en";
      try {
        localStorage.setItem("nodereel_locale_v1", next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleSelectTemplate = useCallback(
    (templateId: string) => {
      const tpl = templates.find((item) => item.id === templateId);
      if (!tpl) return;
      setHistory(createHistoryStack(cloneWorkflow(tpl)));
      setSweepAxes(suggestSweepAxes(tpl));
      setRightTab("inspect");
      setNodeRuns({});
      setSelectedNodeId(null);
      setFitTrigger((n) => n + 1);
    },
    [templates]
  );

  const handleAddNode = useCallback(
    (nodeType: string, explicitPos?: Point) => {
      const def = nodeMap.get(nodeType);
      if (!def) return;
      const defaultParams: Record<string, unknown> = {};
      for (const p of def.params) {
        defaultParams[p.key] = structuredClone(p.defaultValue);
      }
      const id = `${nodeType.replace(/[^a-z0-9]+/gi, "_")}_${Math.random().toString(36).slice(2, 6)}`;
      const pos = explicitPos ?? {
        x: Math.round((-viewport.x + 280) / viewport.zoom + (Math.random() * 60 - 30)),
        y: Math.round((-viewport.y + 180) / viewport.zoom + (Math.random() * 60 - 30)),
      };
      const newNode: WorkflowNode = {
        id,
        type: def.type,
        label: locale === "zh" ? def.labelZh : def.labelEn,
        position: pos,
        params: defaultParams,
      };
      commitWorkflow((wf) => ({
        ...wf,
        nodes: [...wf.nodes, newNode],
      }));
      setSelectedNodeId(id);
      if (window.innerWidth < 900) {
        setMobileTab("canvas");
      }
      showToast(`${t(locale, "toastNodeAdded")}: ${newNode.label}`, "info");
    },
    [nodeMap, viewport, locale, commitWorkflow, showToast]
  );

  const handleMoveNodePreview = useCallback((nodeId: string, pos: Point) => {
    setDragOverride({ nodeId, pos });
  }, []);

  const handleCommitNodeMove = useCallback(
    (nodeId: string, pos: Point) => {
      setDragOverride(null);
      commitWorkflow((wf) => ({
        ...wf,
        nodes: wf.nodes.map((n) => (n.id === nodeId ? { ...n, position: pos } : n)),
      }));
    },
    [commitWorkflow]
  );

  const handleConnectEdge = useCallback(
    (sourceId: string, sourcePort: string, targetId: string, targetPort: string) => {
      const exists = workflow.edges.some(
        (e) =>
          e.source === sourceId &&
          e.sourcePort === sourcePort &&
          e.target === targetId &&
          e.targetPort === targetPort
      );
      if (exists) return;

      const candidate: WorkflowDocument = {
        ...workflow,
        edges: [
          ...workflow.edges,
          {
            id: `e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            source: sourceId,
            sourcePort,
            target: targetId,
            targetPort,
          },
        ],
      };
      const check = validateWorkflow(candidate, NODE_REGISTRY);
      if (check.issues.some((i) => i.code === "CYCLE_DETECTED" || i.code === "SELF_LOOP")) {
        showToast(t(locale, "toastWireCycle"), "error");
        return;
      }

      setHistory((prev) => pushHistory(prev, candidate));
      showToast(t(locale, "toastWireConnected"), "success");
    },
    [workflow, locale, showToast]
  );

  const handleIncompatibleWire = useCallback(
    (fromType: PortDataType, toType: PortDataType) => {
      showToast(`${t(locale, "toastWireIncompatible")}: ${fromType} → ${toType}`, "error");
    },
    [locale, showToast]
  );

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      commitWorkflow((wf) => ({
        ...wf,
        edges: wf.edges.filter((e) => e.id !== edgeId),
      }));
      showToast(t(locale, "toastWireDeleted"), "info");
    },
    [commitWorkflow, locale, showToast]
  );

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      commitWorkflow((wf) => ({
        ...wf,
        nodes: wf.nodes.filter((n) => n.id !== nodeId),
        edges: wf.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
      }));
      if (selectedNodeId === nodeId) setSelectedNodeId(null);
    },
    [commitWorkflow, selectedNodeId]
  );

  const handleDuplicateNode = useCallback(
    (nodeId: string) => {
      const orig = workflow.nodes.find((n) => n.id === nodeId);
      if (!orig) return;
      const copy: WorkflowNode = {
        ...structuredClone(orig),
        id: `${orig.id}_copy_${Math.random().toString(36).slice(2, 5)}`,
        position: { x: orig.position.x + 40, y: orig.position.y + 44 },
      };
      commitWorkflow((wf) => ({
        ...wf,
        nodes: [...wf.nodes, copy],
      }));
      setSelectedNodeId(copy.id);
    },
    [workflow.nodes, commitWorkflow]
  );

  const handleUpdateNodeLabel = useCallback(
    (nodeId: string, label: string) => {
      commitWorkflow((wf) => ({
        ...wf,
        nodes: wf.nodes.map((n) => (n.id === nodeId ? { ...n, label } : n)),
      }));
    },
    [commitWorkflow]
  );

  const handleUpdateNodeParam = useCallback(
    (nodeId: string, key: string, value: unknown) => {
      setNodeRuns({});
      commitWorkflow((wf) => ({
        ...wf,
        nodes: wf.nodes.map((n) =>
          n.id === nodeId ? { ...n, params: { ...n.params, [key]: value } } : n
        ),
      }));
    },
    [commitWorkflow]
  );

  const handleUpdateNodeParams = useCallback(
    (nodeId: string, patch: Record<string, unknown>) => {
      setNodeRuns({});
      commitWorkflow((wf) => ({
        ...wf,
        nodes: wf.nodes.map((n) =>
          n.id === nodeId ? { ...n, params: { ...n.params, ...patch } } : n
        ),
      }));
    },
    [commitWorkflow]
  );

  const chooseVideo = useCallback(async (file: File) => {
    if (importing || isRunning || health.mode !== "local") return;
    setImporting(true);
    try {
      const res = await fetch("./api/media/import", {
        method: "POST", body: file, headers: { "X-NodeReel-Import": "video" },
      });
      const result = await res.json() as { filePath?: string };
      if (!res.ok || !result.filePath) throw new Error();
      handleUpdateNodeParam("src", "filePath", result.filePath);
      showToast(locale === "zh" ? `已导入 ${file.name}` : `Imported ${file.name}`, "success");
    } catch {
      showToast(locale === "zh" ? "请选择不超过512 MiB的MP4、MOV或WebM。较大的文件请在素材输入节点填写本地路径。" :
        "Choose an MP4, MOV or WebM up to 512 MiB. Enter a local path for larger files.", "error");
    } finally {
      setImporting(false);
    }
  }, [health.mode, isRunning, importing, handleUpdateNodeParam, locale, showToast]);

  const handleAutoLayout = useCallback(() => {
    commitWorkflow((wf) => autoLayoutWorkflow(wf, { columnGap: 320, rowGap: 230 }));
    setFitTrigger((n) => n + 1);
    showToast(t(locale, "toastLayoutDone"), "info");
  }, [commitWorkflow, locale, showToast]);

  const handleExportJson = useCallback(() => {
    const blob = new Blob([JSON.stringify(workflow, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${workflow.id || "workflow"}.nodereel.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [workflow]);

  const handleExportPack = useCallback(
    (explicitSweep?: SweepConfig, includeProvenance = false) => {
      try {
        const sweepCfg =
          explicitSweep ??
          (sweepAxes.length > 0
            ? {
                axes: sweepAxes,
                schedule: sweepSchedule,
                maxConcurrency: sweepSchedule === "serial" ? 1 : 4,
              }
            : undefined);
        const exported = runtime.exportPack(workflow, sweepCfg, {
          includeProvenance,
          run: activeMatchingRun ?? undefined,
        });
        const verified = runtime.verifyPack(exported.zipBytes);
        if (!verified.valid) {
          showToast(`${t(locale, "toastPackInvalid")}: ${verified.errors.join("; ")}`, "error");
          return;
        }
        const rawCopy = new Uint8Array(exported.zipBytes.length);
        rawCopy.set(exported.zipBytes);
        const blob = new Blob([rawCopy.buffer], { type: "application/zip" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = exported.filename;
        a.click();
        URL.revokeObjectURL(url);
        showToast(
          `${t(locale, includeProvenance ? "toastProvenancePackExported" : "toastPackExported")} · ${exported.filename} (${exported.packSha256.slice(0, 12)})`,
          "success"
        );
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : t(locale, "toastPackInvalid"),
          "error"
        );
      }
    },
    [workflow, sweepAxes, sweepSchedule, activeMatchingRun, runtime, locale, showToast]
  );

  const handleImportFile = useCallback(
    (file: File) => {
      if (/\.zip$/i.test(file.name) || file.type === "application/zip") {
        void file.arrayBuffer().then((buf) => {
          const verified = runtime.verifyPack(new Uint8Array(buf));
          if (!verified.valid || !verified.workflow) {
            showToast(
              `${t(locale, "toastPackInvalid")}: ${verified.errors.join("; ") || "Invalid archive"}`,
              "error"
            );
            return;
          }
          setHistory(createHistoryStack(cloneWorkflow(verified.workflow)));
          setSweepAxes(
            verified.sweep?.axes && verified.sweep.axes.length > 0
              ? structuredClone(verified.sweep.axes)
              : suggestSweepAxes(verified.workflow)
          );
          if (verified.sweep?.schedule) setSweepSchedule(verified.sweep.schedule);
          setNodeRuns({});
          setSelectedNodeId(null);
          setFitTrigger((n) => n + 1);
          showToast(
            `${t(locale, "toastPackImported")}: ${verified.workflow.name} (${verified.packSha256.slice(0, 12)})`,
            "success"
          );
        });
        return;
      }
      void file.text().then(importWorkflowText);
    },
    [importWorkflowText, runtime, locale, showToast]
  );

  const handleRunWorkflow = useCallback(
    async (fromNodeId?: string) => {
      if (isRunning || importing) return;
      setIsRunning(true);
      let completedCount = 0;
      const total = workflow.nodes.length;
      setRunProgressText(`0/${total}`);

      if (!fromNodeId) {
        setNodeRuns({});
      }

      const handleEvent = (ev: RunEvent) => {
        if (ev.type === "node:start") {
          setNodeRuns((prev) => ({
            ...prev,
            [ev.nodeId]: {
              id: `${ev.runId}:${ev.nodeId}`,
              runId: ev.runId,
              nodeId: ev.nodeId,
              nodeType: ev.nodeType,
              executionMode: ev.executionMode,
              verified: ev.verified,
              nodeLabel:
                workflow.nodes.find((n) => n.id === ev.nodeId)?.label ?? ev.nodeType,
              status: "running",
              cacheHit: false,
              cacheKey: ev.cacheKey,
              startedAt: ev.timestamp,
              durationMs: 0,
              costUsd: 0,
              costSavedUsd: 0,
              attempts: ev.attempt,
            },
          }));
        } else if (ev.type === "node:progress") {
          setNodeRuns((prev) => {
            const item = prev[ev.nodeId];
            if (!item || item.status !== "running" || item.runId !== ev.runId) return prev;
            return { ...prev, [ev.nodeId]: { ...item, progress: ev.progress, progressMessage: ev.message } };
          });
        } else if (ev.type === "node:cache_hit") {
          completedCount += 1;
          setRunProgressText(`${completedCount}/${total}`);
          setNodeRuns((prev) => ({
            ...prev,
            [ev.nodeId]: {
              id: `${ev.runId}:${ev.nodeId}`,
              runId: ev.runId,
              nodeId: ev.nodeId,
              nodeType: ev.nodeType,
              executionMode: ev.executionMode,
              verified: ev.verified,
              nodeLabel:
                workflow.nodes.find((n) => n.id === ev.nodeId)?.label ?? ev.nodeType,
              status: "cached",
              cacheHit: true,
              cacheKey: ev.cacheKey,
              startedAt: ev.timestamp,
              finishedAt: ev.timestamp,
              durationMs: 0,
              costUsd: 0,
              costSavedUsd: ev.costSavedUsd,
              attempts: 0,
              outputs: ev.outputs,
              preview: ev.preview,
            },
          }));
        } else if (ev.type === "node:done") {
          completedCount += 1;
          setRunProgressText(`${completedCount}/${total}`);
          setNodeRuns((prev) => ({
            ...prev,
            [ev.nodeId]: {
              id: `${ev.runId}:${ev.nodeId}`,
              runId: ev.runId,
              nodeId: ev.nodeId,
              nodeType: ev.nodeType,
              executionMode: ev.executionMode,
              verified: ev.verified,
              nodeLabel:
                workflow.nodes.find((n) => n.id === ev.nodeId)?.label ?? ev.nodeType,
              status: "completed",
              cacheHit: false,
              cacheKey: ev.cacheKey,
              startedAt: ev.timestamp,
              finishedAt: ev.timestamp,
              durationMs: ev.durationMs,
              costUsd: ev.costUsd,
              costSavedUsd: 0,
              attempts: 1,
              outputs: ev.outputs,
              preview: ev.preview,
            },
          }));
        } else if (ev.type === "node:error") {
          setNodeRuns((prev) => ({
            ...prev,
            [ev.nodeId]: {
              id: `${ev.runId}:${ev.nodeId}`,
              runId: ev.runId,
              nodeId: ev.nodeId,
              nodeType: ev.nodeType,
              executionMode: ev.executionMode,
              verified: ev.verified,
              nodeLabel:
                workflow.nodes.find((n) => n.id === ev.nodeId)?.label ?? ev.nodeType,
              status: "failed",
              cacheHit: false,
              cacheKey: "",
              startedAt: ev.timestamp,
              durationMs: 0,
              costUsd: 0,
              costSavedUsd: 0,
              attempts: ev.attempt,
              error: ev.error,
            },
          }));
        }
      };

      try {
        const run = await runtime.runWorkflow(workflow, {
          fromNodeId,
          onEvent: handleEvent,
        });
        const map: Record<string, NodeRunRecord> = {};
        for (const nr of run.nodeRuns) {
          map[nr.nodeId] = nr;
        }
        setNodeRuns(map);
        setActiveRunId(run.id);

        const [nextRuns, nextStats] = await Promise.all([
          runtime.getRuns(),
          runtime.getCacheStats(),
        ]);
        setRuns(nextRuns);
        setCacheStats(nextStats);
        setRightTab("runs");

        const notice = runNotice(run, locale);
        showToast(notice.text, notice.kind);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Execution failed", "error");
      } finally {
        setIsRunning(false);
        setRunProgressText(undefined);
      }
    },
    [isRunning, importing, workflow, runtime, locale, showToast]
  );

  const handleClearCache = useCallback(async () => {
    const nextStats = await runtime.clearCache();
    setNodeRuns({});
    setCacheStats(nextStats);
    showToast(t(locale, "toastCacheCleared"), "info");
  }, [runtime, locale, showToast]);

  const handleRunBatch = useCallback(
    async (csv: string, variants: BatchVariant[], resumeBatchId?: string) => {
      if (isRunningBatch) return;
      setIsRunningBatch(true);
      setBatchProgress({ completed: 0, total: Math.max(1, variants.length) });
      try {
        const batch = await runtime.runBatch(workflow, {
          csv,
          variants,
          resumeBatchId,
          onJobDone: (completed, total) => setBatchProgress({ completed, total }),
        });
        const [nextBatches, nextStats] = await Promise.all([
          runtime.getBatches(),
          runtime.getCacheStats(),
        ]);
        setBatches(nextBatches);
        setCacheStats(nextStats);
        const failed = batch.results.find((job) => job.status === "failed");
        const preview = batch.results.some((job) => !job.verified);
        if (batch.status === "failed" || failed) {
          showToast([t(locale, "runFailed"), failed?.error].filter(Boolean).join(" · "), "error");
        } else {
          showToast(`${t(locale, preview ? "previewDone" : "toastRunDone")} · ${batch.completedJobs}/${batch.totalJobs}`, preview ? "info" : "success");
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Batch run failed", "error");
      } finally {
        setIsRunningBatch(false);
        setBatchProgress(null);
      }
    },
    [isRunningBatch, runtime, workflow, showToast]
  );

  const handleRunSweep = useCallback(
    async (config: SweepConfig, dryRun?: boolean) => {
      if (isRunningSweep || isRunning || importing) return;
      setIsRunningSweep(true);
      const total = config.axes.reduce((prod, a) => prod * Math.max(1, a.values.length), 1);
      setSweepProgress({ completed: 0, total });
      try {
        const result = await runtime.runSweep(workflow, config, {
          dryRun,
          onCellDone: (completed, totalCount) => setSweepProgress({ completed, total: totalCount }),
        });
        setSweeps((prev) => [result, ...prev].slice(0, 12));
        const [nextRuns, nextStats] = await Promise.all([
          runtime.getRuns(),
          runtime.getCacheStats(),
        ]);
        setRuns(nextRuns);
        setCacheStats(nextStats);
        const latestCell = result.cells[result.cells.length - 1];
        if (latestCell?.run) {
          setActiveRunId(latestCell.run.id);
          const map: Record<string, NodeRunRecord> = {};
          for (const nr of latestCell.run.nodeRuns) map[nr.nodeId] = nr;
          setNodeRuns(map);
        }
        const hitPct = Math.round(result.overallCacheHitRate * 100);
        if (result.status === "failed") {
          showToast(
            `${t(locale, "runFailed")} · ${result.completedCombinations}/${result.totalCombinations}`,
            "error"
          );
        } else {
          showToast(
            `${t(locale, "sweepSummary")} · ${result.completedCombinations}/${result.totalCombinations} · ${hitPct}% CAS`,
            "success"
          );
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Sweep failed", "error");
      } finally {
        setIsRunningSweep(false);
        setSweepProgress(null);
      }
    },
    [isRunningSweep, isRunning, importing, runtime, workflow, locale, showToast]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const meta = e.metaKey || e.ctrlKey;
      const target = e.target as HTMLElement | null;
      const inInput = Boolean(
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      );

      if (meta && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }
      if (meta && e.key === "Enter") {
        e.preventDefault();
        void handleRunWorkflow();
        return;
      }
      if (meta && e.key.toLowerCase() === "z" && !inInput) {
        e.preventDefault();
        if (e.shiftKey) {
          setHistory((prev) => redoHistory(prev));
        } else {
          setHistory((prev) => undoHistory(prev));
        }
        return;
      }
      if (inInput) return;

      if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFitTrigger((n) => n + 1);
      } else if (e.key.toLowerCase() === "l") {
        e.preventDefault();
        handleAutoLayout();
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedNodeId) {
        e.preventDefault();
        handleDeleteNode(selectedNodeId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRunWorkflow, handleAutoLayout, handleDeleteNode, selectedNodeId]);

  const handleSelectRun = useCallback(
    (runId: string) => {
      setActiveRunId(runId);
      const found = runs.find((r) => r.id === runId);
      if (found?.snapshot && compareWorkflow(found.snapshot, workflow).length) {
        setNodeRuns({});
      } else if (found && found.workflowId === workflow.id) {
        const map: Record<string, NodeRunRecord> = {};
        for (const nr of found.nodeRuns) map[nr.nodeId] = nr;
        setNodeRuns(map);
      }
    },
    [runs, workflow]
  );

  const restoreRun = useCallback((run: RunRecord) => {
    if (!run.snapshot || isRunning || isRunningBatch) return;
    const restored = cloneWorkflow(run.snapshot.workflow);
    setHistory((prev) => pushHistory(prev, restored));
    setSelectedNodeId(null);
    setNodeRuns(Object.fromEntries(run.nodeRuns.map((node) => [node.nodeId, node])));
    setFitTrigger((n) => n + 1);
    setMobileTab("canvas");
    showToast(locale === "zh" ? "已恢复画布，可撤销。未重新运行。" : "Canvas restored. Undo is available. No jobs were started.", "info");
  }, [isRunning, isRunningBatch, locale, showToast]);

  const handleFocusNode = useCallback(
    (nodeId: string) => {
      setSelectedNodeId(nodeId);
      setRightTab("inspect");
      const target = workflow.nodes.find((n) => n.id === nodeId);
      if (target) {
        setViewport((vp) => ({
          zoom: Math.max(vp.zoom, 0.85),
          x: Math.round(320 - target.position.x * Math.max(vp.zoom, 0.85)),
          y: Math.round(220 - target.position.y * Math.max(vp.zoom, 0.85)),
        }));
      }
    },
    [workflow.nodes]
  );

  return (
    <div className="nr-shell">
      {showWebViewBanner && (
        <div className="nr-webview-banner" role="alert" data-testid="webview-banner">
          <div className="nr-webview-banner-text">
            <AlertTriangle size={14} style={{ flexShrink: 0 }} />
            <span>{t(locale, "webviewNotice")}</span>
          </div>
          <button
            type="button"
            className="nr-webview-close"
            onClick={() => setShowWebViewBanner(false)}
          >
            {t(locale, "dismiss")}
          </button>
        </div>
      )}

      <TopBar
        locale={locale}
        onToggleLocale={handleToggleLocale}
        health={health}
        privacyAudit={privacyAudit}
        templates={templates.some((template) => template.id === workflow.id) ? templates : [workflow, ...templates]}
        activeTemplateId={workflow.id}
        onSelectTemplate={handleSelectTemplate}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        onUndo={() => { setNodeRuns({}); setHistory((prev) => undoHistory(prev)); }}
        onRedo={() => { setNodeRuns({}); setHistory((prev) => redoHistory(prev)); }}
        onOpenCommandPalette={() => setCmdOpen(true)}
        onExportJson={handleExportJson}
        onExportPack={() => handleExportPack()}
        onImportJson={handleImportFile}
        complianceStatus={provenanceBundle.compliance.status}
        onOpenProvenance={() => setProvenanceOpen(true)}
        isRunning={isRunning || importing || isRunningSweep}
        runProgressText={runProgressText}
        onRunWorkflow={() => void handleRunWorkflow()}
      />

      <div className="nr-workspace">
        <NodeLibrary
          locale={locale}
          nodes={nodesCatalog}
          visible={mobileTab === "nodes"}
          onAddNode={(type) => handleAddNode(type)}
        />

        <NodeCanvas
          workflow={displayWorkflow}
          nodeMap={nodeMap}
          locale={locale}
          visible={mobileTab === "canvas"}
          selectedNodeId={selectedNodeId}
          nodeRuns={nodeRuns}
          isRunning={isRunning}
          viewport={viewport}
          onViewportChange={setViewport}
          onSelectNode={(id) => {
            setSelectedNodeId(id);
            if (id) setRightTab("inspect");
          }}
          onMoveNodePreview={handleMoveNodePreview}
          onCommitNodeMove={handleCommitNodeMove}
          onConnectEdge={handleConnectEdge}
          onDeleteEdge={handleDeleteEdge}
          onDeleteSelectedNode={() => selectedNodeId && handleDeleteNode(selectedNodeId)}
          onDropNewNode={(type, pos) => handleAddNode(type, pos)}
          onAutoLayout={handleAutoLayout}
          onIncompatibleWire={handleIncompatibleWire}
          fitTrigger={fitTrigger}
        />

        <InspectorPanel
          locale={locale}
          visible={mobileTab === "inspector" || mobileTab === "runs"}
          activeTab={rightTab}
          onTabChange={setRightTab}
          workflow={workflow}
          validation={validation}
          selectedNode={selectedNode}
          selectedDef={selectedDef}
          selectedNodeRun={selectedNode ? nodeRuns[selectedNode.id] : undefined}
          onUpdateNodeLabel={handleUpdateNodeLabel}
          onUpdateNodeParam={handleUpdateNodeParam}
          onUpdateNodeParams={handleUpdateNodeParams}
          onRerunFromNode={(nodeId) => void handleRunWorkflow(nodeId)}
          onDuplicateNode={handleDuplicateNode}
          onDeleteNode={handleDeleteNode}
          runs={runs}
          activeRunId={activeRunId}
          onSelectRun={handleSelectRun}
          onRestoreRun={restoreRun}
          local={health.mode === "local"}
          onChooseVideo={chooseVideo}
          importing={importing}
          onFocusNode={handleFocusNode}
          cacheStats={cacheStats}
          onClearCache={() => void handleClearCache()}
          isRunning={isRunning}
          batches={batches}
          isRunningBatch={isRunningBatch}
          batchProgress={batchProgress}
          onRunBatch={(csv, variants, resumeId) => void handleRunBatch(csv, variants, resumeId)}
          sweepAxes={sweepAxes}
          sweepSchedule={sweepSchedule}
          onChangeSweepAxes={setSweepAxes}
          onChangeSweepSchedule={setSweepSchedule}
          sweeps={sweeps}
          isRunningSweep={isRunningSweep}
          sweepProgress={sweepProgress}
          onRunSweep={(cfg, dryRun) => void handleRunSweep(cfg, dryRun)}
          onExportPack={(cfg) => handleExportPack(cfg)}
          complianceStatus={provenanceBundle.compliance.status}
          onOpenProvenance={() => setProvenanceOpen(true)}
        />

        {toast && (
          <div className={`nr-toast ${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"} data-testid="studio-toast">
            <span>{toast.text}</span>
          </div>
        )}
      </div>

      {/* Mobile 4-Tab Bottom Navigation (<900px) */}
      <nav className="nr-mobile-nav" aria-label="Mobile navigation" data-testid="mobile-nav">
        <button
          type="button"
          className={`nr-mobile-tab${mobileTab === "canvas" ? " active" : ""}`}
          onClick={() => setMobileTab("canvas")}
        >
          <WorkflowIcon size={16} />
          <span>{t(locale, "mobileCanvas")}</span>
        </button>
        <button
          type="button"
          className={`nr-mobile-tab${mobileTab === "nodes" ? " active" : ""}`}
          onClick={() => setMobileTab("nodes")}
        >
          <Boxes size={16} />
          <span>{t(locale, "mobileNodes")}</span>
        </button>
        <button
          type="button"
          className={`nr-mobile-tab${mobileTab === "inspector" ? " active" : ""}`}
          onClick={() => {
            setMobileTab("inspector");
            setRightTab("inspect");
          }}
        >
          <SlidersHorizontal size={16} />
          <span>{t(locale, "mobileInspect")}</span>
        </button>
        <button
          type="button"
          className={`nr-mobile-tab${mobileTab === "runs" ? " active" : ""}`}
          onClick={() => {
            setMobileTab("runs");
            setRightTab((cur) => (cur === "batch" ? "batch" : "runs"));
          }}
        >
          <Activity size={16} />
          <span>{t(locale, "mobileRuns")}</span>
        </button>
      </nav>

      <CommandPalette
        open={cmdOpen}
        locale={locale}
        nodes={nodesCatalog}
        templates={templates}
        onClose={() => setCmdOpen(false)}
        onAddNode={(type) => handleAddNode(type)}
        onSelectTemplate={handleSelectTemplate}
        onRunWorkflow={() => void handleRunWorkflow()}
        onAutoLayout={handleAutoLayout}
        onFitView={() => setFitTrigger((n) => n + 1)}
        onClearCache={() => void handleClearCache()}
        onExportPack={() => handleExportPack()}
        onOpenSweep={() => {
          setRightTab("batch");
          if (window.innerWidth < 900) setMobileTab("runs");
        }}
        onOpenProvenance={() => setProvenanceOpen(true)}
      />

      <ProvenanceDrawer
        open={provenanceOpen}
        locale={locale}
        workflow={workflow}
        run={activeMatchingRun}
        bundle={provenanceBundle}
        onClose={() => setProvenanceOpen(false)}
        onFocusNode={handleFocusNode}
        onExportPackWithProvenance={() => handleExportPack(undefined, true)}
      />
    </div>
  );
};
