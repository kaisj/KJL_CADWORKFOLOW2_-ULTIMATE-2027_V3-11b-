import { useRef } from 'react';
import { LayoutGrid } from 'lucide-react';
import { catColor, nodeDef } from '../../catalog';
import type { WEdge, WNode } from '../../engine';

interface Props {
  nodes: WNode[];
  edges: WEdge[];
  nodeWidth: number;
  nodeHeight: (n: WNode) => number;
  view: { x: number; y: number; k: number };
  viewportSize: { w: number; h: number };
  onCenterWorld: (wx: number, wy: number) => void;
}

export function InteractiveMinimap({ nodes, edges, nodeWidth, nodeHeight, view, viewportSize, onCenterWorld }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);

  // Compute dynamic world bounds so minimap scales gracefully to any graph size
  let minX = -60, minY = -40, maxX = 1350, maxY = 760;
  for (const n of nodes) {
    minX = Math.min(minX, n.x - 100);
    minY = Math.min(minY, n.y - 80);
    maxX = Math.max(maxX, n.x + nodeWidth + 120);
    maxY = Math.max(maxY, n.y + nodeHeight(n) + 100);
  }
  const vpX = -view.x / view.k;
  const vpY = -view.y / view.k;
  const vpW = viewportSize.w / view.k;
  const vpH = viewportSize.h / view.k;
  minX = Math.min(minX, vpX - 40);
  minY = Math.min(minY, vpY - 40);
  maxX = Math.max(maxX, vpX + vpW + 40);
  maxY = Math.max(maxY, vpY + vpH + 40);

  const worldW = Math.max(400, maxX - minX);
  const worldH = Math.max(260, maxY - minY);

  const panToClient = (cx: number, cy: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return;
    const wx = minX + ((cx - r.left) / r.width) * worldW;
    const wy = minY + ((cy - r.top) / r.height) * worldH;
    onCenterWorld(wx, wy);
  };

  const onDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    panToClient(e.clientX, e.clientY);
    const move = (ev: PointerEvent) => panToClient(ev.clientX, ev.clientY);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const byId = new Map(nodes.map(n => [n.id, n]));

  return (
    <div
      data-overlay="1"
      onPointerDown={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
      className="kjl-glass-strong hidden md:block absolute right-3 bottom-3 z-10 w-[184px] rounded-xl border border-slate-700/70 p-2 select-none"
    >
      <div className="text-[8.5px] font-bold uppercase tracking-wider text-slate-400 px-0.5 pb-1 flex items-center justify-between">
        <span className="inline-flex items-center gap-1"><LayoutGrid size={9} className="text-cyan-300" />Minimap</span>
        <span className="font-mono text-slate-500 tabular-nums">{nodes.length} · {edges.length}</span>
      </div>
      <svg
        ref={svgRef}
        onPointerDown={onDown}
        viewBox={`${minX} ${minY} ${worldW} ${worldH}`}
        preserveAspectRatio="none"
        className="w-full h-[94px] rounded-lg cursor-crosshair bg-[#08101e]"
      >
        {edges.map(e => {
          const a = byId.get(e.from);
          const b = byId.get(e.to);
          if (!a || !b) return null;
          return (
            <line
              key={e.id}
              x1={a.x + nodeWidth}
              y1={a.y + 42}
              x2={b.x}
              y2={b.y + 42}
              stroke="var(--kjl-border-strong)"
              strokeWidth={Math.max(4, worldW / 240)}
            />
          );
        })}
        {nodes.map(n => (
          <rect
            key={n.id}
            x={n.x}
            y={n.y}
            width={nodeWidth}
            height={nodeHeight(n)}
            rx={16}
            fill={catColor(nodeDef(n.defId).cat)}
            opacity={n.state === 'error' ? 1 : 0.85}
          />
        ))}
        {viewportSize.w > 0 && (
          <rect
            x={vpX}
            y={vpY}
            width={vpW}
            height={vpH}
            rx={12}
            fill="var(--kjl-accent-soft)"
            stroke="var(--kjl-accent)"
            strokeWidth={Math.max(6, worldW / 180)}
          />
        )}
      </svg>
    </div>
  );
}
