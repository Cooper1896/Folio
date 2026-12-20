import { forceCenter, forceCollide, forceLink, forceManyBody, forceRadial, forceSimulation } from 'd3-force';

interface WorkerNode {
  index: number;
  degree: number;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
}

interface WorkerEdge {
  source: number;
  target: number;
  kind: 'wiki' | 'semantic';
}

type WorkerInMessage =
  | {
      type: 'init';
      nodes: WorkerNode[];
      edges: WorkerEdge[];
      repelForce: number;
      nodeScale: number;
      width: number;
      height: number;
    }
  | {
      type: 'updateForces';
      repelForce: number;
      nodeScale: number;
    };

let sim: ReturnType<typeof forceSimulation<WorkerNode>> | null = null;
let currentNodes: WorkerNode[] = [];
let currentWidth = 1000;
let currentHeight = 700;

function chargeStrength(repelForce: number): number {
  return -180 - (repelForce / 100) * 420;
}

function collideRadius(d: WorkerNode, nodeScale: number): number {
  return Math.min(14, Math.max(6, 5 + Math.sqrt(d.degree) * 2.2)) * nodeScale + 22;
}

function emitCoords(done: boolean): void {
  const coords = new Float32Array(currentNodes.length * 2);
  for (let i = 0; i < currentNodes.length; i++) {
    coords[i * 2] = currentNodes[i].x ?? currentWidth / 2;
    coords[i * 2 + 1] = currentNodes[i].y ?? currentHeight / 2;
  }
  self.postMessage({ coords, done }, { transfer: [coords.buffer] });
}

self.onmessage = (ev: MessageEvent<WorkerInMessage>) => {
  const msg = ev.data;

  if (msg.type === 'updateForces') {
    if (!sim) return;
    sim
      .force('charge', forceManyBody().strength(chargeStrength(msg.repelForce)))
      .force(
        'collide',
        forceCollide<WorkerNode>().radius((d) => collideRadius(d, msg.nodeScale)),
      );
    sim.alpha(Math.max(sim.alpha(), 0.35)).restart();
    return;
  }

  const { nodes, edges, repelForce, nodeScale, width, height } = msg;
  if (sim) sim.stop();

  currentWidth = width;
  currentHeight = height;
  currentNodes = nodes.map((n, i) => ({
    ...n,
    index: i,
    x: n.x ?? width / 2 + Math.cos((i / Math.max(1, nodes.length)) * Math.PI * 2) * 180,
    y: n.y ?? height / 2 + Math.sin((i / Math.max(1, nodes.length)) * Math.PI * 2) * 140,
  }));

  sim = forceSimulation(currentNodes)
    .force(
      'link',
      forceLink<WorkerNode, WorkerEdge>(edges)
        .distance((d) => (d.kind === 'semantic' ? 150 : 122))
        .strength((d) => (d.kind === 'semantic' ? 0.22 : 0.7)),
    )
    .force('charge', forceManyBody().strength(chargeStrength(repelForce)))
    .force(
      'collide',
      forceCollide<WorkerNode>().radius((d) => collideRadius(d, nodeScale)),
    )
    .force('center', forceCenter(width / 2, height / 2))
    .force('radial', forceRadial(220, width / 2, height / 2).strength(0.05))
    .alphaDecay(0.032)
    .on('tick', () => {
      emitCoords((sim?.alpha() ?? 0) < 0.008);
    })
    .on('end', () => {
      emitCoords(true);
    });
};
