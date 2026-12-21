import type { GraphEdge } from '../types';
import { buildAcyclicPredecessors } from './catchLanes';

/** One dagre edge that ranks a container's catch handler below the container. */
export interface ContainerCatchLink {
    /** Id of the catch edge this link stands for. */
    edgeId: string;
    /** A state or end marker that ends the container. */
    from: string;
    /** The handler, or an entry state or hub when the handler is an open container. */
    to: string;
}

/** Parameters for {@link selectContainerCatchLinks}. */
export interface SelectContainerCatchLinksParams {
    /** Every link a container's catch edge could be ranked by. */
    candidates: ContainerCatchLink[];
    /** Every node id dagre lays out, in layout order. */
    nodeIds: string[];
    /** Every other edge dagre ranks. */
    rankedEdges: Array<{ from: string; to: string }>;
}

/**
 * Pick the links dagre needs to rank each container's catch handler below the container.
 *
 * The catch edge itself is drawn by hand, so a link only has to fix the order. Two kinds
 * are left out:
 * - A catch edge that leads back to an earlier state. It closes a loop, so its handler is
 *   already above the container.
 * - A link whose handler is already ranked below by a longer path, such as every container
 *   but the last in a chain that shares one handler. dagre pays for every rank an edge
 *   crosses, so keeping those would make the chain quadratic.
 *
 * Loops are broken first, and in an acyclic graph every edge that has a longer path beside
 * it can be dropped at once without losing any order.
 *
 * @param params.candidates - Every link a container's catch edge could be ranked by
 * @param params.nodeIds - Every node id dagre lays out, in layout order
 * @param params.rankedEdges - Every other edge dagre ranks
 * @returns The links to add to dagre, in the order of `candidates`
 *
 * @example
 * ```typescript
 * selectContainerCatchLinks({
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
export function selectContainerCatchLinks(params: SelectContainerCatchLinksParams): ContainerCatchLink[] {
    const { candidates, nodeIds, rankedEdges } = params;
    if (candidates.length === 0) return [];

    const predecessors = buildAcyclicPredecessors({ edges: [...rankedEdges, ...candidates], nodeIds });
    // A handler that is a container has one link per entry state. If any of them closes a
    // loop the whole edge does, and ranking the rest would pull those branches down.
    const loopEdgeIds = new Set(
        candidates
            .filter((link) => !predecessors.get(link.to)?.includes(link.from))
            .map((link) => link.edgeId),
    );

    const ancestorsByHandler = new Map<string, Set<string>>();
    const ancestorsAbove = (handler: string): Set<string> => {
        const cached = ancestorsByHandler.get(handler);
        if (cached) return cached;
        const ancestors = new Set<string>();
        const direct = new Set(predecessors.get(handler));
        // With a single predecessor there is no other path to look for.
        const queue = direct.size > 1 ? [...direct] : [];
        for (let head = 0; head < queue.length; head += 1) {
            for (const predecessor of predecessors.get(queue[head]) ?? []) {
                if (ancestors.has(predecessor)) continue;
                ancestors.add(predecessor);
                queue.push(predecessor);
            }
        }
        ancestorsByHandler.set(handler, ancestors);
        return ancestors;
    };

    return candidates.filter(
        (link) => !loopEdgeIds.has(link.edgeId) && !ancestorsAbove(link.to).has(link.from),
    );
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
 * rank. Ranking it below the container as well would put it between the two, on top of the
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
        const seen = new Set([catchEdge.to]);
        const queue = [catchEdge.to];
        let reachesNext = false;
        for (let head = 0; head < queue.length && !seen.has(catchEdge.from); head += 1) {
            if (nextIds.has(queue[head])) {
                reachesNext = true;
                continue;
            }
            for (const { to } of outgoing.get(queue[head]) ?? []) {
                if (seen.has(to)) continue;
                seen.add(to);
                queue.push(to);
            }
        }
        if (reachesNext && !seen.has(catchEdge.from)) rejoining.add(catchEdge.id);
    }
    return rejoining;
}
