import { isMarkerNode } from '../graph';
import type { LayoutDirection, StateNode } from '../types';
import type { PathPoint } from '../utils/pathSample';
import { centreOf, crossOf, flowOf, frameOf, halfExtents } from './orthogonalRoute';

type Point = PathPoint;

const EPSILON = 1e-6;

/** -1 for the directions whose flow runs towards smaller coordinates (BT, RL), else 1. */
const flowSign = (layout: LayoutDirection): number => (layout === 'BT' || layout === 'RL' ? -1 : 1);

/** Space inserted along the flow axis: every layer from `at` on moves `amount` px downstream. */
export interface FlowCut {
    amount: number;
    at: number;
}

/** Parameters for {@link signedFlowOf}. */
export interface SignedFlowOfParams {
    layout: LayoutDirection;
    point: Point;
}

/**
 * A point's coordinate along the flow axis, signed so it increases downstream in every
 * direction: `y` in TB, `-y` in BT, `x` in LR, `-x` in RL.
 *
 * @param params.layout - The layout direction
 * @param params.point - The point to read
 * @returns The signed flow coordinate
 *
 * @example
 * ```typescript
 * signedFlowOf({ layout: 'BT', point: { x: 3, y: 7 } }); // -7
 * ```
 */
export function signedFlowOf(params: SignedFlowOfParams): number {
    const { layout, point } = params;
    return flowSign(layout) * flowOf({ frame: frameOf({ layout }), point });
}

/** Parameters for {@link planContainerClearance}. */
export interface PlanContainerClearanceParams {
    clearance: number;
    containers: StateNode[];
    layout: LayoutDirection;
    nodes: StateNode[];
}

/** A node or box along the flow axis, with the layers its content occupies. */
interface FlowRect {
    contentFirst: number;
    contentLast: number;
    crossEnd: number;
    crossStart: number;
    first: number;
    flowEnd: number;
    flowStart: number;
    id: string;
    last: number;
}

interface RectOfParams {
    layers: Pick<FlowRect, 'contentFirst' | 'contentLast' | 'first' | 'last'>;
    node: StateNode;
}

interface ClearancePair {
    earlier: FlowRect;
    later: FlowRect;
}

/**
 * Plan the space to insert along the flow axis so that no container box comes closer
 * than `clearance` to a state or box before or after it.
 *
 * dagre ranks only the states inside a container; the box, with its padding and header,
 * is drawn around them afterwards, so dagre never reserves room for it and nested boxes
 * at a branch boundary stack their padding into the neighbouring rank. This measures
 * every box against each state or box that overlaps it across the flow axis, sits on
 * other layers, and is neither inside it nor around it. Each pair short of the clearance
 * gets the missing space just before the later one's first layer, less any space an
 * earlier cut already put between the two.
 *
 * A container with no state inside it (only markers, or nothing laid out) is skipped:
 * its box is not placed around anything.
 *
 * @param params.clearance - Least gap, in px, a box should keep along the flow axis
 * @param params.containers - The container boxes, from the layout's bounds pass
 * @param params.layout - The layout direction
 * @param params.nodes - The positioned states, satellites and markers dagre laid out
 * @returns The cuts, sorted by signed flow position; empty when every box has room
 *
 * @example
 * ```typescript
 * const cuts = planContainerClearance({ clearance: 10, containers, layout: 'TB', nodes });
 * // [{ amount: 20, at: 140 }] when a Map's box starts 10 px into the state before it
 * ```
 */
export function planContainerClearance(params: PlanContainerClearanceParams): FlowCut[] {
    const { clearance, containers, layout, nodes } = params;
    const frame = frameOf({ layout });
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const containersById = new Map(containers.map((container) => [container.id, container]));

    const descendants = new Map<string, Set<string>>();
    const descendantsOf = (id: string): Set<string> => {
        const cached = descendants.get(id);
        if (cached) return cached;
        const found = new Set<string>();
        descendants.set(id, found);
        for (const childId of containersById.get(id)?.children ?? []) {
            found.add(childId);
            if (containersById.has(childId)) {
                for (const nested of descendantsOf(childId)) found.add(nested);
            }
        }
        return found;
    };
    for (const container of containers) descendantsOf(container.id);

    const centreFlow = (node: StateNode): number => signedFlowOf({ layout, point: centreOf({ node }) });
    const rectOf = ({ layers, node }: RectOfParams): FlowRect => {
        const centre = centreFlow(node);
        const cross = crossOf({ frame, point: centreOf({ node }) });
        const { halfCross, halfFlow } = halfExtents({ frame, node });
        return {
            ...layers,
            crossEnd: cross + halfCross,
            crossStart: cross - halfCross,
            flowEnd: centre + halfFlow,
            flowStart: centre - halfFlow,
            id: node.id,
        };
    };

    const rects = nodes.map((node) => {
        const centre = centreFlow(node);
        return rectOf({ layers: { contentFirst: centre, contentLast: centre, first: centre, last: centre }, node });
    });
    const boxRects: FlowRect[] = [];
    for (const container of containers) {
        const leaves = [...(descendants.get(container.id) ?? [])]
            .map((id) => nodesById.get(id))
            .filter((node): node is StateNode => node !== undefined);
        const content = leaves.filter((node) => !isMarkerNode(node));
        if (content.length === 0) continue;
        const layers = leaves.map(centreFlow);
        const contentLayers = content.map(centreFlow);
        boxRects.push(
            rectOf({
                layers: {
                    contentFirst: Math.min(...contentLayers),
                    contentLast: Math.max(...contentLayers),
                    first: Math.min(...layers),
                    last: Math.max(...layers),
                },
                node: container,
            }),
        );
    }

    const pairs: ClearancePair[] = [];
    for (const box of boxRects) {
        const inside = descendants.get(box.id);
        for (const other of [...rects, ...boxRects]) {
            if (other.id === box.id || inside?.has(other.id) || descendants.get(other.id)?.has(box.id)) continue;
            const crossOverlap = Math.min(box.crossEnd, other.crossEnd) - Math.max(box.crossStart, other.crossStart);
            if (crossOverlap <= EPSILON) continue;
            if (other.last < box.first) pairs.push({ earlier: other, later: box });
            else if (box.last < other.first) pairs.push({ earlier: box, later: other });
        }
    }

    const shortfalls = pairs
        .map((pair) => ({ ...pair, need: clearance - (pair.later.flowStart - pair.earlier.flowEnd) }))
        .filter((pair) => pair.need > EPSILON)
        .sort((left, right) => left.later.first - right.later.first);
    const amounts = new Map<number, number>();
    for (const { earlier, later, need } of shortfalls) {
        let credit = 0;
        for (const [at, amount] of amounts) {
            if (at > earlier.contentLast && at <= later.contentFirst) credit += amount;
        }
        const deficit = need - credit;
        if (deficit > EPSILON) amounts.set(later.first, (amounts.get(later.first) ?? 0) + deficit);
    }
    return [...amounts].map(([at, amount]) => ({ amount, at })).sort((left, right) => left.at - right.at);
}

/** Parameters for {@link flowShiftAt}. */
export interface FlowShiftAtParams {
    cuts: FlowCut[];
    flow: number;
}

/**
 * How far downstream a point at signed flow `flow` moves: the sum of every cut at or
 * before it.
 *
 * @param params.cuts - The planned cuts
 * @param params.flow - The point's signed flow coordinate, before any shift
 * @returns The downstream shift in px
 *
 * @example
 * ```typescript
 * flowShiftAt({ cuts: [{ amount: 30, at: 100 }], flow: 120 }); // 30
 * ```
 */
export function flowShiftAt(params: FlowShiftAtParams): number {
    const { cuts, flow } = params;
    return cuts.reduce((total, cut) => (cut.at <= flow + EPSILON ? total + cut.amount : total), 0);
}

/** Parameters for {@link rawShiftAt}. */
export interface RawShiftAtParams {
    cuts: FlowCut[];
    flow: number;
    layout: LayoutDirection;
}

/**
 * The amount to add to a point's raw x or y coordinate.
 *
 * In TB and LR this is the downstream shift. In BT and RL, where downstream is towards
 * smaller coordinates, it is the total of every cut less the downstream shift: the same
 * spacing, translated so the downstream end stays put and the upstream end moves away
 * from the origin. No coordinate ever decreases, so nothing is pushed below the margin.
 *
 * @param params.cuts - The planned cuts
 * @param params.flow - The point's signed flow coordinate, before any shift
 * @param params.layout - The layout direction
 * @returns The change to the raw coordinate along the flow axis, never negative
 *
 * @example
 * ```typescript
 * rawShiftAt({ cuts: [{ amount: 30, at: 100 }], flow: 120, layout: 'BT' }); // 0
 * rawShiftAt({ cuts: [{ amount: 30, at: 100 }], flow: 80, layout: 'BT' }); // 30
 * ```
 */
export function rawShiftAt(params: RawShiftAtParams): number {
    const { cuts, flow, layout } = params;
    const shift = flowShiftAt({ cuts, flow });
    if (flowSign(layout) > 0) return shift;
    return cuts.reduce((total, cut) => total + cut.amount, 0) - shift;
}

/** Parameters for {@link shiftPointAlongFlow}. */
export interface ShiftPointAlongFlowParams {
    cuts: FlowCut[];
    layout: LayoutDirection;
    point: Point;
}

/**
 * Move a free point, such as an edge bend or a label, by the shift at its own position.
 *
 * @param params.cuts - The planned cuts
 * @param params.layout - The layout direction
 * @param params.point - The point, before any shift
 * @returns The moved point, or the same object when it doesn't move
 *
 * @example
 * ```typescript
 * shiftPointAlongFlow({ cuts: [{ amount: 20, at: 150 }], layout: 'TB', point: { x: 0, y: 150 } });
 * // { x: 0, y: 170 }
 * ```
 */
export function shiftPointAlongFlow(params: ShiftPointAlongFlowParams): Point {
    const { cuts, layout, point } = params;
    return movePoint({ delta: rawShiftAt({ cuts, flow: signedFlowOf({ layout, point }), layout }), layout, point });
}

/** Parameters for {@link shiftNodeAlongFlow}. */
export interface ShiftNodeAlongFlowParams {
    cuts: FlowCut[];
    layout: LayoutDirection;
    node: StateNode;
}

/**
 * Move a positioned node by the shift at its centre.
 *
 * @param params.cuts - The planned cuts
 * @param params.layout - The layout direction
 * @param params.node - The node, before any shift
 * @returns A moved copy, or the same object when it doesn't move
 *
 * @example
 * ```typescript
 * shiftNodeAlongFlow({ cuts, layout: 'TB', node }); // node with y moved down by the cuts above it
 * ```
 */
export function shiftNodeAlongFlow(params: ShiftNodeAlongFlowParams): StateNode {
    const { cuts, layout, node } = params;
    const delta = rawShiftAt({ cuts, flow: signedFlowOf({ layout, point: centreOf({ node }) }), layout });
    if (delta === 0) return node;
    const moved = movePoint({ delta, layout, point: centreOf({ node }) });
    return { ...node, x: moved.x, y: moved.y };
}

/** Parameters for {@link shiftEdgePoints}. */
export interface ShiftEdgePointsParams {
    cuts: FlowCut[];
    layout: LayoutDirection;
    points: Point[];
    sourceFlow: number;
    targetFlow: number;
}

/**
 * Move a dagre-routed edge's points with the layout.
 *
 * The endpoints sit on their nodes' boundaries, which a threshold on the point's own
 * position could put on the wrong side of a cut, so they move with their node's centre.
 * Interior points sit on layer centres and move by their own position.
 *
 * @param params.cuts - The planned cuts
 * @param params.layout - The layout direction
 * @param params.points - The edge's points, before any shift
 * @param params.sourceFlow - The source node's signed flow centre, before any shift
 * @param params.targetFlow - The target node's signed flow centre, before any shift
 * @returns The moved points, or the same array when there are no cuts
 *
 * @example
 * ```typescript
 * shiftEdgePoints({ cuts, layout: 'TB', points: dagEdge.points, sourceFlow: 50, targetFlow: 240 });
 * ```
 */
export function shiftEdgePoints(params: ShiftEdgePointsParams): Point[] {
    const { cuts, layout, points, sourceFlow, targetFlow } = params;
    if (cuts.length === 0) return points;
    return points.map((point, index) => {
        if (index === 0) return movePoint({ delta: rawShiftAt({ cuts, flow: sourceFlow, layout }), layout, point });
        if (index === points.length - 1) {
            return movePoint({ delta: rawShiftAt({ cuts, flow: targetFlow, layout }), layout, point });
        }
        return shiftPointAlongFlow({ cuts, layout, point });
    });
}

interface MovePointParams {
    delta: number;
    layout: LayoutDirection;
    point: Point;
}

function movePoint(params: MovePointParams): Point {
    const { delta, layout, point } = params;
    if (delta === 0) return point;
    return frameOf({ layout }).vertical ? { ...point, y: point.y + delta } : { ...point, x: point.x + delta };
}
