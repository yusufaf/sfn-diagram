import { isMarkerNode } from '../graph';
import type { LayoutDirection, StateNode } from '../types';
import type { PathPoint } from '../utils/pathSample';
import { centreOf, flowOf, frameOf, halfExtents } from './orthogonalRoute';

type Point = PathPoint;

const EPSILON = 1e-6;

/** -1 for the directions whose flow runs towards smaller coordinates (BT, RL), else 1. */
const flowSign = (layout: LayoutDirection): number => (layout === 'BT' || layout === 'RL' ? -1 : 1);

/** Space inserted along one axis: everything centred at or past `at` moves `amount` px downstream. */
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

/** Parameters for {@link crossLayoutOf}. */
export interface CrossLayoutOfParams {
    layout: LayoutDirection;
}

/**
 * The direction whose flow axis is `layout`'s cross axis: `LR` for TB and BT, `TB` for LR
 * and RL. Planning and applying a cut in that direction moves things across the flow,
 * always towards larger coordinates.
 *
 * @param params.layout - The layout direction
 * @returns The direction to measure and cut in across the flow
 *
 * @example
 * ```typescript
 * crossLayoutOf({ layout: 'BT' }); // 'LR'
 * ```
 */
export function crossLayoutOf(params: CrossLayoutOfParams): LayoutDirection {
    return frameOf({ layout: params.layout }).vertical ? 'LR' : 'TB';
}

/** Parameters for {@link planContainerClearance} and {@link planContainerSideClearance}. */
export interface PlanContainerClearanceParams {
    clearance: number;
    containers: StateNode[];
    layout: LayoutDirection;
    nodes: StateNode[];
}

/** Where a node or box lies along one axis, and the centres of the states it holds. */
interface Span {
    contentFirst: number;
    contentLast: number;
    end: number;
    first: number;
    last: number;
    start: number;
}

/** A node or box on both axes. `flow` is signed like {@link signedFlowOf}; `cross` is not. */
interface ClearanceRect {
    cross: Span;
    flow: Span;
    id: string;
}

interface MeasureParams {
    /** The nodes to take centres from: the node itself, or the ones inside a container. */
    leaves: StateNode[];
    node: StateNode;
}

interface SpanAlongParams extends MeasureParams {
    /** The direction whose flow axis to measure along. */
    axis: LayoutDirection;
}

interface RectPair {
    box: ClearanceRect;
    other: ClearanceRect;
}

/**
 * Every container box paired with each node or box that is neither inside it nor around
 * it. A container with no state inside it is skipped: its box is not placed around
 * anything. Two boxes come up twice, once from each side. Yielded one at a time, because
 * there is a pair for every box and node.
 */
function* unrelatedPairs(params: PlanContainerClearanceParams): Generator<RectPair> {
    const { containers, layout, nodes } = params;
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

    const crossLayout = crossLayoutOf({ layout });
    const spanAlong = ({ axis, leaves, node }: SpanAlongParams): Span => {
        const centreAlong = (item: StateNode): number => signedFlowOf({ layout: axis, point: centreOf({ node: item }) });
        const centre = centreAlong(node);
        const { halfFlow } = halfExtents({ frame: frameOf({ layout: axis }), node });
        const centres = leaves.map(centreAlong);
        const content = leaves.filter((leaf) => !isMarkerNode(leaf)).map(centreAlong);
        const contentCentres = content.length > 0 ? content : centres;
        return {
            contentFirst: Math.min(...contentCentres),
            contentLast: Math.max(...contentCentres),
            end: centre + halfFlow,
            first: Math.min(...centres),
            last: Math.max(...centres),
            start: centre - halfFlow,
        };
    };
    const rectOf = (measured: MeasureParams): ClearanceRect => ({
        cross: spanAlong({ ...measured, axis: crossLayout }),
        flow: spanAlong({ ...measured, axis: layout }),
        id: measured.node.id,
    });

    const rects = nodes.map((node) => rectOf({ leaves: [node], node }));
    const boxRects: ClearanceRect[] = [];
    for (const container of containers) {
        const leaves = [...descendantsOf(container.id)]
            .map((id) => nodesById.get(id))
            .filter((node): node is StateNode => node !== undefined);
        if (leaves.every(isMarkerNode)) continue;
        boxRects.push(rectOf({ leaves, node: container }));
    }

    for (const box of boxRects) {
        const inside = descendants.get(box.id);
        for (const other of [...rects, ...boxRects]) {
            if (other.id === box.id || inside?.has(other.id) || descendants.get(other.id)?.has(box.id)) continue;
            yield { box, other };
        }
    }
}

/** Two spans on one axis that must end up `clearance` apart, and where to cut between them. */
interface ClearancePair {
    at: number;
    earlier: Span;
    later: Span;
}

interface PlanCutsParams {
    clearance: number;
    pairs: ClearancePair[];
}

/**
 * The cuts that give every pair its clearance. Each pair short of it gets the missing
 * space at its `at`, less any space an earlier cut already put between the two.
 */
function planCuts(params: PlanCutsParams): FlowCut[] {
    const { clearance, pairs } = params;
    const shortfalls = pairs
        .map((pair) => ({ ...pair, need: clearance - (pair.later.start - pair.earlier.end) }))
        .filter((pair) => pair.need > EPSILON)
        .sort((left, right) => left.at - right.at);
    const amounts = new Map<number, number>();
    for (const { at, earlier, later, need } of shortfalls) {
        let credit = 0;
        for (const [cutAt, amount] of amounts) {
            if (cutAt > earlier.contentLast + EPSILON && cutAt <= later.contentFirst + EPSILON) credit += amount;
        }
        const deficit = need - credit;
        if (deficit > EPSILON) amounts.set(at, (amounts.get(at) ?? 0) + deficit);
    }
    return [...amounts].map(([at, amount]) => ({ amount, at })).sort((left, right) => left.at - right.at);
}

interface SpanPair {
    left: Span;
    right: Span;
}

/** How much two spans overlap; negative when they are that far apart. */
const overlapOf = ({ left, right }: SpanPair): number =>
    Math.min(left.end, right.end) - Math.max(left.start, right.start);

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
    const pairs: ClearancePair[] = [];
    for (const { box, other } of unrelatedPairs(params)) {
        if (overlapOf({ left: box.cross, right: other.cross }) <= EPSILON) continue;
        if (other.flow.last < box.flow.first) pairs.push({ at: box.flow.first, earlier: other.flow, later: box.flow });
        else if (box.flow.last < other.flow.first) {
            pairs.push({ at: other.flow.first, earlier: box.flow, later: other.flow });
        }
    }
    return planCuts({ clearance: params.clearance, pairs });
}

/**
 * Plan the space to insert across the flow axis so that no container box comes closer
 * than `clearance` to a state or box beside it.
 *
 * dagre keeps `nodeSeparation` between the states on a layer, but a box reaches past its
 * own states: by its padding, by a header wider than they are, and past the narrow layers
 * to its widest one. This takes every state or box that shares a layer with a box, comes
 * within the clearance of it along the flow, and is neither inside it nor around it. Each
 * pair short of the clearance gets the missing space at the later one's first state.
 *
 * A cut moves everything past it, so it can only part two things whose states lie wholly
 * to either side of each other. A neighbour dagre placed between a container's own states
 * is left where it is.
 *
 * @param params.clearance - Least gap, in px, a box should keep across the flow axis
 * @param params.containers - The container boxes, from the layout's bounds pass
 * @param params.layout - The layout direction
 * @param params.nodes - The positioned states, satellites and markers dagre laid out
 * @returns The cuts in {@link crossLayoutOf} coordinates; empty when every box has room
 *
 * @example
 * ```typescript
 * const cuts = planContainerSideClearance({ clearance: 10, containers, layout: 'TB', nodes });
 * // [{ amount: 52, at: 368 }] when a box covers 42 px of a catch handler centred at x 368
 * ```
 */
export function planContainerSideClearance(params: PlanContainerClearanceParams): FlowCut[] {
    const { clearance } = params;
    const pairs: ClearancePair[] = [];
    for (const { box, other } of unrelatedPairs(params)) {
        if (other.flow.last < box.flow.first || box.flow.last < other.flow.first) continue;
        if (overlapOf({ left: box.flow, right: other.flow }) <= EPSILON - clearance) continue;
        const [earlier, later] =
            box.cross.contentFirst < other.cross.contentFirst ? [box.cross, other.cross] : [other.cross, box.cross];
        if (later.contentFirst - earlier.contentLast <= EPSILON) continue;
        // Cut before the later one's end markers too, so they move with its states.
        const at = later.first - earlier.contentLast > EPSILON ? later.first : later.contentFirst;
        pairs.push({ at, earlier, later });
    }
    return planCuts({ clearance, pairs });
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
