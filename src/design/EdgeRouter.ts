/**
 * Routage géométrique OOP des connexions nodales (Strategy pattern).
 * Calcule le tracé SVG (d) et le point milieu pour l'action de déconnexion.
 */
import type { EdgeStyle } from './WorkspacePrefs';

export interface EdgeGeometry {
  d: string;
  midX: number;
  midY: number;
}

export interface IEdgePathStrategy {
  compute(x1: number, y1: number, x2: number, y2: number): EdgeGeometry;
}

export class BezierEdgeStrategy implements IEdgePathStrategy {
  public compute(x1: number, y1: number, x2: number, y2: number): EdgeGeometry {
    const dx = Math.abs(x2 - x1);
    const dy = Math.abs(y2 - y1);
    const curve = Math.max(52, Math.min(200, dx * 0.48 + (x2 < x1 ? Math.min(120, dy * 0.25 + 60) : 0)));
    const cx1 = x1 + curve;
    const cx2 = x2 - curve;
    return {
      d: `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`,
      midX: 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2,
      midY: 0.5 * (y1 + y2),
    };
  }
}

export class SmoothStepEdgeStrategy implements IEdgePathStrategy {
  public compute(x1: number, y1: number, x2: number, y2: number): EdgeGeometry {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const dy = y2 - y1;
    const dx = x2 - x1;
    if (Math.abs(dy) < 2 && dx >= 0) {
      return { d: `M ${x1} ${y1} L ${x2} ${y2}`, midX: mx, midY: my };
    }
    if (dx < 24) {
      const pad = 28;
      const r = Math.min(10, Math.abs(dy) / 4);
      const sy = dy >= 0 ? 1 : -1;
      const d = [
        `M ${x1} ${y1}`,
        `L ${x1 + pad - r} ${y1}`,
        `Q ${x1 + pad} ${y1} ${x1 + pad} ${y1 + sy * r}`,
        `L ${x1 + pad} ${my - sy * r}`,
        `Q ${x1 + pad} ${my} ${x1 + pad - r} ${my}`,
        `L ${x2 - pad + r} ${my}`,
        `Q ${x2 - pad} ${my} ${x2 - pad} ${my + sy * r}`,
        `L ${x2 - pad} ${y2 - sy * r}`,
        `Q ${x2 - pad} ${y2} ${x2 - pad + r} ${y2}`,
        `L ${x2} ${y2}`,
      ].join(' ');
      return { d, midX: mx, midY: my };
    }
    const r = Math.min(12, Math.abs(dx) / 2, Math.abs(dy) / 2);
    const sy = dy >= 0 ? 1 : -1;
    const d = [
      `M ${x1} ${y1}`,
      `L ${mx - r} ${y1}`,
      `Q ${mx} ${y1} ${mx} ${y1 + sy * r}`,
      `L ${mx} ${y2 - sy * r}`,
      `Q ${mx} ${y2} ${mx + r} ${y2}`,
      `L ${x2} ${y2}`,
    ].join(' ');
    return { d, midX: mx, midY: my };
  }
}

export class StraightEdgeStrategy implements IEdgePathStrategy {
  public compute(x1: number, y1: number, x2: number, y2: number): EdgeGeometry {
    return {
      d: `M ${x1} ${y1} L ${x2} ${y2}`,
      midX: (x1 + x2) / 2,
      midY: (y1 + y2) / 2,
    };
  }
}

export class EdgeRouter {
  private readonly strategies: Record<EdgeStyle, IEdgePathStrategy> = {
    bezier: new BezierEdgeStrategy(),
    smoothstep: new SmoothStepEdgeStrategy(),
    straight: new StraightEdgeStrategy(),
  };

  public route(style: EdgeStyle, x1: number, y1: number, x2: number, y2: number): EdgeGeometry {
    return (this.strategies[style] ?? this.strategies.bezier).compute(x1, y1, x2, y2);
  }
}

export const edgeRouter = new EdgeRouter();
