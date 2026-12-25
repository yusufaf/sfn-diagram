import type { GraphEdge } from '../types';
import { buildAcyclicPredecessors, CATCH_LANE_MIN_SOURCES } from './catchLanes';

/**
 * The fewest ranks an open container with an end marker takes up: one state and the marker.
 * A handler chain no longer than this fits beside any container.
 */
const MIN_CONTAINER_RANKS = 2;

/** Parameters for {@link measureDepths}. */
interface MeasureDepthsParams {
    nodeIds: string[];
    /** Predecessors of each node, without cycles. */
    predecessors: Map<string, string[]>;
}

/** Each node's longest path from a node with no predecessors, which is the rank it needs. */
function measureDepths(params: MeasureDepthsParams): Map<string, number> {
    const { nodeIds, predecessors } = params;
    const depths = new Map<string, number>();
    // Iterative, like buildAcyclicPredecessors: a long chain would overflow the stack.
    const stack = [...nodeIds];
    while (stack.length > 0) {
        const id = stack[stack.length - 1];
        const before = predecessors.get(id) ?? [];
        const pending = depths.has(id) ? [] : before.filter((predecessor) => !depths.has(predecessor));
        if (pending.length > 0) {
            stack.push(...pending);
            continue;
        }
        stack.pop();
        depths.set(id, before.reduce((depth, predecessor) => Math.max(depth, (depths.get(predecessor) ?? 0) + 1), 0));
    }
    return depths;
}

/** One dagre edge that ranks what follows a container, such as its catch handler, below it. */
export interface ContainerEndLink {
    /** Id of the edge out of the container this link stands for. */
    edgeId: string;
    /** A state or end marker that ends the container. */
    from: string;
    /** True when `from` is a Fail state rather than an end marker. */
    fromFail?: boolean;
    /** True when the edge leads to the container's `Next` or to the end marker it closes. */
    leadsOn?: boolean;
    /** What follows the container, or its entry state or hub when that is an open container. */
    to: string;
}

/** Parameters for {@link findNeededFailLinks}. */
interface FindNeededFailLinksParams {
    /** The links from one container's Fail states to one target, deepest first. */
    failLinks: ContainerEndLink[];
    /** Every node id, each after all of its predecessors. */
    orderedIds: string[];
    /** Predecessors of each node, without cycles. */
    predecessors: Map<string, string[]>;
}

/** The Fail links that rank a target below every Fail, without those the others imply. */
function findNeededFailLinks(params: FindNeededFailLinksParams): Set<ContainerEndLink> {
    const { failLinks, orderedIds, predecessors } = params;
    const target = failLinks[0].to;
    const position = orderedIds.indexOf(target);
    const above = orderedIds.slice(0, position);
    const upwards = orderedIds.slice(0, position + 1).reverse();
    const unlinked = new Set(failLinks.map((link) => link.from));
    const needed = new Set<ContainerEndLink>();
    for (;;) {
        // How many ranks each node is sure to be above the target. For a node that leads there,
        // that is its longest path.
        const lead = new Map([[target, 0]]);
        for (const id of upwards) {
            const ranks = lead.get(id);
            if (ranks === undefined) continue;
            for (const before of predecessors.get(id) ?? []) {
                if (id === target && unlinked.has(before)) continue;
                lead.set(before, Math.max(lead.get(before) ?? 0, ranks + 1));
            }
        }
        // dagre keeps any other node right below the last one before it. Depth alone doesn't
        // tell: a branch that nothing holds at the top moves down whole, its Fail included.
        for (const id of above) {
            if (lead.has(id)) continue;
            const before = predecessors.get(id) ?? [];
            const least = before.reduce((ranks, other) => Math.min(ranks, lead.get(other) ?? -Infinity), Infinity);
            lead.set(id, before.length > 0 ? least - 1 : -Infinity);
        }
        const missing = failLinks.find((link) => unlinked.has(link.from) && (lead.get(link.from) ?? 0) < 1);
        if (!missing) return needed;
        needed.add(missing);
        unlinked.delete(missing.from);
    }
}

/** Parameters for {@link selectContainerEndLinks}. */
export interface SelectContainerEndLinksParams {
    /** Every link an edge out of a container could be ranked by. */
    candidates: ContainerEndLink[];
    /** Every node id dagre lays out, in layout order. */
    nodeIds: string[];
    /** Every other edge dagre ranks. */
    rankedEdges: Array<{ from: string; to: string }>;
}

/**
 * Pick the links dagre needs to rank what follows each container below the container: its
 * catch handler, and its `Next` or the end marker of the branch it closes.
 *
 * The edge itself is drawn by hand, so a link only has to fix the order. Four kinds are
 * left out:
 * - An edge that leads back to an earlier state. It closes a loop, so its target is already
 *   above the container. Catch edges are dropped first, and a `Next` only when a loop is left.
 * - Once {@link CATCH_LANE_MIN_SOURCES} containers share one handler, every link but the
 *   deepest container's. dagre pays for every rank an edge crosses, so keeping them all is
 *   quadratic. The handler still lands below the deepest.
 * - Once one container has that many Fail states, the links that the others imply (see
 *   findNeededFailLinks), for the same reason.
 * - A link whose handler is already ranked below by a longer path, such as the first of two
 *   containers in a row that share a handler.
 *
 * @param params.candidates - Every link an edge out of a container could be ranked by
 * @param params.nodeIds - Every node id dagre lays out, in layout order
 * @param params.rankedEdges - Every other edge dagre ranks
 * @returns The links to add to dagre, in the order of `candidates`
 *
 * @example
 * ```typescript
 * selectContainerEndLinks({
 *     candidates: [
 *         { edgeId: 'a', from: 'EndA', to: 'Failed' },
 *         { edgeId: 'b', from: 'EndB', to: 'Failed' },
 *     ],
 *     nodeIds: ['EndA', 'EndB', 'Failed'],
 *     rankedEdges: [{ from: 'EndA', to: 'EndB' }],
 * });
 * // [{ edgeId: 'b', from: 'EndB', to: 'Failed' }]
 * ```
 */
export function selectContainerEndLinks(params: SelectContainerEndLinksParams): ContainerEndLink[] {
    const { candidates, nodeIds, rankedEdges } = params;
    if (candidates.length === 0) return [];

    const acyclicWith = (links: ContainerEndLink[]): Map<string, string[]> =>
        buildAcyclicPredecessors({ edges: [...rankedEdges, ...links], nodeIds });
    // A target that is a container has one link per entry state. If any of them closes a
    // loop the whole edge does, and ranking the rest would pull those branches down.
    let links = candidates;
    let predecessors = acyclicWith(links);
    // Loops are broken first: in an acyclic graph every edge that has a longer path beside it
    // can be dropped at once without losing any order. Catch edges go before a `Next`: a retry
    // must not cost the container it leads to its `Next`.
    for (const leadsOn of [false, true]) {
        const loopEdgeIds = new Set(
            links
                .filter((link) => Boolean(link.leadsOn) === leadsOn && !predecessors.get(link.to)?.includes(link.from))
                .map((link) => link.edgeId),
        );
        if (loopEdgeIds.size === 0) continue;
        links = links.filter((link) => !loopEdgeIds.has(link.edgeId));
        predecessors = acyclicWith(links);
    }
    let depths = measureDepths({ nodeIds, predecessors });

    const linksByHandler = new Map<string, ContainerEndLink[]>();
    for (const link of links) {
        const group = linksByHandler.get(link.to) ?? [];
        group.push(link);
        linksByHandler.set(link.to, group);
    }
    const depthOf = (id: string): number => depths.get(id) ?? 0;
    const dropped = new Set<ContainerEndLink>();
    for (const group of linksByHandler.values()) {
        if (new Set(group.map((link) => link.edgeId)).size < CATCH_LANE_MIN_SOURCES) continue;
        const deepest = group.reduce((best, link) => (depthOf(link.from) > depthOf(best.from) ? link : best));
        for (const link of group) {
            if (link.edgeId !== deepest.edgeId) dropped.add(link);
        }
    }
    // Dropped links order nothing, so the paths below must not run through one.
    const removeDropped = (): void => {
        if (dropped.size === 0) return;
        links = links.filter((link) => !dropped.has(link));
        predecessors = acyclicWith(links);
        depths = measureDepths({ nodeIds, predecessors });
        dropped.clear();
    };
    removeDropped();

    const failLinksByEdge = new Map<string, ContainerEndLink[]>();
    for (const link of links) {
        if (!link.fromFail) continue;
        const key = JSON.stringify([link.edgeId, link.to]);
        const group = failLinksByEdge.get(key) ?? [];
        group.push(link);
        failLinksByEdge.set(key, group);
    }
    const orderedIds = [...nodeIds].sort((first, second) => depthOf(first) - depthOf(second));
    for (const group of failLinksByEdge.values()) {
        if (group.length < CATCH_LANE_MIN_SOURCES) continue;
        group.sort((first, second) => depthOf(second.from) - depthOf(first.from));
        const needed = findNeededFailLinks({ failLinks: group, orderedIds, predecessors });
        for (const link of group) {
            if (!needed.has(link)) dropped.add(link);
        }
    }
    removeDropped();

    const sourcesByHandler = new Map<string, string[]>();
    for (const { from, to } of links) {
        const sources = sourcesByHandler.get(to) ?? [];
        sources.push(from);
        sourcesByHandler.set(to, sources);
    }
    const ancestorsByHandler = new Map<string, Set<string>>();
    for (const [handler, sources] of sourcesByHandler) {
        const ancestors = new Set<string>();
        const direct = new Set(predecessors.get(handler));
        // An ancestor is always less deep, so nothing above the highest source matters.
        const top = Math.min(...sources.map(depthOf));
        // With a single predecessor there is no other path to look for.
        const queue = direct.size > 1 ? [...direct] : [];
        for (let head = 0; head < queue.length; head += 1) {
            for (const predecessor of predecessors.get(queue[head]) ?? []) {
                if (ancestors.has(predecessor) || depthOf(predecessor) < top) continue;
                ancestors.add(predecessor);
                queue.push(predecessor);
            }
        }
        ancestorsByHandler.set(handler, ancestors);
    }
    return links.filter((link) => !ancestorsByHandler.get(link.to)?.has(link.from));
}

/** Parameters for {@link findRejoiningCatchEdges}. */
export interface FindRejoiningCatchEdgesParams {
    /** The catch edges that leave an open container with an end marker, which ranks its `Next`. */
    catchEdges: GraphEdge[];
    /** Each open container's direct children. */
    childrenByContainer: Map<string, Set<string>>;
    /** Every graph edge. */
    edges: GraphEdge[];
}

/**
 * Find the catch edges whose handler leads on to the state its container leads to.
 *
 * Such a handler is already ranked just above that state, so it can't float to the first
 * rank, as long as its way there is no longer than the container (see MIN_CONTAINER_RANKS). Ranking it below the container as well would put it between the two, on top of the
 * container's own edge, which is drawn as a straight line.
 *
 * A handler that can get back to its container without passing that state does not count,
 * even if it can also skip ahead: the retry would rank it above the container.
 *
 * @param params.catchEdges - The catch edges that leave an open container with an end marker
 * @param params.childrenByContainer - Each open container's direct children
 * @param params.edges - Every graph edge
 * @returns The ids of the catch edges to leave unranked
 *
 * @example
 * ```typescript
 * // Work (a Map) -> Done, Work catches into Fix, Fix -> Done
 * findRejoiningCatchEdges({ catchEdges, childrenByContainer, edges });
 * // Set { 'Work->Fix' }
 * ```
 */
export function findRejoiningCatchEdges(params: FindRejoiningCatchEdgesParams): Set<string> {
    const { catchEdges, childrenByContainer, edges } = params;
    const rejoining = new Set<string>();
    if (catchEdges.length === 0) return rejoining;

    const outgoing = new Map<string, GraphEdge[]>();
    for (const edge of edges) {
        if (edge.from === edge.to || childrenByContainer.get(edge.from)?.has(edge.to)) continue;
        const list = outgoing.get(edge.from) ?? [];
        list.push(edge);
        outgoing.set(edge.from, list);
    }

    for (const catchEdge of catchEdges) {
        const nextIds = new Set(
            (outgoing.get(catchEdge.from) ?? []).filter((edge) => edge.type !== 'error').map((edge) => edge.to),
        );
        if (nextIds.size === 0) continue;
        // Most handlers don't rejoin. Rule those out before searching further.
        let nearby = [catchEdge.to];
        for (let step = 0; step < MIN_CONTAINER_RANKS && !nearby.some((id) => nextIds.has(id)); step += 1) {
            nearby = [...new Set(nearby.flatMap((id) => (outgoing.get(id) ?? []).map((edge) => edge.to)))];
        }
        if (!nearby.some((id) => nextIds.has(id))) continue;

        const seen = new Set([catchEdge.to]);
        const queue = [catchEdge.to];
        const walked: GraphEdge[] = [];
        for (let head = 0; head < queue.length && !seen.has(catchEdge.from); head += 1) {
            if (nextIds.has(queue[head])) continue;
            for (const edge of outgoing.get(queue[head]) ?? []) {
                walked.push(edge);
                if (seen.has(edge.to)) continue;
                seen.add(edge.to);
                queue.push(edge.to);
            }
        }
        if (seen.has(catchEdge.from)) continue;

        // The handler starts the search, so a loop of its own is cut and depth counts from it.
        const predecessors = buildAcyclicPredecessors({ edges: walked, nodeIds: queue });
        const depths = measureDepths({ nodeIds: queue, predecessors });
        const reached = [...nextIds].filter((id) => seen.has(id));
        if (reached.some((id) => (depths.get(id) ?? 0) > MIN_CONTAINER_RANKS)) continue;
        const onTheWay = reached.flatMap((id) => predecessors.get(id) ?? []);
        for (let head = 0; head < onTheWay.length; head += 1) {
            onTheWay.push(...(predecessors.get(onTheWay[head]) ?? []));
        }
        if (!onTheWay.some((id) => childrenByContainer.has(id))) rejoining.add(catchEdge.id);
    }
    return rejoining;
}
