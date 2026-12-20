import { useEffect, useMemo, useRef, useState } from 'react';
import { quadtree, type Quadtree } from 'd3-quadtree';
import { zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom';
import { select } from 'd3-selection';
import { Crosshair, Minus, Plus, Search, Sparkle } from 'lucide-react';
import type { GraphNode } from '@shared/types/index';
import { useFolioStore } from '@renderer/store';
import { Toggle, Slider } from '@renderer/components/primitives/Controls';
import { TagChip } from '@renderer/components/primitives/Chips';

const NODE_COLORS: Record<GraphNode['statusTone'], string> = {
  primary: '#4F46E5',
  secondary: '#10B981',
  tertiary: '#D97706',
  error: '#F43F5E',
  neutral: '#9CA3AF',
};

export function GraphView() {
  const graph = useFolioStore((s) => s.graph);
  const tags = useFolioStore((s) => s.tags);
  const loadGlobalGraph = useFolioStore((s) => s.loadGlobalGraph);
  const updateGraphFilter = useFolioStore((s) => s.updateGraphFilter);
  const openNoteTab = useFolioStore((s) => s.openNoteTab);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverCardRef = useRef<HTMLDivElement>(null);
  const zoomPctRef = useRef<HTMLSpanElement>(null);
  const coordsRef = useRef<Float32Array>(new Float32Array(0));
  const quadtreeRef = useRef<Quadtree<number> | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const cameraRef = useRef(zoomIdentity);
  const zoomBehaviorRef = useRef<ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const hoveredIdxRef = useRef<number>(-1);
  const sizeRef = useRef({ width: 1000, height: 700 });

  // Refs read inside rAF draw() and worker callbacks so selection/slider changes never restart the worker
  const selectedNodePathKeyRef = useRef(graph.selectedNodePathKey);
  const nodeScaleRef = useRef(graph.nodeScale);
  const repelForceRef = useRef(graph.repelForce);

  useEffect(() => {
    selectedNodePathKeyRef.current = graph.selectedNodePathKey;
  }, [graph.selectedNodePathKey]);

  useEffect(() => {
    nodeScaleRef.current = graph.nodeScale;
    repelForceRef.current = graph.repelForce;
    workerRef.current?.postMessage({
      type: 'updateForces',
      repelForce: graph.repelForce,
      nodeScale: graph.nodeScale,
    });
  }, [graph.repelForce, graph.nodeScale]);

  const [hoveredNode, setHoveredNode] = useState<GraphNode | null>(null);

  useEffect(() => {
    void loadGlobalGraph();
  }, [loadGlobalGraph]);

  const indexByKey = useMemo(() => {
    const map = new Map<string, number>();
    graph.snapshot.nodes.forEach((n, i) => map.set(n.pathKey, i));
    return map;
  }, [graph.snapshot.nodes]);

  const selectedNode = useMemo(
    () => graph.snapshot.nodes.find((n) => n.pathKey === graph.selectedNodePathKey) ?? null,
    [graph.snapshot.nodes, graph.selectedNodePathKey],
  );

  // Run d3-force inside Web Worker and render HiDPI Canvas 2D.
  // Lifecycle is tied ONLY to graph.snapshot (nodes/edges).
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const resize = () => {
      const width = container.clientWidth || 1000;
      const height = container.clientHeight || 700;
      sizeRef.current = { width, height };
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const nodes = graph.snapshot.nodes;
    const edges = graph.snapshot.edges
      .map((e) => {
        const s = indexByKey.get(e.source);
        const t = indexByKey.get(e.target);
        if (s === undefined || t === undefined) return null;
        return { source: s, target: t, kind: e.kind };
      })
      .filter((x): x is { source: number; target: number; kind: 'wiki' | 'semantic' } => x !== null);

    const syncHoverCardPosition = (idx: number) => {
      const card = hoverCardRef.current;
      const coords = coordsRef.current;
      if (!card || idx < 0 || coords.length < (idx + 1) * 2) return;
      const cam = cameraRef.current;
      const { width, height } = sizeRef.current;
      const sx = coords[idx * 2] * cam.k + cam.x;
      const sy = coords[idx * 2 + 1] * cam.k + cam.y;
      const tx = Math.min(width - 280, Math.max(16, sx + 18));
      const ty = Math.min(height - 160, Math.max(16, sy - 20));
      card.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    };

    coordsRef.current = new Float32Array(0);
    quadtreeRef.current = null;
    hoveredIdxRef.current = -1;
    setHoveredNode(null);

    const worker = new Worker(new URL('./graph.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;

    const indices = nodes.map((_n, i) => i);
    worker.onmessage = (ev: MessageEvent<{ coords: Float32Array; done: boolean }>) => {
      const nextCoords = ev.data.coords;
      coordsRef.current = nextCoords;
      if (nextCoords.length >= nodes.length * 2 && nodes.length > 0) {
        quadtreeRef.current = quadtree<number>()
          .x((idx) => nextCoords[idx * 2])
          .y((idx) => nextCoords[idx * 2 + 1])
          .addAll(indices);
        if (hoveredIdxRef.current >= 0) {
          syncHoverCardPosition(hoveredIdxRef.current);
        }
      } else {
        quadtreeRef.current = null;
      }
    };

    worker.postMessage({
      type: 'init',
      nodes: nodes.map((n, i) => ({ index: i, degree: n.degree })),
      edges,
      repelForce: repelForceRef.current,
      nodeScale: nodeScaleRef.current,
      width: sizeRef.current.width,
      height: sizeRef.current.height,
    });

    const zoomBeh = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.2, 4.0])
      .on('zoom', (ev) => {
        cameraRef.current = ev.transform;
        if (zoomPctRef.current) {
          zoomPctRef.current.textContent = `${Math.round(ev.transform.k * 100)}%`;
        }
        if (hoveredIdxRef.current >= 0) {
          syncHoverCardPosition(hoveredIdxRef.current);
        }
      });
    zoomBehaviorRef.current = zoomBeh;
    const canvasSel = select(canvas);
    canvasSel.call(zoomBeh);
    // Sync zoom label with current camera transform without triggering React setState
    if (zoomPctRef.current) {
      zoomPctRef.current.textContent = `${Math.round(cameraRef.current.k * 100)}%`;
    }

    const draw = (now: number) => {
      const { width, height } = sizeRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cam = cameraRef.current;
      const coords = coordsRef.current;
      if (coords.length >= nodes.length * 2 && nodes.length > 0) {
        ctx.save();
        ctx.translate(cam.x, cam.y);
        ctx.scale(cam.k, cam.k);

        const activeKey = selectedNodePathKeyRef.current;
        const scale = nodeScaleRef.current;
        const hoveredIdx = hoveredIdxRef.current;

        // Draw curved Bézier edges
        for (const e of edges) {
          const sx = coords[e.source * 2];
          const sy = coords[e.source * 2 + 1];
          const tx = coords[e.target * 2];
          const ty = coords[e.target * 2 + 1];
          const mx = (sx + tx) / 2;
          const my = (sy + ty) / 2;
          const dx = tx - sx;
          const dy = ty - sy;
          const cx = mx - dy * 0.14;
          const cy = my + dx * 0.14;

          const incident = e.source === hoveredIdx || e.target === hoveredIdx;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.quadraticCurveTo(cx, cy, tx, ty);
          if (e.kind === 'semantic') {
            ctx.setLineDash([5, 4]);
            ctx.strokeStyle =
              hoveredIdx >= 0 && !incident ? 'rgba(79,70,229,0.12)' : 'rgba(79,70,229,0.38)';
          } else {
            ctx.setLineDash([]);
            ctx.strokeStyle =
              hoveredIdx >= 0 && !incident ? 'rgba(229,231,235,0.35)' : incident ? '#94A3B8' : '#E5E7EB';
          }
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }
        ctx.setLineDash([]);

        // Draw nodes & adaptive labels
        const haloPulse = 0.5 + 0.5 * Math.sin((now / 3600) * Math.PI * 2);
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          const x = coords[i * 2];
          const y = coords[i * 2 + 1];
          const baseR = Math.min(14, Math.max(6, 5 + Math.sqrt(n.degree) * 2.2)) * scale;
          const isSelected = n.pathKey === activeKey;
          const isHovered = i === hoveredIdx;

          if (isSelected || isHovered) {
            ctx.beginPath();
            ctx.arc(x, y, baseR + 10 + haloPulse * 8, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(79, 70, 229, ${0.12 + haloPulse * 0.12})`;
            ctx.fill();
          }

          ctx.beginPath();
          ctx.arc(x, y, isHovered ? baseR * 1.15 : baseR, 0, Math.PI * 2);
          ctx.fillStyle = isSelected ? '#4F46E5' : NODE_COLORS[n.statusTone];
          ctx.fill();

          if (cam.k >= 0.65 || n.degree >= 3 || isSelected || isHovered) {
            ctx.font = isSelected
              ? '600 13px Inter, sans-serif'
              : '500 11px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = isSelected || isHovered ? '#111827' : '#6B7280';
            ctx.fillText(n.title, x, y + baseR + 15);
          }
        }

        ctx.restore();
      }

      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);

    const onMove = (ev: PointerEvent) => {
      const qt = quadtreeRef.current;
      if (!qt) return;
      const rect = canvas.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      const py = ev.clientY - rect.top;

      const cam = cameraRef.current;
      const wx = (px - cam.x) / cam.k;
      const wy = (py - cam.y) / cam.k;

      const found = qt.find(wx, wy, 22 / cam.k);
      const nextIdx = found !== undefined ? found : -1;
      if (nextIdx >= 0) {
        if (hoveredIdxRef.current !== nextIdx) {
          hoveredIdxRef.current = nextIdx;
          setHoveredNode(nodes[nextIdx] ?? null);
        }
        syncHoverCardPosition(nextIdx);
      } else if (hoveredIdxRef.current !== -1) {
        hoveredIdxRef.current = -1;
        setHoveredNode(null);
      }
    };

    const onClick = () => {
      const idx = hoveredIdxRef.current;
      if (idx >= 0 && nodes[idx]) {
        updateGraphFilter({ selectedNodePathKey: nodes[idx].pathKey });
      }
    };

    const onDblClick = () => {
      const idx = hoveredIdxRef.current;
      if (idx >= 0 && nodes[idx]) {
        void openNoteTab(nodes[idx].relPath);
      }
    };

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('click', onClick);
    canvas.addEventListener('dblclick', onDblClick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvasSel.on('.zoom', null);
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('dblclick', onDblClick);
    };
  }, [graph.snapshot, indexByKey, updateGraphFilter, openNoteTab]);

  const adjustZoom = (factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !zoomBehaviorRef.current) return;
    zoomBehaviorRef.current.scaleBy(select(canvas), factor);
  };

  const recenter = () => {
    const canvas = canvasRef.current;
    if (!canvas || !zoomBehaviorRef.current) return;
    zoomBehaviorRef.current.transform(select(canvas), zoomIdentity);
  };

  return (
    <main ref={containerRef} className="flex-1 relative bg-surface dot-grid overflow-hidden">
      <canvas ref={canvasRef} className="w-full h-full block cursor-grab active:cursor-grabbing" />

      {/* Floating Frosted-White Filter & Display Panel (Screen E lines 59-109) */}
      <aside
        aria-label="Graph filter and display controls"
        className="animate-popover absolute top-5 left-5 w-72 rounded-md glass-popover shadow-ambient p-gutter-md flex flex-col gap-gutter-md z-20"
      >
        <div className="flex items-center justify-between">
          <h1 className="font-title text-title-md text-on-surface">Filter &amp; Display</h1>
          <span className="font-mono text-mono-sm text-on-surface-variant tabular">
            {graph.snapshot.nodes.length} nodes
          </span>
        </div>

        <div className="flex items-center gap-2 rounded-sm bg-surface-container-low border hairline px-2.5 py-1.5">
          <Search size={14} strokeWidth={1.5} className="text-outline shrink-0" />
          <input
            type="text"
            value={graph.query}
            onChange={(e) => updateGraphFilter({ query: e.target.value })}
            placeholder="Filter by title or #tag..."
            className="w-full border-0 bg-transparent p-0 font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-0"
          />
        </div>

        <div className="flex flex-wrap gap-1">
          {tags.slice(0, 6).map((t) => {
            const active = graph.selectedTags.includes(t.tag);
            return (
              <TagChip
                key={t.tag}
                tag={t.tag}
                active={active}
                onClick={() =>
                  updateGraphFilter({
                    selectedTags: active
                      ? graph.selectedTags.filter((x) => x !== t.tag)
                      : [...graph.selectedTags, t.tag],
                  })
                }
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between pt-2 border-t hairline">
          <span className="inline-flex items-center gap-1.5 font-label text-label-sm text-on-surface">
            <Sparkle size={14} strokeWidth={1.5} className="text-primary" />
            <span>AI Suggested Links</span>
          </span>
          <Toggle
            checked={graph.includeSemantic}
            onChange={(v) => updateGraphFilter({ includeSemantic: v })}
            label="Toggle AI Suggested Links"
          />
        </div>

        <div className="flex items-center justify-between pt-2 border-t hairline">
          <span className="font-label text-label-sm text-on-surface">Show Orphan Notes</span>
          <Toggle
            checked={graph.includeOrphans}
            onChange={(v) => updateGraphFilter({ includeOrphans: v })}
            label="Toggle orphan notes"
          />
        </div>

        <div className="flex flex-col gap-3 pt-2 border-t hairline">
          <div className="space-y-1">
            <div className="flex justify-between font-label text-label-sm">
              <span className="text-on-surface-variant">Repel Force</span>
              <span className="font-mono text-mono-sm text-on-surface tabular">{graph.repelForce}%</span>
            </div>
            <Slider
              value={graph.repelForce}
              min={10}
              max={100}
              onChange={(v) => updateGraphFilter({ repelForce: v })}
              label="Repel Force"
            />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between font-label text-label-sm">
              <span className="text-on-surface-variant">Node Size</span>
              <span className="font-mono text-mono-sm text-on-surface tabular">{graph.nodeScale.toFixed(1)}x</span>
            </div>
            <Slider
              value={graph.nodeScale}
              min={0.6}
              max={2.0}
              step={0.1}
              onChange={(v) => updateGraphFilter({ nodeScale: v })}
              label="Node Size"
            />
          </div>
        </div>
      </aside>

      {/* Dynamic Hover Overlay Card synced via translate3d */}
      <div
        ref={hoverCardRef}
        hidden={!hoveredNode}
        className="pointer-events-none absolute top-0 left-0 w-64 rounded-md glass-popover shadow-ambient p-3 flex flex-col gap-1 z-30 will-change-transform"
      >
        {hoveredNode && (
          <>
            <span className="font-label text-label-sm text-primary">
              {hoveredNode.degree} links · {hoveredNode.aiLinkCount} AI
            </span>
            <span className="font-title text-title-md text-on-surface">{hoveredNode.title}</span>
            <span className="font-body text-body-md text-on-surface-variant line-clamp-2">
              {hoveredNode.excerpt}
            </span>
          </>
        )}
      </div>

      {/* Selected Node Card (Screen E lines 113-123) */}
      {selectedNode && (
        <article className="animate-popover absolute top-6 right-6 w-72 rounded-md glass-popover shadow-ambient p-gutter-md flex flex-col gap-2 z-20">
          <div className="flex items-center justify-between">
            <span className="px-2 py-0.5 rounded-sm bg-sky-tint text-on-sky-tint font-mono text-mono-sm">
              Selected Node
            </span>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular">
              {selectedNode.degree} links · {selectedNode.aiLinkCount} AI
            </span>
          </div>
          <h2 className="font-display text-headline-lg text-on-surface leading-snug">{selectedNode.title}</h2>
          <p className="font-body text-body-md text-on-surface-variant line-clamp-3">{selectedNode.excerpt}</p>
          <button
            type="button"
            onClick={() => void openNoteTab(selectedNode.relPath)}
            className="self-start font-label text-label-sm text-primary hover:underline"
          >
            Open in Editor →
          </button>
        </article>
      )}

      {/* Bottom-Right Zoom & Recenter Controls */}
      <div className="absolute bottom-6 right-6 rounded-full glass-popover shadow-ambient px-2 py-1 flex items-center gap-1 z-20">
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => adjustZoom(0.8)}
          className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container"
        >
          <Minus size={14} strokeWidth={1.5} />
        </button>
        <span ref={zoomPctRef} className="px-1.5 font-mono text-mono-sm text-on-surface tabular">
          100%
        </span>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => adjustZoom(1.25)}
          className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container"
        >
          <Plus size={14} strokeWidth={1.5} />
        </button>
        <span className="w-px h-4 bg-outline-variant mx-0.5" />
        <button
          type="button"
          aria-label="Recenter graph"
          onClick={recenter}
          className="w-7 h-7 rounded-full flex items-center justify-center text-primary hover:bg-sky-tint"
        >
          <Crosshair size={14} strokeWidth={1.5} />
        </button>
      </div>
    </main>
  );
}
