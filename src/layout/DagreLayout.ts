import dagre from '@dagrejs/dagre';
import { getNodeSubLabel, getNodeSubLabelParts } from '../constants/labels';
import {
    CONTAINER_HEADER_HEIGHT,
    COLLAPSE_CONTROL_GAP,
    COLLAPSE_CONTROL_SIZE,
    CONTAINER_CLEARANCE,
    CONTAINER_HEADER_PADDING_X,
    CONTAINER_MAX_HEADER_WIDTH,
    CONTAINER_PADDING,
    getContainerHeaderFontSizes,
    isBottomHeaderLayout,
} from '../constants';
import { getTheme } from '../config/themes';
import {
    CATCH_LANE_MIN_RANK_SEPARATION,
    CATCH_LANE_MIN_SOURCES,
    findLaneCollisions,
    routeCatchLanes,
    selectLaneCatchEdges,
} from './catchLanes';
import { type ContainerEndLink, findRejoiningCatchEdges, selectContainerEndLinks } from './containerCatchEdges';
import {
    type FlowCut,
    crossLayoutOf,
    planContainerClearance,
    planContainerSideClearance,
    shiftEdgePoints,
    shiftNodeAlongFlow,
    shiftPointAlongFlow,
    signedFlowOf,
} from './containerClearance';
import { measureEdgeLabel } from './edgeLabel';
import { centreOf } from './orthogonalRoute';
import { isMarkerNode, isOpenContainer } from '../graph';
import { estimateTextWidth } from '../utils/textMeasure';
import type {
    StateNode,
    GraphEdge,
    DiagramOptions,
    ResolvedTheme,
    LayoutDirection,
} from '../types';

/** Self-loop arc geometry. Each additional loop on a node nests one step further out. */
const LOOP_BASE_REACH = 40;
const LOOP_REACH_STEP = 22;
const LOOP_BASE_SPREAD = 12;
const LOOP_SPREAD_STEP = 5;

/** A node's box side, used to anchor an edge on whichever side the graph's flow crosses. */
type FlowSide = 'top' | 'bottom' | 'left' | 'right';

/** The side flow enters a node/container from, given the graph's layout direction. */
function entrySideFor(rankdir: LayoutDirection): FlowSide {
    switch (rankdir) {
        case 'BT':
            return 'bottom';
        case 'LR':
            return 'left';
        case 'RL':
            return 'right';
        case 'TB':
        default:
            return 'top';
    }
}

function oppositeSide(side: FlowSide): FlowSide {
    switch (side) {
        case 'top':
            return 'bottom';
        case 'bottom':
            return 'top';
        case 'left':
            return 'right';
        case 'right':
            return 'left';
    }
}

/** Parameters for {@link sidePoint}. */
interface SidePointParams {
    node: StateNode;
    side: FlowSide;
}

/** The point at the middle of a node's box on the given side. */
function sidePoint(params: SidePointParams): { x: number; y: number } {
    const { node, side } = params;
    const x = node.x || 0;
    const y = node.y || 0;
    const halfWidth = (node.width || 0) / 2;
    const halfHeight = (node.height || 0) / 2;
    switch (side) {
        case 'top':
            return { x, y: y - halfHeight };
        case 'bottom':
            return { x, y: y + halfHeight };
        case 'left':
            return { x: x - halfWidth, y };
        case 'right':
            return { x: x + halfWidth, y };
    }
}

/** Parameters for {@link insetFromSide}. */
interface InsetFromSideParams {
    amount: number;
    point: { x: number; y: number };
    // Only ever called for the container header band, which lives on the top or
    // bottom side (see isBottomHeaderLayout) - never left/right.
    side: 'top' | 'bottom';
}

/** Nudge a top/bottom side point inward, toward the node's centre, by `amount`. */
function insetFromSide(params: InsetFromSideParams): { x: number; y: number } {
    const { amount, point, side } = params;
    return side === 'top'
        ? { x: point.x, y: point.y + amount }
        : { x: point.x, y: point.y - amount };
}

/** Parameters for {@link resolveEntryStates}. */
interface ResolveEntryStatesParams {
    /** The open container an edge enters. */
    containerId: string;
    /** Ids of every open container. None of them is a dagre node. */
    containerIds: Set<string>;
    /** Each open container's entry children: the targets of its visual-only child edges. */
    entryChildrenByContainer: Map<string, string[]>;
}

/**
 * The states an edge into `containerId` should be ranked onto, in entry order. An entry
 * child that is itself an open container is replaced by that container's own entry states,
 * all the way down: no open container is a dagre node, so ranking onto one would make dagre
 * create a dimensionless phantom node instead.
 */
function resolveEntryStates(params: ResolveEntryStatesParams): string[] {
    const { containerIds, entryChildrenByContainer } = params;
    const visited = new Set<string>();
    const resolve = (containerId: string): string[] => {
        if (visited.has(containerId)) return [];
        visited.add(containerId);
        return (entryChildrenByContainer.get(containerId) ?? []).flatMap((child) =>
            containerIds.has(child) ? resolve(child) : [child],
        );
    };
    return resolve(params.containerId);
}

/** How an edge takes part in dagre ranking. */
type RankRole = 'catch' | 'entry' | 'exit' | 'plain' | 'skip';

/** Parameters for {@link rankRoleOf}. */
interface RankRoleOfParams {
    /** Ids of every open container. None of them is a dagre node. */
    containerIds: Set<string>;
    edge: GraphEdge;
    isMarkerId: (id: string) => boolean;
}

/**
 * How dagre ranks an edge. An "entry" edge is redirected onto its container's entry states
 * (or its hub), an "exit" edge from its container's end markers, a "catch" edge leaves a
 * container for its handler and is ranked from the container's end markers and Fail states,
 * but only where dagre needs it (see findRejoiningCatchEdges and selectContainerEndLinks),
 * a "plain" edge is ranked as it is, and a "skip" edge is never ranked: a self-loop, or an
 * edge that touches an open container and is routed manually.
 *
 * Whatever an "exit" or `-> Next` edge leads to is ranked below the container's Fail states
 * as well, by the links selectContainerEndLinks picks.
 *
 * A visual-only edge is normally routed manually too, except between two states that are
 * not open containers: a collapsed container's `-> Next` edge relies on that, since the
 * end-marker edge that used to carry its ranking is removed with the container's contents.
 */
function rankRoleOf(params: RankRoleOfParams): RankRole {
    const { containerIds, edge, isMarkerId } = params;
    if (edge.from === edge.to) return 'skip';
    const fromIsContainer = containerIds.has(edge.from);
    const toIsContainer = containerIds.has(edge.to);
    if (edge.visualOnly && (fromIsContainer || toIsContainer)) return 'skip';
    if (fromIsContainer && !toIsContainer && isMarkerId(edge.to)) return 'exit';
    // Any other edge out of a container, such as a Map's into its ResultWriter, is drawn only.
    if (fromIsContainer) return edge.type === 'error' ? 'catch' : 'skip';
    if (toIsContainer) return 'entry';
    return 'plain';
}

// dagre's weight for the links that rank what follows a container below its Fail states.
// Every other edge weighs 1. A lighter link keeps a Fail one rank below the state that leads
// to it, where an equal one can pull it down to the end of the container. It must be a power
// of two: dagre's network simplex sums weights and compares the sums to zero, so a weight
// such as 0.1 that rounds makes it throw or never finish.
const FAIL_LINK_WEIGHT = 0.25;

/** Parameters for {@link resolveFailSources}. */
interface ResolveFailSourcesParams {
    containerId: string;
    nodesById: Map<string, StateNode>;
}

/** Every Fail inside an open container, at any depth. */
function resolveFailSources(params: ResolveFailSourcesParams): string[] {
    const { containerId, nodesById } = params;
    // A Fail ends its branch without reaching an end marker, so whatever follows the container
    // has to be ranked from it as well, or the box can stretch down past the state after it (#747).
    const sources: string[] = [];
    const visited = new Set([containerId]);
    const collectFails = (id: string): void => {
        for (const childId of nodesById.get(id)?.children ?? []) {
            const child = nodesById.get(childId);
            if (!child || visited.has(childId)) continue;
            visited.add(childId);
            if (isOpenContainer(child)) collectFails(childId);
            else if (child.type === 'Fail') sources.push(childId);
        }
    };
    collectFails(containerId);
    return sources;
}

/** Parameters for {@link planEntryHubs}. */
interface PlanEntryHubsParams {
    /** The end markers and Fail states of each open container. */
    catchSourcesByContainer: Map<string, string[]>;
    /** Ids of every open container. None of them is a dagre node. */
    containerIds: Set<string>;
    /** Every graph edge, before ranking filters them. */
    edges: GraphEdge[];
    /** The edges from an open container to its `Next` or a catch handler. */
    endEdges: GraphEdge[];
    /** Each open container's entry children: the targets of its visual-only child edges. */
    entryChildrenByContainer: Map<string, string[]>;
    /** Each open container's Fail states, from {@link resolveFailSources}. */
    failsByContainer: Map<string, string[]>;
    /** Ids of every graph node. A hub id never reuses one. */
    nodeIds: Set<string>;
}

/** The hub node an open container's incoming edges are ranked through. */
interface EntryHub {
    /** The states the hub ranks above, from {@link resolveEntryStates}. */
    entryStates: string[];
    /** The hub's dagre node id. */
    hubId: string;
}

/**
 * Pick the open containers whose incoming edges should be ranked through one hub node.
 *
 * The hub costs one rank, because dagre needs every edge to span a whole rank: a smaller
 * `minlen` crashes it. Only this shape gets a hub, so every other graph lays out as before.
 * A back edge reaches the hub reversed, from the hub to its source (see
 * findContainerBackEdges).
 */
function planEntryHubs(params: PlanEntryHubsParams): Map<string, EntryHub> {
    const {
        catchSourcesByContainer,
        containerIds,
        edges,
        endEdges,
        entryChildrenByContainer,
        failsByContainer,
        nodeIds,
    } = params;
    // Each edge into a container is redirected onto all of its entry states, so two or more
    // sources and two or more entry states make a complete bipartite set of edges. dagre splits
    // every edge with a dummy node half a rank down (`makeSpaceForEdgeLabels`), and Brandes-Koepf
    // then aligns a column through a crossing edge's dummy, which sits `edgesep` to the side.
    // Along a chain of Parallels those offsets add up, so each Parallel grows by `edgesep` for
    // every Parallel after it (#707). One zero-size hub per container has no crossing edges.

    // The same edges that reach the entry redirect in layoutWith's edge loop.
    const sourcesByContainer = new Map<string, Set<string>>();
    for (const edge of edges) {
        if (
            !edge.visualOnly &&
            edge.from !== edge.to &&
            containerIds.has(edge.to) &&
            !containerIds.has(edge.from)
        ) {
            const sources = sourcesByContainer.get(edge.to) ?? new Set<string>();
            sources.add(edge.from);
            sourcesByContainer.set(edge.to, sources);
        }
    }

    // The links out of another container lead here too. One without a Fail inside doesn't
    // count, so a machine without any lays out as before. Nor does a catch edge with only a
    // few links: a hub would add a rank for nothing.
    for (const edge of endEdges) {
        const ends = catchSourcesByContainer.get(edge.from) ?? [];
        if (!containerIds.has(edge.to) || !failsByContainer.get(edge.from)?.length) continue;
        if (edge.type === 'error' && ends.length < CATCH_LANE_MIN_SOURCES) continue;
        sourcesByContainer.set(edge.to, new Set([...(sourcesByContainer.get(edge.to) ?? []), ...ends]));
    }

    const takenIds = new Set(nodeIds);
    const hubs = new Map<string, EntryHub>();
    for (const [containerId, sources] of sourcesByContainer) {
        if (sources.size < 2) continue;
        const entryStates = resolveEntryStates({ containerId, containerIds, entryChildrenByContainer });
        if (entryStates.length < 2) continue;
        let hubId = `${containerId}#entry-hub`;
        while (takenIds.has(hubId)) hubId += '#';
        takenIds.add(hubId);
        hubs.set(containerId, { entryStates, hubId });
    }
    return hubs;
}

/** Parameters for {@link findContainerBackEdges}. */
interface FindContainerBackEdgesParams {
    /** The end markers and Fail states each open container's catch edges are ranked from. */
    catchSourcesByContainer: Map<string, string[]>;
    /** Ids of every open container. None of them is a dagre node. */
    containerIds: Set<string>;
    /** Every graph edge, before ranking filters them. */
    edges: GraphEdge[];
    /** Each open container's entry children: the targets of its visual-only child edges. */
    entryChildrenByContainer: Map<string, string[]>;
    /** Each open container's end markers, which its exit edges are ranked from. */
    exitMarkersByContainer: Map<string, string[]>;
    isMarkerId: (id: string) => boolean;
    /** Every graph node, in the order dagre receives the layout nodes. */
    nodes: StateNode[];
    /** Catch edges dagre never ranks, from {@link findRejoiningCatchEdges}. */
    rejoiningEdgeIds: Set<string>;
}

/**
 * Find the edges into a container with two or more entry states that close a loop, so they
 * can be ranked reversed, from the container to the edge's source.
 *
 * dagre breaks cycles with a depth-first search (`dfsFAS`) and reverses every edge that
 * reaches a node on its stack. An edge into a container is redirected onto each entry state,
 * and the open container is not a dagre node. So when that edge closes a loop, the search
 * enters the loop at the first entry state and reaches the others through the edge's source.
 * It then reverses an edge inside the other branches instead, and ranks them below the loop
 * (#712). This runs the same search with each container as one node, which picks the edge
 * into the container.
 *
 * A container with one entry state is left to dagre: its redirect is one edge, which dagre
 * already reverses, and reversing it here would move it in dagre's edge order and mirror
 * the layout.
 */
function findContainerBackEdges(params: FindContainerBackEdgesParams): Set<string> {
    const {
        catchSourcesByContainer,
        containerIds,
        edges,
        entryChildrenByContainer,
        exitMarkersByContainer,
        isMarkerId,
        nodes,
        rejoiningEdgeIds,
    } = params;
    const multiEntryContainers = new Set(
        [...containerIds].filter(
            (containerId) =>
                resolveEntryStates({ containerId, containerIds, entryChildrenByContainer }).length >= 2,
        ),
    );
    if (multiEntryContainers.size === 0) return new Set();

    const successors = new Map<string, Array<{ edgeId?: string; to: string }>>();
    const link = (target: { edgeId?: string; from: string; to: string }): void => {
        const { edgeId, from, to } = target;
        const targets = successors.get(from) ?? [];
        targets.push({ edgeId, to });
        successors.set(from, targets);
    };
    for (const [containerId, children] of entryChildrenByContainer) {
        for (const child of children) link({ from: containerId, to: child });
    }
    const catchEdges: GraphEdge[] = [];
    for (const edge of edges) {
        switch (rankRoleOf({ containerIds, edge, isMarkerId })) {
            case 'plain':
                link({ from: edge.from, to: edge.to });
                break;
            case 'exit':
                for (const marker of exitMarkersByContainer.get(edge.from) ?? []) {
                    link({ from: marker, to: edge.to });
                }
                break;
            case 'catch':
                if (!rejoiningEdgeIds.has(edge.id)) catchEdges.push(edge);
                break;
            case 'entry':
                link({ edgeId: edge.id, from: edge.from, to: edge.to });
                break;
            case 'skip':
                break;
        }
    }

    // Linked last, so the search follows the flow before any catch edge. Entering a loop
    // through a handler would pick the wrong edge to reverse.
    for (const edge of catchEdges) {
        for (const source of catchSourcesByContainer.get(edge.from) ?? []) {
            link({ from: source, to: edge.to });
        }
    }

    const backEdgeIds = new Set<string>();
    const visited = new Set<string>();
    const onStack = new Set<string>();
    const visit = (id: string): void => {
        if (visited.has(id)) return;
        visited.add(id);
        onStack.add(id);
        for (const next of successors.get(id) ?? []) {
            if (onStack.has(next.to)) {
                if (next.edgeId !== undefined && multiEntryContainers.has(next.to)) {
                    backEdgeIds.add(next.edgeId);
                }
            } else {
                visit(next.to);
            }
        }
        onStack.delete(id);
    };
    for (const node of nodes) visit(node.id);
    return backEdgeIds;
}

/** An edge queued for dagre ranking, with the attributes and name it is stored under. */
interface RankedEdge {
    /**
     * The graph edge this ranked edge stands for. A hub's edges to the entry states stand
     * for the first edge that reached the hub. That edge touches a container, so it is
     * never a lane edge.
     */
    edge: GraphEdge;
    from: string;
    label: Record<string, unknown>;
    name: string;
    to: string;
}

/** Parameters for {@link DagreLayout.layoutWith}. */
interface LayoutWithParams {
    /** False for the plain dagre layout, with no catch lanes */
    allowCatchLanes: boolean;
    edges: GraphEdge[];
    nodes: StateNode[];
    /** Catch edges handed back to dagre because their lane crossed a container on an earlier pass */
    rejectedLaneEdgeIds: Set<string>;
    /** How many earlier passes ended in a lane crossing a container */
    retries: number;
    /**
     * The catch edges chosen for lanes, before any were handed back. It does not depend on
     * positions, so a retry reuses the first pass's choice; absent on the first pass.
     */
    selectedLaneEdgeIds?: Set<string>;
}

/**
 * Lane passes whose collisions hand back only the colliding edges. Handing edges back
 * moves nodes, which can expose a new collision, so a collision in any later pass hands
 * back every lane edge into the same handler instead, and handlers without one keep
 * their lanes.
 */
const CATCH_LANE_EDGE_PASSES = 2;

/**
 * Lane passes before lanes are given up for the whole layout. Each is a full dagre run,
 * so with the plain fallback the worst case is MAX_CATCH_LANE_PASSES + 1 runs. Passes
 * that hand back single edges stay fast; one that hands back a whole handler puts its
 * long catch edges back into dagre and costs about what the plain run would for that
 * handler, so the budget trades a few extra runs for keeping other handlers' lanes.
 */
const MAX_CATCH_LANE_PASSES = 4;

/** Parameters for {@link DagreLayout.selectLaneEdges}. */
interface SelectLaneEdgesParams {
    containerIds: Set<string>;
    edges: GraphEdge[];
    /** Entry hubs from {@link planEntryHubs}. Edges are ranked through them, so lane ancestry has to walk through them too. */
    hubIds: string[];
    layoutNodes: StateNode[];
    nodes: StateNode[];
    rankedEdges: RankedEdge[];
}

/** Space one clearance step inserted, kept so edge points and labels can move with it. */
interface AppliedShift {
    cuts: FlowCut[];
    /** Each node's signed flow centre in `layout` before this step moved it. */
    flowById: Map<string, number>;
    /** The direction whose flow axis the cuts are measured along. */
    layout: LayoutDirection;
}

export interface LayoutResult {
    // With points for routing; loopIndex is set only for self-loops, so the renderer
    // can stagger nested loops' labels apart without inverting layout geometry.
    edges: Array<
        GraphEdge & {
            // True for a catch edge routed along a shared handler's lane rather than by
            // dagre; the renderer re-anchors its ends when nodeOverrides changes a shape.
            catchLane?: boolean;
            // Centre of the box dagre reserved for this edge's label; set for labelled
            // edges dagre routed and for lane edges, not the manually routed container edges.
            labelPosition?: { x: number; y: number };
            loopIndex?: number;
            points?: Array<{ x: number; y: number }>;
        }
    >;
    nodes: StateNode[]; // With x, y, width, height populated
}

/**
 * DagreLayout - Calculates node positions and edge routing using Dagre algorithm
 */
/** Vertical step between stacked text lines inside a node, matching SvgRenderer. */
const STACKED_LINE_HEIGHT = 16;

export class DagreLayout {
    private options: DiagramOptions;
    private theme: ResolvedTheme;

    constructor(options: DiagramOptions) {
        this.options = options;
        // Resolved once so a container's minimum width agrees with what the renderer
        // actually draws its header at - see calculateContainerBounds.
        this.theme = getTheme(options.theme, options.customColors);
    }

    /**
     * Calculate layout positions for nodes and edges
     */
    calculate(nodes: StateNode[], edges: GraphEdge[]): LayoutResult {
        return this.layoutWith({
            allowCatchLanes: true,
            edges,
            nodes,
            rejectedLaneEdgeIds: new Set(),
            retries: 0,
        });
    }

    /**
     * Run one layout pass. `allowCatchLanes: false` is the plain dagre layout, used as
     * the fallback when catch lanes keep crossing open containers.
     */
    private layoutWith(params: LayoutWithParams): LayoutResult {
        const { allowCatchLanes, edges, nodes, rejectedLaneEdgeIds, retries } = params;
        const nodeSeparation = this.options.nodeSeparation ?? 50;
        const rankSeparation = this.options.rankSeparation ?? 50;
        const graph = new dagre.graphlib.Graph({ multigraph: true });

        // Configure graph layout
        // `??`, not `||`: zero is a meaningful request for each of these, and `||`
        // silently substituted the default for it.
        graph.setGraph({
            marginx: this.options.padding ?? 20,
            marginy: this.options.padding ?? 20,
            nodesep: nodeSeparation,
            rankdir: this.options.layout || 'TB',
            ranksep: rankSeparation,
        });

        // Set default edge labels
        graph.setDefaultEdgeLabel(() => ({}));

        // Container nodes are laid out as post-hoc bounding boxes rather than dagre
        // nodes, so any edge referencing a container is routed manually below. For
        // ranking, an edge *into* a container is redirected onto its entry states, and an
        // edge from a container to the end marker of the branch it closes is redirected
        // from the container's own end markers, so the contents rank between neighbours.
        // When two or more states lead into a container with two or more entry states,
        // those edges meet at one hub node first (see planEntryHubs). An edge into such a
        // container that closes a loop is ranked reversed, from the entry states (or the
        // hub) to its source (see findContainerBackEdges). dagre never sees a box's
        // padding or header either, so after layout any space a box is missing beside it,
        // before it or after it is inserted (see planContainerSideClearance and
        // planContainerClearance).
        const containerIds = new Set(
            nodes
                .filter((node) => isOpenContainer(node))
                .map((node) => node.id),
        );
        const containerChildren = new Map<string, Set<string>>(
            nodes
                .filter((node) => isOpenContainer(node))
                .map((node) => [node.id, new Set(node.children || [])]),
        );
        const entryChildrenByContainer = new Map<string, string[]>();
        for (const edge of edges) {
            if (
                edge.visualOnly &&
                containerChildren.get(edge.from)?.has(edge.to)
            ) {
                const entries = entryChildrenByContainer.get(edge.from) ?? [];
                entries.push(edge.to);
                entryChildrenByContainer.set(edge.from, entries);
            }
        }
        const nodesById = new Map(nodes.map((node) => [node.id, node]));
        const isMarkerId = (id: string): boolean => {
            const node = nodesById.get(id);
            return node !== undefined && isMarkerNode(node);
        };
        const exitMarkersByContainer = new Map<string, string[]>(
            nodes
                .filter((node) => isOpenContainer(node))
                .map((node) => [node.id, (node.children ?? []).filter(isMarkerId)]),
        );
        const failsByContainer = new Map(
            [...containerIds].map((containerId) => [containerId, resolveFailSources({ containerId, nodesById })]),
        );
        const catchSourcesByContainer = new Map(
            [...containerIds].map((containerId) => [
                containerId,
                [
                    ...(exitMarkersByContainer.get(containerId) ?? []),
                    ...(failsByContainer.get(containerId) ?? []),
                ],
            ]),
        );
        const rejoiningEdgeIds = findRejoiningCatchEdges({
            catchEdges: edges.filter(
                (edge) =>
                    rankRoleOf({ containerIds, edge, isMarkerId }) === 'catch' &&
                    (exitMarkersByContainer.get(edge.from) ?? []).length > 0,
            ),
            childrenByContainer: containerChildren,
            edges,
        });
        const backEdgeIds = findContainerBackEdges({
            catchSourcesByContainer,
            containerIds,
            edges,
            entryChildrenByContainer,
            exitMarkersByContainer,
            isMarkerId,
            nodes,
            rejoiningEdgeIds,
        });
        // A `Next` whose end marker edge is ranked reversed leads back to an earlier container,
        // so the Fail states don't rank that container either.
        const linkKey = (link: { from: string; to: string }): string => JSON.stringify([link.from, link.to]);
        const reversedLinks = new Set(edges.filter((edge) => backEdgeIds.has(edge.id)).map(linkKey));
        const nextEdges = edges.filter(
            (edge) =>
                edge.visualOnly &&
                edge.from !== edge.to &&
                containerIds.has(edge.from) &&
                !containerChildren.get(edge.from)?.has(edge.to) &&
                !exitMarkersByContainer
                    .get(edge.from)
                    ?.some((marker) => reversedLinks.has(linkKey({ from: marker, to: edge.to }))),
        );
        const catchEdges = edges.filter(
            (edge) =>
                rankRoleOf({ containerIds, edge, isMarkerId }) === 'catch' && !rejoiningEdgeIds.has(edge.id),
        );
        const entryHubs = planEntryHubs({
            catchSourcesByContainer,
            containerIds,
            edges,
            endEdges: [...nextEdges, ...catchEdges],
            entryChildrenByContainer,
            failsByContainer,
            nodeIds: new Set(nodesById.keys()),
        });
        const linkedHubIds = new Set<string>();
        // The edges from a container's hub to its entry states, the first time one leads there.
        const linkHub = (edge: GraphEdge): RankedEdge[] => {
            const hub = entryHubs.get(edge.to);
            if (!hub || linkedHubIds.has(hub.hubId)) return [];
            linkedHubIds.add(hub.hubId);
            return hub.entryStates.map((child) => ({
                edge,
                from: hub.hubId,
                label: {},
                name: `${hub.hubId}#entry#${child}`,
                to: child,
            }));
        };

        // Add only non-container nodes with dimensions
        // Container nodes will get bounding boxes calculated post-layout
        const layoutNodes = nodes.filter((node) => !isOpenContainer(node));

        layoutNodes.forEach((node) => {
            const dimensions = this.getNodeDimensions(node);
            graph.setNode(node.id, {
                height: dimensions.height,
                label: node.label,
                shape: node.style?.shape || 'rect',
                width: dimensions.width,
            });
        });

        // Add edges (see rankRoleOf for which ones dagre ranks).
        const rankedEdges: RankedEdge[] = [];
        // dfsFAS re-adds each edge it reverses at the end of the edge list, and dagre is
        // sensitive to edge order: a reversed hub edge pushed in place mirrors layouts that
        // are correct today, so these go after the loop.
        const reversedHubEdges: RankedEdge[] = [];
        // Edges out of a container that are ranked from the states that end it.
        const followEdges = [...nextEdges];
        for (const edge of edges) {
            switch (rankRoleOf({ containerIds, edge, isMarkerId })) {
                case 'catch':
                case 'skip':
                    break;
                case 'exit':
                    // The container ends its enclosing branch: rank that branch's end marker
                    // below the container's own end markers. If one of those ends a container
                    // in turn, its edge is redirected here too, so nesting resolves per edge.
                    for (const marker of exitMarkersByContainer.get(edge.from) ?? []) {
                        rankedEdges.push({
                            edge,
                            from: marker,
                            label: { label: edge.label, type: edge.type },
                            name: `${edge.id}#exit#${marker}`,
                            to: edge.to,
                        });
                    }
                    followEdges.push(edge);
                    break;
                case 'entry': {
                    const reversed = backEdgeIds.has(edge.id);
                    const hub = entryHubs.get(edge.to);
                    if (hub) {
                        const hubEdge: RankedEdge = {
                            edge,
                            from: reversed ? hub.hubId : edge.from,
                            label: { label: edge.label, type: edge.type },
                            name: `${edge.id}#entry#${hub.hubId}`,
                            to: reversed ? edge.from : hub.hubId,
                        };
                        (reversed ? reversedHubEdges : rankedEdges).push(hubEdge);
                        rankedEdges.push(...linkHub(edge));
                        break;
                    }
                    // Rank the source above the container's entry states. Adding the literal
                    // source->container edge would make dagre create a dimensionless phantom
                    // node and emit NaN routing points, so redirect onto the entry states.
                    for (const child of resolveEntryStates({
                        containerId: edge.to,
                        containerIds,
                        entryChildrenByContainer,
                    })) {
                        rankedEdges.push({
                            edge,
                            from: reversed ? child : edge.from,
                            label: { label: edge.label, type: edge.type },
                            name: `${edge.id}#entry#${child}`,
                            to: reversed ? edge.from : child,
                        });
                    }
                    break;
                }
                case 'plain':
                    rankedEdges.push({
                        edge,
                        from: edge.from,
                        label: this.dagreEdgeLabel({ edge }),
                        name: edge.id,
                        to: edge.to,
                    });
                    break;
            }
        }
        rankedEdges.push(...reversedHubEdges);

        // Rank whatever follows a container below everything that ends it. Its `Next`, or the
        // end marker of the branch it closes, is already ranked from its end markers above, so
        // only its Fail states are missing (#747). Its catch handler has neither: dagre never
        // sees that edge, and a handler nothing else leads to lands on the first rank, where
        // an enclosing container's box stretches up to it (#744).
        const endEdgesById = new Map([...followEdges, ...catchEdges].map((edge) => [edge.id, edge]));
        const endEdges = [...endEdgesById.values()];
        // Nothing in the loop above leads to these hubs, only the links picked here.
        rankedEdges.push(...endEdges.flatMap(linkHub));
        const candidates: ContainerEndLink[] = [];
        // Many Fail states times many handlers is quadratic, so there they meet at one hub
        // below the container's contents first. Without a Fail the layout stays as it was.
        const exitHubs = new Map<string, string>();
        for (const [containerId, sources] of catchSourcesByContainer) {
            if (sources.length < CATCH_LANE_MIN_SOURCES || !failsByContainer.get(containerId)?.length) continue;
            const leaving = endEdges.filter((edge) => edge.from === containerId);
            if (leaving.length < CATCH_LANE_MIN_SOURCES) continue;
            let hubId = `${containerId}#exit-hub`;
            while (nodesById.has(hubId)) hubId += '#';
            exitHubs.set(containerId, hubId);
            endEdgesById.set(hubId, leaving[0]);
            for (const from of sources) {
                candidates.push({ edgeId: hubId, from, fromFail: !isMarkerId(from), leadsOn: true, to: hubId });
            }
        }
        for (const edge of endEdges) {
            const hubId = entryHubs.get(edge.to)?.hubId;
            const targetIds = !containerIds.has(edge.to)
                ? [edge.to]
                : hubId !== undefined
                  ? [hubId]
                  : resolveEntryStates({ containerId: edge.to, containerIds, entryChildrenByContainer });
            // A `Next` or end marker is ranked from the container's end markers already.
            const leadsOn = edge.type !== 'error';
            const exitHub = exitHubs.get(edge.from);
            const sources = exitHub ? [exitHub] : (leadsOn ? failsByContainer : catchSourcesByContainer).get(edge.from);
            for (const from of sources ?? []) {
                for (const to of targetIds) {
                    candidates.push({ edgeId: edge.id, from, fromFail: !isMarkerId(from), leadsOn, to });
                }
            }
        }
        const containerEndLinks = selectContainerEndLinks({
            candidates,
            // Each hub stands where its container does, so a search for loops enters the
            // container through it. Without a Fail the hubs stay last, as before.
            nodeIds: [...failsByContainer.values()].some((fails) => fails.length > 0)
                ? [
                      ...nodes.flatMap((node) =>
                          containerIds.has(node.id) ? (entryHubs.get(node.id)?.hubId ?? []) : node.id,
                      ),
                      ...exitHubs.values(),
                  ]
                : [...layoutNodes.map((node) => node.id), ...linkedHubIds],
            rankedEdges,
        });
        for (const hubId of exitHubs.values()) linkedHubIds.add(hubId);
        for (const { edgeId, from, fromFail, to } of containerEndLinks) {
            const edge = endEdgesById.get(edgeId);
            if (!edge) continue;
            const label = fromFail ? { weight: FAIL_LINK_WEIGHT } : {};
            rankedEdges.push({ edge, from, label, name: `${edgeId}#end#${from}#${to}`, to });
        }

        // A catch handler that many states share would otherwise make dagre insert a
        // dummy node per rank for every long catch edge into it, which is quadratic.
        // The edges that can be left out are routed along a lane after layout instead.
        const selectedLaneEdgeIds =
            !allowCatchLanes || rankSeparation < CATCH_LANE_MIN_RANK_SEPARATION
                ? new Set<string>()
                : (params.selectedLaneEdgeIds ??
                  this.selectLaneEdges({
                      containerIds,
                      edges,
                      hubIds: [...linkedHubIds],
                      layoutNodes,
                      nodes,
                      rankedEdges,
                  }));
        const laneEdgeIds = new Set(
            [...selectedLaneEdgeIds].filter((id) => !rejectedLaneEdgeIds.has(id)),
        );

        for (const hubId of linkedHubIds) {
            graph.setNode(hubId, { height: 0, width: 0 });
        }
        for (const ranked of rankedEdges) {
            if (!laneEdgeIds.has(ranked.edge.id)) {
                graph.setEdge(ranked.from, ranked.to, ranked.label, ranked.name);
            }
        }

        // Run layout algorithm
        dagre.layout(graph);

        // Extract positioned nodes
        const dagrePositionedNodes: StateNode[] = layoutNodes.map((node) => {
            const dagNode = graph.node(node.id);
            return {
                ...node,
                height: dagNode.height,
                width: dagNode.width,
                x: dagNode.x,
                y: dagNode.y,
            };
        });

        // Calculate bounding boxes for container nodes based on their children
        const openContainers = nodes.filter((node) => isOpenContainer(node));
        let positionedNodes = dagrePositionedNodes;
        const boundContainers = (): StateNode[] =>
            this.calculateContainerBounds({
                containers: openContainers,
                positionedNodeIndex: new Map(positionedNodes.map((node) => [node.id, node])),
            });
        let containerNodes = boundContainers();

        // dagre never saw the boxes, so insert whatever space a box is missing: first
        // across the flow, between things on one layer, then along it, between layers.
        // After each step the boxes are drawn again around the moved states.
        const layout = this.options.layout || 'TB';
        const shifts: AppliedShift[] = [];
        for (const { axis, plan, separation } of [
            { axis: crossLayoutOf({ layout }), plan: planContainerSideClearance, separation: nodeSeparation },
            { axis: layout, plan: planContainerClearance, separation: rankSeparation },
        ]) {
            const cuts = plan({
                clearance: Math.max(0, Math.min(CONTAINER_CLEARANCE, separation)),
                containers: containerNodes,
                layout,
                nodes: positionedNodes,
            });
            if (cuts.length === 0) continue;
            shifts.push({
                cuts,
                flowById: new Map(
                    positionedNodes.map((node) => [node.id, signedFlowOf({ layout: axis, point: centreOf({ node }) })]),
                ),
                layout: axis,
            });
            positionedNodes = positionedNodes.map((node) => shiftNodeAlongFlow({ cuts, layout: axis, node }));
            containerNodes = boundContainers();
        }

        // Combine all nodes
        const allPositionedNodes = [...positionedNodes, ...containerNodes];

        // Index positioned nodes by id so visual-edge routing is O(1) per lookup
        const positionedNodesById = new Map(
            allPositionedNodes.map((node) => [node.id, node]),
        );

        // Self-loops are routed manually from the node's own geometry, so without a
        // per-node index N loops on one state would draw N identical stacked arcs.
        const loopIndexById = new Map<string, number>();
        const loopCountByNode = new Map<string, number>();
        for (const edge of edges) {
            if (edge.from !== edge.to) {
                continue;
            }
            const loopIndex = loopCountByNode.get(edge.from) ?? 0;
            loopIndexById.set(edge.id, loopIndex);
            loopCountByNode.set(edge.from, loopIndex + 1);
        }

        // Extract edge routing points
        const routedEdges: LayoutResult['edges'] = edges.map((edge) => {
            const fromNode = positionedNodesById.get(edge.from);
            const toNode = positionedNodesById.get(edge.to);
            const touchesContainer = Boolean(
                (fromNode && isOpenContainer(fromNode)) ||
                (toNode && isOpenContainer(toNode)),
            );

            // Visual-only edges, any edge touching a container, and self-loops (never
            // added to the dagre graph — see the edge filter above) are routed manually.
            const isSelfLoop = edge.from === edge.to;
            if (laneEdgeIds.has(edge.id)) {
                // Routed along a catch lane below, once every other edge is placed.
                return { ...edge, points: [] };
            }
            if (edge.visualOnly || touchesContainer || isSelfLoop) {
                return {
                    ...edge,
                    ...(isSelfLoop
                        ? { loopIndex: loopIndexById.get(edge.id) ?? 0 }
                        : {}),
                    points: this.calculateVisualEdgePoints({
                        edge,
                        loopIndex: loopIndexById.get(edge.id) ?? 0,
                        positionedNodesById,
                    }),
                };
            }

            const dagEdge = graph.edge(edge.from, edge.to, edge.id);
            const hasReservedLabel =
                edge.label &&
                Number.isFinite(dagEdge?.x) &&
                Number.isFinite(dagEdge?.y);
            return {
                ...edge,
                ...(hasReservedLabel
                    ? {
                          labelPosition: shifts.reduce(
                              (point, { cuts, layout: axis }) => shiftPointAlongFlow({ cuts, layout: axis, point }),
                              { x: dagEdge.x, y: dagEdge.y },
                          ),
                      }
                    : {}),
                points: shifts.reduce<Array<{ x: number; y: number }>>(
                    (points, { cuts, flowById, layout: axis }) =>
                        shiftEdgePoints({
                            cuts,
                            layout: axis,
                            points,
                            sourceFlow: flowById.get(edge.from) ?? 0,
                            targetFlow: flowById.get(edge.to) ?? 0,
                        }),
                    dagEdge?.points ?? [],
                ),
            };
        });

        if (laneEdgeIds.size > 0) {
            const routes = routeCatchLanes({
                edges: edges.filter((edge) => laneEdgeIds.has(edge.id)),
                layout: this.options.layout || 'TB',
                nodes: allPositionedNodes,
                obstacleEdges: routedEdges.filter((edge) => !laneEdgeIds.has(edge.id)),
                rankSeparation,
                themeFontSize: this.theme.fontSize,
            });
            const colliding =
                containerNodes.length > 0
                    ? findLaneCollisions({ boxes: containerNodes, routes })
                    : new Set<string>();
            if (colliding.size > 0) {
                // Containers are boxes dagre never saw, so a collision can only be found
                // now. Hand the colliding edges back to dagre and lay out again: for the
                // first CATCH_LANE_EDGE_PASSES passes just those edges, after that whole
                // handlers, and lanes are dropped altogether only if collisions outlast
                // MAX_CATCH_LANE_PASSES. `nextRetries` is the number of the pass that just
                // collided, counting from 1.
                const nextRetries = retries + 1;
                const collidingHandlers = new Set(
                    edges.filter((edge) => colliding.has(edge.id)).map((edge) => edge.to),
                );
                const handedBack =
                    nextRetries <= CATCH_LANE_EDGE_PASSES
                        ? [...colliding]
                        : edges
                              .filter((edge) => laneEdgeIds.has(edge.id) && collidingHandlers.has(edge.to))
                              .map((edge) => edge.id);
                return this.layoutWith({
                    allowCatchLanes: nextRetries < MAX_CATCH_LANE_PASSES,
                    edges,
                    nodes,
                    rejectedLaneEdgeIds: new Set([...rejectedLaneEdgeIds, ...handedBack]),
                    retries: nextRetries,
                    selectedLaneEdgeIds,
                });
            }
            routedEdges.forEach((edge, index) => {
                const route = routes.get(edge.id);
                if (route) {
                    routedEdges[index] = { ...edge, ...route, catchLane: true };
                }
            });
        }

        return {
            edges: routedEdges,
            nodes: allPositionedNodes,
        };
    }

    /**
     * The ids of the catch edges to route along a lane rather than hand to dagre. Only
     * catch edges between two plain states qualify: an edge touching an open container,
     * or any state inside one, is left to dagre because lanes are drawn outside the
     * containers' boxes.
     */
    private selectLaneEdges(params: SelectLaneEdgesParams): Set<string> {
        const { containerIds, edges, hubIds, layoutNodes, nodes, rankedEdges } = params;
        const enclosedIds = new Set<string>();
        for (const node of nodes) {
            if (isOpenContainer(node)) {
                node.children?.forEach((child) => enclosedIds.add(child));
            }
        }
        const isPlain = (id: string): boolean => !containerIds.has(id) && !enclosedIds.has(id);
        const candidates = edges.filter(
            (edge) =>
                edge.type === 'error' &&
                !edge.visualOnly &&
                edge.from !== edge.to &&
                isPlain(edge.from) &&
                isPlain(edge.to),
        );
        return selectLaneCatchEdges({
            candidates,
            nodeIds: [...layoutNodes.map((node) => node.id), ...hubIds],
            rankedEdges: rankedEdges.map((ranked) => ({
                from: ranked.from,
                id: ranked.edge.id,
                to: ranked.to,
            })),
        });
    }

    /**
     * The attributes dagre stores on an edge. A labelled edge also gets the label's
     * size so dagre reserves room for it between ranks; without width and height dagre
     * lays out as if the label did not exist.
     *
     * `labelpos: 'c'` keeps the reserved box on the edge itself. dagre's default `'r'`
     * would push the box aside by `labeloffset`, away from where the label is drawn.
     */
    private dagreEdgeLabel(params: { edge: GraphEdge }): Record<string, unknown> {
        const { edge } = params;
        if (!edge.label) {
            return { label: edge.label, type: edge.type };
        }
        const box = measureEdgeLabel({
            label: edge.label,
            themeFontSize: this.theme.fontSize,
        });
        return {
            height: box.height,
            label: edge.label,
            labelpos: 'c',
            type: edge.type,
            width: box.width,
        };
    }

    /**
     * Calculate bounding boxes for container nodes based on their children positions.
     *
     * `container.children` only lists the direct level - a nested Parallel/Map's own
     * children are not repeated in its ancestor's list - so a container whose child is
     * itself a container has to resolve that child's bounds first. Resolution is
     * memoized and bottom-up (via recursion, guarded against a cyclic `children` graph)
     * so a parent always sees its child containers' already-computed boxes, however
     * deep the nesting goes.
     */
    private calculateContainerBounds(params: {
        containers: StateNode[];
        positionedNodeIndex: Map<string, StateNode>;
    }): StateNode[] {
        const { containers, positionedNodeIndex } = params;
        const containerById = new Map(
            containers.map((container) => [container.id, container]),
        );
        const resolved = new Map<string, StateNode>();
        // Tracks whether a resolved container's box reflects real descendant geometry
        // (false for an empty container's default box) - see the skip below.
        const hasGeometry = new Map<string, boolean>();
        const inProgress = new Set<string>();

        const defaultBox = (container: StateNode): StateNode => ({
            ...container,
            height: 200,
            width: 400,
            x: 0,
            y: 0,
        });

        const resolveContainer = (container: StateNode): StateNode => {
            const cached = resolved.get(container.id);
            if (cached) {
                return cached;
            }
            if (inProgress.has(container.id)) {
                // A cyclic `children` graph isn't expected from a well-formed ASL, but
                // break the cycle with the container's default box rather than
                // recursing forever.
                const fallback = defaultBox(container);
                resolved.set(container.id, fallback);
                hasGeometry.set(container.id, false);
                return fallback;
            }
            inProgress.add(container.id);

            // Resolve child nodes and exclude end markers, which are just visual
            // indicators. A child that is itself a container is resolved recursively
            // via containerById so its bounds are known before this container's own
            // bounds are computed from them.
            const children: StateNode[] = [];
            for (const childId of container.children || []) {
                const childContainer = containerById.get(childId);
                if (childContainer) {
                    const resolvedChild = resolveContainer(childContainer);
                    // An empty child container's box is parked at the origin - folding
                    // it into this container's bbox would drag the whole box toward
                    // (0, 0) instead of just omitting it, so skip it the same way an
                    // empty container was always skipped before nesting was resolved.
                    if (hasGeometry.get(childContainer.id) !== false) {
                        children.push(resolvedChild);
                    }
                    continue;
                }
                const child = positionedNodeIndex.get(childId);
                if (child && !isMarkerNode(child)) {
                    children.push(child);
                }
            }

            inProgress.delete(container.id);

            if (children.length === 0) {
                // No children: fall back to a default box, still widened for the header
                // the same way the normal path below is - a long name or sub-label on a
                // childless container would otherwise be elided even though nothing here
                // is forcing the box narrow.
                const width = Math.max(
                    400,
                    Math.min(
                        CONTAINER_MAX_HEADER_WIDTH,
                        this.getContainerHeaderWidth(container),
                    ),
                );
                const result = { ...container, height: 200, width, x: 0, y: 0 };
                resolved.set(container.id, result);
                hasGeometry.set(container.id, false);
                return result;
            }

            // Calculate bounding box from children positions.
            // Use a single reduce pass (instead of Math.min(...spread)) to avoid both
            // four array allocations and call-stack overflow on very large containers.
            const padding = CONTAINER_PADDING;
            const headerHeight = CONTAINER_HEADER_HEIGHT;

            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;
            for (const child of children) {
                const halfWidth = (child.width || 0) / 2;
                const halfHeight = (child.height || 0) / 2;
                const childX = child.x || 0;
                const childY = child.y || 0;
                minX = Math.min(minX, childX - halfWidth);
                maxX = Math.max(maxX, childX + halfWidth);
                minY = Math.min(minY, childY - halfHeight);
                maxY = Math.max(maxY, childY + halfHeight);
            }

            // The cap bounds only the header-driven growth below - it never shrinks the
            // box below what the children themselves already need.
            const childrenWidth = maxX - minX + padding * 2;
            const headerWidth = Math.min(
                CONTAINER_MAX_HEADER_WIDTH,
                this.getContainerHeaderWidth(container),
            );
            const width = Math.max(childrenWidth, headerWidth);
            const height = maxY - minY + padding * 2 + headerHeight;
            const x = (minX + maxX) / 2;
            // The header band sits at the top for TB/LR/RL, so the extra headerHeight
            // room goes below the children (centre shifts down); under BT the band
            // flips to the bottom, so that room has to go above them instead (centre
            // shifts up) - see the same TB/BT split in calculateVisualEdgePoints.
            const y = isBottomHeaderLayout(this.options.layout || 'TB')
                ? (minY + maxY) / 2 - headerHeight / 2
                : (minY + maxY) / 2 + headerHeight / 2;

            const result = {
                ...container,
                height,
                width,
                x,
                y,
            };
            resolved.set(container.id, result);
            hasGeometry.set(container.id, true);
            return result;
        };

        return containers.map(resolveContainer);
    }

    /**
     * Minimum width a container needs to fit its header, before the
     * CONTAINER_MAX_HEADER_WIDTH cap is applied.
     *
     * Measured with the same font sizes and `showStateTypes` reading the renderer
     * uses (`getContainerHeaderFontSizes`, `SvgRenderer`'s `this.options.showStateTypes
     * === true`) so the box the layout hands back always has room for what actually
     * gets drawn into it - a mismatch would leave the renderer eliding text the layout
     * thought it had already made room for.
     */
    private getContainerHeaderWidth(container: StateNode): number {
        const { canFitSubLabel, nameFontSize, subFontSize } =
            getContainerHeaderFontSizes(this.theme.fontSize);

        const nameWidth = estimateTextWidth(container.label, nameFontSize);
        const subLabelWidth = canFitSubLabel
            ? estimateTextWidth(
                  getNodeSubLabel({
                      node: container,
                      showStateType: this.options.showStateTypes === true,
                  }),
                  subFontSize,
              )
            : 0;

        // The collapse control sits at the right end of the band; the text stays
        // centred, so the same room is reserved on both sides to keep it symmetric.
        const controlAllowance = this.options.collapseControls
            ? (COLLAPSE_CONTROL_SIZE + COLLAPSE_CONTROL_GAP) * 2
            : 0;
        return (
            Math.max(nameWidth, subLabelWidth) +
            CONTAINER_HEADER_PADDING_X * 2 +
            controlAllowance
        );
    }

    /**
     * Calculate routing points for visual-only edges
     */
    private calculateVisualEdgePoints(params: {
        edge: GraphEdge;
        loopIndex: number;
        positionedNodesById: Map<string, StateNode>;
    }): Array<{ x: number; y: number }> {
        const { edge, loopIndex, positionedNodesById } = params;

        const fromNode = positionedNodesById.get(edge.from);
        const toNode = positionedNodesById.get(edge.to);

        if (!fromNode || !toNode) {
            return [];
        }

        // Self-loop (e.g. a Retry edge): route as a small loop bulging off the node,
        // perpendicular to the graph's flow direction so it never runs across the
        // outgoing edge to the next rank. Points are [entry, apex, exit]; the renderer
        // draws a curve bulging to the apex.
        if (edge.from === edge.to) {
            const rankdir = this.options.layout || 'TB';
            const loopReach = LOOP_BASE_REACH + loopIndex * LOOP_REACH_STEP;
            const loopSpread = LOOP_BASE_SPREAD + loopIndex * LOOP_SPREAD_STEP;

            if (rankdir === 'LR' || rankdir === 'RL') {
                // Flow is horizontal, so same-rank neighbors sit above/below the node -
                // loop off the top edge instead of the right edge.
                const topY = (fromNode.y || 0) - (fromNode.height || 0) / 2;
                const centerX = fromNode.x || 0;
                return [
                    { x: centerX - loopSpread, y: topY },
                    { x: centerX, y: topY - loopReach },
                    { x: centerX + loopSpread, y: topY },
                ];
            }

            const rightX = (fromNode.x || 0) + (fromNode.width || 0) / 2;
            const centerY = fromNode.y || 0;
            return [
                { x: rightX, y: centerY - loopSpread },
                { x: rightX + loopReach, y: centerY },
                { x: rightX, y: centerY + loopSpread },
            ];
        }

        // Anchor container-touching edges on whichever box side the graph's flow
        // actually crosses, rather than always top/bottom - under LR/RL that side
        // is left/right, so a fixed top/bottom anchor would cut diagonally across
        // the container instead of meeting its entry/exit edge.
        const rankdir = this.options.layout || 'TB';
        const entrySide = entrySideFor(rankdir);
        const exitSide = oppositeSide(entrySide);

        // For container nodes, check if toNode is a child (branch start)
        if (isOpenContainer(fromNode) && fromNode.children?.includes(edge.to)) {
            // Edge from container to branch start: begin on the container's entry
            // side. The header band only occupies that side for TB/BT (it flips
            // with them - see calculateContainerBounds); under LR/RL it stays a
            // horizontal band across the top, clear of the left/right entry edge,
            // so there's nothing to duck under there.
            const rawFrom = sidePoint({ node: fromNode, side: entrySide });
            // Ducking under the header only applies for TB/BT, where entrySide is
            // 'top'/'bottom' - never for LR/RL, where it's 'left'/'right'. This
            // check both selects that case and narrows entrySide to the type
            // insetFromSide accepts.
            const from =
                entrySide === 'top' || entrySide === 'bottom'
                    ? insetFromSide({
                          amount: CONTAINER_HEADER_HEIGHT,
                          point: rawFrom,
                          side: entrySide,
                      })
                    : rawFrom;

            return [from, sidePoint({ node: toNode, side: entrySide })];
        }

        // Any other container-touching edge: the container's own `-> Next` edge,
        // or a predecessor's edge arriving at the container. Leave the source on
        // its own exit side and arrive on the target's entry side - whichever end
        // is actually the container, this is the same rule ordinary ranked edges
        // follow implicitly via dagre's rankdir.
        return [
            sidePoint({ node: fromNode, side: exitSide }),
            sidePoint({ node: toNode, side: entrySide }),
        ];
    }

    /**
     * Get node dimensions based on shape and options
     */
    private getNodeDimensions(node: StateNode): {
        height: number;
        width: number;
    } {
        const baseWidth = this.options.nodeWidth || 120;
        const baseHeight = this.options.nodeHeight || 60;
        // The base height fits a name plus one stacked line. Anything further - a Wait
        // state's duration alongside its assigned variables, or an execution overlay's
        // annotation - would otherwise be drawn past the node's bottom border.
        const stackedHeight =
            this.extraStackedLines(node) * STACKED_LINE_HEIGHT;

        // Adjust dimensions based on shape
        switch (node.style?.shape) {
            case 'circle': {
                // Circles need to be square to render properly
                // Branch end markers should be small
                if (isMarkerNode(node)) {
                    return { height: 16, width: 16 };
                }
                // Terminal states (Succeed/Fail) use consistent fixed sizing
                // AWS uses same size for all terminal states regardless of label length
                // Use a fixed diameter that accommodates most reasonable labels
                const terminalDiameter = baseHeight * 1.4; // ~84px with default 60px height
                return { height: terminalDiameter, width: terminalDiameter };
            }
            case 'diamond':
                // Diamonds need extra space for rotation
                return {
                    height: baseHeight * 1.2 + stackedHeight,
                    width: baseWidth * 1.2,
                };
            default:
                return { height: baseHeight + stackedHeight, width: baseWidth };
        }
    }

    /**
     * How many stacked lines a node renders *beyond* the one the base height allows
     * for. Mirrors the order `SvgRenderer` stacks them in: sub-label, then execution
     * annotation, then assigned variables.
     *
     * An icon on top pushes the name down into that spare slot, so with one every
     * stacked line needs its own room. The renderer then centres the whole stack
     * beneath the icon (see `SvgRenderer.calculateLabelY`).
     */
    private extraStackedLines(node: StateNode): number {
        const lines =
            (getNodeSubLabelParts({
                node,
                showStateType: this.options.showStateTypes === true,
            }).length > 0
                ? 1
                : 0) +
            (this.options.nodeAnnotations?.[node.id] ? 1 : 0) +
            (this.options.showVariables !== false &&
            node.assignedVariables?.length
                ? 1
                : 0);

        const iconOnTop =
            this.options.showIcons === true &&
            this.options.iconPosition === 'top' &&
            node.iconUrl !== undefined;

        return iconOnTop ? lines : Math.max(0, lines - 1);
    }
}
