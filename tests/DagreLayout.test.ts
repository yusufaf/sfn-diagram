import dagre from '@dagrejs/dagre';
import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { DagreLayout, type LayoutResult } from '../src/layout';
import type { StateNode, GraphEdge, AslDefinition, AslState, DiagramOptions, LayoutDirection } from '../src/types';
import { parseAsl } from '../src/AslParser';
import { applyCollapse, branchEndMarkerId, isMarkerNode, isOpenContainer, iteratorEndMarkerId } from '../src/graph';
import { CONTAINER_CLEARANCE, CONTAINER_HEADER_HEIGHT } from '../src/constants';
import { getTheme } from '../src/config/themes';
import { measureEdgeLabel } from '../src/layout/edgeLabel';
import { buildSharedCatchChain } from './performance/fixtures';
import { CATCH_LANE_MIN_RANK_SEPARATION, findLaneCollisions } from '../src/layout/catchLanes';
import {
    catchersInsideMap,
    convergingFanOut,
    interleavedHandlers,
    isLaneRoute,
    loopBackIntoChain,
    parallelBesideChain,
    parallelChainInChain,
    parallelInChain,
    pulledShape,
    randomCatchMachines,
    roundRobinHandlers,
    sameRowFanOut,
    wideFanOut,
} from './helpers/catchLaneFixtures';

const loadFixture = (name: string): AslDefinition => {
    const path = join(__dirname, 'fixtures', `${name}.asl.json`);
    return JSON.parse(readFileSync(path, 'utf-8'));
};

describe('DagreLayout', () => {
    const createTestNodes = (): StateNode[] => [
        {
            id: 'Start',
            label: 'Start',
            type: 'Pass',
            style: { fill: '#fff', stroke: '#000', strokeWidth: 2, shape: 'rect' },
        },
        {
            id: 'Process',
            label: 'Process',
            type: 'Task',
            style: { fill: '#fff', stroke: '#000', strokeWidth: 2, shape: 'rect' },
        },
        {
            id: 'End',
            label: 'End',
            type: 'Succeed',
            style: { fill: '#fff', stroke: '#000', strokeWidth: 3, shape: 'circle' },
        },
    ];

    const createTestEdges = (): GraphEdge[] => [
        { from: 'Start', id: 'Start->Process#normal#0', to: 'Process', type: 'normal' },
        { from: 'Process', id: 'Process->End#normal#0', to: 'End', type: 'normal' },
    ];

    describe('Layout calculation', () => {
        it('returns only nodes and edges', () => {
            const result = new DagreLayout({}).calculate(createTestNodes(), createTestEdges());

            expect(Object.keys(result).sort()).toEqual(['edges', 'nodes']);
        });

        it('should calculate positions for nodes', () => {
            const layout = new DagreLayout({});
            const result = layout.calculate(createTestNodes(), createTestEdges());

            expect(result.nodes).toHaveLength(3);
            result.nodes.forEach((node) => {
                expect(node.x).toBeDefined();
                expect(node.y).toBeDefined();
                expect(typeof node.x).toBe('number');
                expect(typeof node.y).toBe('number');
            });
        });

        it('should maintain node properties after layout', () => {
            const layout = new DagreLayout({});
            const nodes = createTestNodes();
            const result = layout.calculate(nodes, createTestEdges());

            result.nodes.forEach((layoutNode) => {
                const originalNode = nodes.find((n) => n.id === layoutNode.id);
                expect(layoutNode.id).toBe(originalNode?.id);
                expect(layoutNode.type).toBe(originalNode?.type);
                expect(layoutNode.label).toBe(originalNode?.label);
            });
        });
    });

    describe('Layout direction', () => {
        it('should support top-to-bottom layout', () => {
            const layout = new DagreLayout({ layout: 'TB' });
            const result = layout.calculate(createTestNodes(), createTestEdges());

            const start = result.nodes.find((n) => n.id === 'Start')!;
            const end = result.nodes.find((n) => n.id === 'End')!;

            // In TB layout, start should be above end
            expect(start.y).toBeLessThan(end.y);
        });

        it('should support left-to-right layout', () => {
            const layout = new DagreLayout({ layout: 'LR' });
            const result = layout.calculate(createTestNodes(), createTestEdges());

            const start = result.nodes.find((n) => n.id === 'Start')!;
            const end = result.nodes.find((n) => n.id === 'End')!;

            // In LR layout, start should be to the left of end
            expect(start.x).toBeLessThan(end.x);
        });
    });

    describe('Node sizing', () => {
        it('should use custom node dimensions', () => {
            const layout = new DagreLayout({
                nodeWidth: 200,
                nodeHeight: 80,
            });

            const result = layout.calculate(createTestNodes(), createTestEdges());

            result.nodes.forEach((node) => {
                expect(node.width).toBeDefined();
                expect(node.height).toBeDefined();
            });
        });

        it('should handle circle shapes with square dimensions', () => {
            const nodes: StateNode[] = [
                {
                    id: 'Success',
                    label: 'Success',
                    type: 'Succeed',
                    style: { fill: '#fff', stroke: '#000', strokeWidth: 3, shape: 'circle' },
                },
            ];

            const layout = new DagreLayout({ nodeWidth: 100, nodeHeight: 60 });
            const result = layout.calculate(nodes, []);

            const successNode = result.nodes[0];
            // Circle nodes should have square dimensions (max of width/height)
            expect(successNode.width).toBe(successNode.height);
        });

        it('should handle diamond shapes with larger dimensions', () => {
            const nodes: StateNode[] = [
                {
                    id: 'Choice',
                    label: 'Choice',
                    type: 'Choice',
                    style: { fill: '#fff', stroke: '#000', strokeWidth: 2, shape: 'diamond' },
                },
            ];

            const layout = new DagreLayout({ nodeWidth: 100, nodeHeight: 60 });
            const result = layout.calculate(nodes, []);

            const choiceNode = result.nodes[0];
            // Diamond nodes need ~20% more space for rotation
            expect(choiceNode.width).toBeGreaterThan(100);
            expect(choiceNode.height).toBeGreaterThan(60);
        });
    });

    describe('Edge routing', () => {
        it('should include points for edge routing', () => {
            const layout = new DagreLayout({});
            const result = layout.calculate(createTestNodes(), createTestEdges());

            expect(result.edges).toHaveLength(2);
            result.edges.forEach((edge) => {
                expect(edge.points).toBeDefined();
                expect(Array.isArray(edge.points)).toBe(true);
                if (edge.points && edge.points.length > 0) {
                    edge.points.forEach((point) => {
                        expect(point.x).toBeDefined();
                        expect(point.y).toBeDefined();
                    });
                }
            });
        });
    });

    describe('Spacing configuration', () => {
        it('should respect rankSeparation configuration', () => {
            const layout = new DagreLayout({ rankSeparation: 100 });
            const result = layout.calculate(createTestNodes(), createTestEdges());

            expect(result.nodes.length).toBeGreaterThan(0);
            // Nodes should be spaced according to rankSeparation
        });

        it('should respect nodeSeparation configuration', () => {
            const layout = new DagreLayout({ nodeSeparation: 80 });
            const result = layout.calculate(createTestNodes(), createTestEdges());

            expect(result.nodes.length).toBeGreaterThan(0);
            // Nodes should be spaced according to nodeSeparation
        });
    });

    describe('parallel edges', () => {
        it('routes two edges sharing from/to along different paths', () => {
            const { edges, nodes } = parseAsl({ definition: loadFixture('parallel-edges') });
            const layout = new DagreLayout({});

            const result = layout.calculate(nodes, edges);

            const routeToWork = result.edges.filter(
                (edge) => edge.from === 'Route' && edge.to === 'Work',
            );

            expect(routeToWork).toHaveLength(2);
            expect(routeToWork[0].points).not.toEqual(routeToWork[1].points);
            for (const edge of routeToWork) {
                expect(edge.points?.length ?? 0).toBeGreaterThan(0);
            }
        });

        it('fans three self-loops on one node into distinct, monotonically nested arcs', () => {
            const { edges, nodes } = parseAsl({ definition: loadFixture('parallel-edges') });
            const layout = new DagreLayout({});

            const result = layout.calculate(nodes, edges);

            const selfLoops = result.edges.filter(
                (edge) => edge.from === 'Work' && edge.to === 'Work',
            );

            expect(selfLoops).toHaveLength(3);

            const apexes = selfLoops.map((edge) => JSON.stringify(edge.points?.[1]));
            expect(new Set(apexes).size).toBe(3);

            // Each additional loop must nest strictly further out (to the right, for the
            // default right-hand loop), not merely land somewhere different - a
            // non-monotonic loopIndex bug would still pass a bare distinctness check.
            const workNode = result.nodes.find((node) => node.id === 'Work')!;
            const rightX = (workNode.x || 0) + (workNode.width || 0) / 2;
            const apexOffsets = selfLoops.map((edge) => (edge.points?.[1]?.x ?? 0) - rightX);
            for (let index = 1; index < apexOffsets.length; index++) {
                expect(apexOffsets[index]).toBeGreaterThan(apexOffsets[index - 1]);
            }
        });

        it('fans self-loops in the LR layout too, nesting monotonically outward', () => {
            const { edges, nodes } = parseAsl({ definition: loadFixture('parallel-edges') });
            const layout = new DagreLayout({ layout: 'LR' });

            const result = layout.calculate(nodes, edges);

            const selfLoops = result.edges.filter(
                (edge) => edge.from === 'Work' && edge.to === 'Work',
            );

            const apexes = selfLoops.map((edge) => JSON.stringify(edge.points?.[1]));
            expect(new Set(apexes).size).toBe(3);

            // The LR loop bulges off the top of the node, so nesting further out means a
            // strictly growing distance above the node - i.e. a strictly decreasing apex y.
            const workNode = result.nodes.find((node) => node.id === 'Work')!;
            const topY = (workNode.y || 0) - (workNode.height || 0) / 2;
            const apexOffsets = selfLoops.map((edge) => topY - (edge.points?.[1]?.y ?? 0));
            for (let index = 1; index < apexOffsets.length; index++) {
                expect(apexOffsets[index]).toBeGreaterThan(apexOffsets[index - 1]);
            }
        });
    });
});

describe('DagreLayout with collapsed containers', () => {
    const parallelAsl: AslDefinition = {
        StartAt: 'FanOut',
        States: {
            FanOut: {
                Type: 'Parallel',
                Branches: [
                    { StartAt: 'Branch1', States: { Branch1: { Type: 'Task', Resource: 'arn:b1', End: true } } },
                    { StartAt: 'Branch2', States: { Branch2: { Type: 'Task', Resource: 'arn:b2', End: true } } },
                ],
                Next: 'Done',
            },
            Done: { Type: 'Succeed' },
        },
    };

    it('gives a collapsed container real dagre-computed dimensions, not a bounding box', () => {
        const parsed = parseAsl({ definition: parallelAsl });
        const collapsed = applyCollapse({ collapse: true, edges: parsed.edges, nodes: parsed.nodes });
        const layout = new DagreLayout({});
        const result = layout.calculate(collapsed.nodes, collapsed.edges);

        const fanOut = result.nodes.find((node) => node.id === 'FanOut');
        expect(fanOut?.width).toBe(120); // default nodeWidth, not a children-derived bounding box
        expect(fanOut?.height).toBe(60); // default nodeHeight
    });

    it('produces a smaller overall graph than the uncollapsed layout', () => {
        const parsed = parseAsl({ definition: parallelAsl });
        const expandedLayout = new DagreLayout({}).calculate(parsed.nodes, parsed.edges);

        const collapsed = applyCollapse({ collapse: true, edges: parsed.edges, nodes: parsed.nodes });
        const collapsedLayout = new DagreLayout({}).calculate(collapsed.nodes, collapsed.edges);

        const bottomOf = (result: LayoutResult): number =>
            Math.max(...result.nodes.map((node) => (node.y ?? 0) + (node.height ?? 0) / 2));

        expect(bottomOf(collapsedLayout)).toBeGreaterThan(0);
        expect(bottomOf(collapsedLayout)).toBeLessThan(bottomOf(expandedLayout));
    });

    // The container -> Next edge is visual-only, and the non-visual end-marker edge
    // that used to carry its ranking is deleted along with the container's
    // descendants. Without the collapsed-container exception in the ranking filter,
    // the successor gets no rank relative to the placeholder and can land above it.
    it('ranks the successor of a collapsed container below the placeholder', () => {
        const parsed = parseAsl({ definition: parallelAsl });
        const collapsed = applyCollapse({ collapse: true, edges: parsed.edges, nodes: parsed.nodes });
        const result = new DagreLayout({}).calculate(collapsed.nodes, collapsed.edges);

        const fanOut = result.nodes.find((node) => node.id === 'FanOut');
        const done = result.nodes.find((node) => node.id === 'Done');
        expect(done?.y).toBeGreaterThan(fanOut?.y as number);
    });

    it('keeps a whole Next chain after a collapsed container in rank order', () => {
        const chainAsl: AslDefinition = {
            StartAt: 'Start',
            States: {
                Start: { Type: 'Pass', Next: 'FanOut' },
                FanOut: {
                    Type: 'Parallel',
                    Branches: [
                        {
                            StartAt: 'Branch1',
                            States: { Branch1: { Type: 'Task', Resource: 'arn:b1', End: true } },
                        },
                        {
                            StartAt: 'Branch2',
                            States: { Branch2: { Type: 'Task', Resource: 'arn:b2', End: true } },
                        },
                    ],
                    Next: 'Audit',
                },
                Audit: { Type: 'Pass', Next: 'Notify' },
                Notify: { Type: 'Pass', Next: 'Done' },
                Done: { Type: 'Succeed' },
            },
        };

        const parsed = parseAsl({ definition: chainAsl });
        const collapsed = applyCollapse({ collapse: true, edges: parsed.edges, nodes: parsed.nodes });
        const result = new DagreLayout({}).calculate(collapsed.nodes, collapsed.edges);

        const positionsById = new Map(result.nodes.map((node) => [node.id, node.y as number]));
        const rankOrder = ['Start', 'FanOut', 'Audit', 'Notify', 'Done'];
        for (let index = 1; index < rankOrder.length; index++) {
            expect(positionsById.get(rankOrder[index])).toBeGreaterThan(
                positionsById.get(rankOrder[index - 1]) as number,
            );
        }
    });
});

describe('Self-loop edges', () => {
    it('routes a non-visualOnly self-loop instead of dropping it', () => {
        const asl = loadFixture('self-loop');
        const { nodes, edges } = parseAsl({ definition: asl });
        const layout = new DagreLayout({});
        const result = layout.calculate(nodes, edges);

        const selfLoop = result.edges.find((edge) => edge.from === edge.to);
        expect(selfLoop).toBeDefined();
        expect(selfLoop!.points).toBeDefined();
        expect(selfLoop!.points!.length).toBeGreaterThanOrEqual(2);
    });

    it('routes the loop off the top edge under LR/RL instead of always the right edge', () => {
        const asl = loadFixture('self-loop');
        const { nodes, edges } = parseAsl({ definition: asl });

        for (const rankdir of ['LR', 'RL'] as const) {
            const layout = new DagreLayout({ layout: rankdir });
            const result = layout.calculate(nodes, edges);
            const node = result.nodes.find((candidate) => candidate.id === 'CheckStatus')!;
            const selfLoop = result.edges.find((edge) => edge.from === edge.to)!;
            const [entry, apex, exit] = selfLoop.points!;

            // The loop should bulge upward off the node's top edge (y decreases),
            // not out to the right (x increases) - it must stay perpendicular to
            // the horizontal flow direction so it never crosses the outgoing edge.
            expect(apex.y).toBeLessThan(node.y as number);
            expect(apex.x).toBeCloseTo(node.x as number, 5);
            expect(entry.y).toBeCloseTo(exit.y as number, 5);
        }
    });

    it('still routes the loop off the right edge under TB/BT', () => {
        const asl = loadFixture('self-loop');
        const { nodes, edges } = parseAsl({ definition: asl });

        for (const rankdir of ['TB', 'BT'] as const) {
            const layout = new DagreLayout({ layout: rankdir });
            const result = layout.calculate(nodes, edges);
            const node = result.nodes.find((candidate) => candidate.id === 'CheckStatus')!;
            const selfLoop = result.edges.find((edge) => edge.from === edge.to)!;
            const [entry, apex, exit] = selfLoop.points!;

            expect(apex.x).toBeGreaterThan(node.x as number);
            expect(apex.y).toBeCloseTo(node.y as number, 5);
            expect(entry.x).toBeCloseTo(exit.x as number, 5);
        }
    });
});

describe('Container edge direction', () => {
    // Under LR/RL the container's entry/exit sides are left/right, not top/bottom -
    // a fixed vertical anchor would route these edges diagonally across the box.
    it('routes the container -> branch-start edge off the container\'s entry side, ducking under the header on TB/BT', () => {
        const asl = loadFixture('parallel');
        const { nodes, edges } = parseAsl({ definition: asl });

        for (const rankdir of ['TB', 'LR', 'RL', 'BT'] as const) {
            const layout = new DagreLayout({ layout: rankdir });
            const result = layout.calculate(nodes, edges);
            const container = result.nodes.find((node) => node.id === 'ParallelExecution')!;
            const entryEdge = result.edges.find(
                (edge) => edge.from === 'ParallelExecution' && edge.to === 'Branch1',
            )!;
            const [start] = entryEdge.points!;

            const containerX = container.x as number;
            const containerY = container.y as number;
            const halfWidth = (container.width as number) / 2;
            const halfHeight = (container.height as number) / 2;

            switch (rankdir) {
                case 'TB':
                    expect(start.y).toBeCloseTo(containerY - halfHeight + CONTAINER_HEADER_HEIGHT, 5);
                    break;
                case 'BT':
                    expect(start.y).toBeCloseTo(containerY + halfHeight - CONTAINER_HEADER_HEIGHT, 5);
                    break;
                case 'LR':
                    expect(start.x).toBeCloseTo(containerX - halfWidth, 5);
                    break;
                case 'RL':
                    expect(start.x).toBeCloseTo(containerX + halfWidth, 5);
                    break;
            }
        }
    });

    it('routes the container -> Next edge off the container\'s exit side (the opposite side from entry)', () => {
        const asl = loadFixture('parallel');
        const { nodes, edges } = parseAsl({ definition: asl });

        for (const rankdir of ['TB', 'LR', 'RL', 'BT'] as const) {
            const layout = new DagreLayout({ layout: rankdir });
            const result = layout.calculate(nodes, edges);
            const container = result.nodes.find((node) => node.id === 'ParallelExecution')!;
            const nextEdge = result.edges.find(
                (edge) => edge.from === 'ParallelExecution' && edge.to === 'FinalState',
            )!;
            const [start] = nextEdge.points!;

            const containerX = container.x as number;
            const containerY = container.y as number;
            const halfWidth = (container.width as number) / 2;
            const halfHeight = (container.height as number) / 2;

            switch (rankdir) {
                case 'TB':
                    expect(start.y).toBeCloseTo(containerY + halfHeight, 5);
                    break;
                case 'BT':
                    expect(start.y).toBeCloseTo(containerY - halfHeight, 5);
                    break;
                case 'LR':
                    expect(start.x).toBeCloseTo(containerX + halfWidth, 5);
                    break;
                case 'RL':
                    expect(start.x).toBeCloseTo(containerX - halfWidth, 5);
                    break;
            }
        }
    });

    describe('Edge labels', () => {
        const themeFontSize = 14;
        const layoutLongCondition = (rankdir: 'LR' | 'TB', stripLabels = false) => {
            const { edges, nodes } = parseAsl({ definition: loadFixture('long-condition') });
            const laidOutEdges = stripLabels
                ? edges.map((edge) => ({ ...edge, label: undefined }))
                : edges;
            return new DagreLayout({ layout: rankdir }).calculate(nodes, laidOutEdges);
        };

        it('reserves a label position for labelled edges only', () => {
            const { edges } = layoutLongCondition('TB');

            for (const edge of edges) {
                if (edge.label) {
                    expect(Number.isFinite(edge.labelPosition?.x)).toBe(true);
                    expect(Number.isFinite(edge.labelPosition?.y)).toBe(true);
                } else {
                    expect(edge.labelPosition).toBeUndefined();
                }
            }
            expect(edges.filter((edge) => edge.labelPosition)).toHaveLength(3);
        });

        it.each(['TB', 'LR'] as const)('keeps the reserved label box off every node (%s)', (rankdir) => {
            const { edges, nodes } = layoutLongCondition(rankdir);

            for (const edge of edges) {
                const { labelPosition } = edge;
                const box = measureEdgeLabel({ label: edge.label ?? '', themeFontSize });
                for (const node of nodes) {
                    const separatedX =
                        Math.abs((labelPosition?.x ?? 0) - (node.x ?? 0)) >=
                        (box.width + (node.width ?? 0)) / 2 - 0.5;
                    const separatedY =
                        Math.abs((labelPosition?.y ?? 0) - (node.y ?? 0)) >=
                        (box.height + (node.height ?? 0)) / 2 - 0.5;
                    expect(separatedX || separatedY, `${edge.id} label on ${node.id}`).toBe(true);
                }
            }
        });

        it('spaces ranks apart by at least the label height', () => {
            const rankGap = (layout: ReturnType<typeof layoutLongCondition>): number => {
                const route = layout.nodes.find((node) => node.id === 'Route');
                const priority = layout.nodes.find((node) => node.id === 'Priority');
                return (priority?.y ?? 0) - (route?.y ?? 0);
            };
            const labelHeight = measureEdgeLabel({ label: 'x', themeFontSize }).height;

            const labelled = rankGap(layoutLongCondition('TB'));
            const unlabelled = rankGap(layoutLongCondition('TB', true));

            expect(labelled - unlabelled).toBeGreaterThanOrEqual(labelHeight - 0.5);
        });
    });
});

type FlowLayout = LayoutDirection;

interface MapStateParams {
    next?: string;
    prefix: string;
}

interface BuildForkChainParams {
    branchCount?: number;
    branchOf: (prefix: string) => AslDefinition;
    length: number;
}

interface LayoutOfParams {
    definition: AslDefinition;
    layout: FlowLayout;
    options?: DiagramOptions;
}

interface SpanAlongParams {
    layout: FlowLayout;
    result: LayoutResult;
}

interface FlowSpan {
    centre: number;
    end: number;
    start: number;
}

const mapState = ({ next, prefix }: MapStateParams): AslState => ({
    Type: 'Map',
    ItemProcessor: {
        StartAt: `${prefix}Task`,
        States: {
            [`${prefix}Task`]: {
                Type: 'Task',
                Resource: 'arn:aws:lambda:us-east-1:123456789012:function:Worker',
                End: true,
            },
        },
    },
    ...(next ? { Next: next } : { End: true }),
});

const threePasses = (prefix: string): AslDefinition => ({
    StartAt: `${prefix}P0`,
    States: {
        [`${prefix}P0`]: { Type: 'Pass', Next: `${prefix}P1` },
        [`${prefix}P1`]: { Type: 'Pass', Next: `${prefix}P2` },
        [`${prefix}P2`]: { Type: 'Pass', End: true },
    },
});

/** `Start -> Outer[Inner[Loop Map]] -> Done`: a Parallel nested two deep at both ends of a branch. */
const nestedTwoDeep: AslDefinition = {
    StartAt: 'Start',
    States: {
        Start: { Type: 'Pass', Next: 'Outer' },
        Outer: {
            Type: 'Parallel',
            Branches: [
                {
                    StartAt: 'Inner',
                    States: {
                        Inner: {
                            Type: 'Parallel',
                            Branches: [{ StartAt: 'Loop', States: { Loop: mapState({ prefix: 'Loop' }) } }],
                            End: true,
                        },
                    },
                },
            ],
            Next: 'Done',
        },
        Done: { Type: 'Succeed' },
    },
};

const branchShapes: Record<string, (prefix: string) => AslDefinition> = {
    'a Map as its only state': (prefix) => ({
        StartAt: `${prefix}Map`,
        States: { [`${prefix}Map`]: mapState({ prefix }) },
    }),
    'a Map as its last state': (prefix) => ({
        StartAt: `${prefix}Lead`,
        States: {
            [`${prefix}Lead`]: { Type: 'Pass', Next: `${prefix}Map` },
            [`${prefix}Map`]: mapState({ prefix }),
        },
    }),
    'a Map as its first state': (prefix) => ({
        StartAt: `${prefix}Map`,
        States: {
            [`${prefix}Map`]: mapState({ next: `${prefix}After`, prefix }),
            [`${prefix}After`]: { Type: 'Pass', End: true },
        },
    }),
    'a Parallel holding a Map as its only state': (prefix) => ({
        StartAt: `${prefix}Inner`,
        States: {
            [`${prefix}Inner`]: {
                Type: 'Parallel',
                Branches: [{ StartAt: `${prefix}Map`, States: { [`${prefix}Map`]: mapState({ prefix }) } }],
                End: true,
            },
        },
    }),
};

const buildForkChain = ({ branchCount, branchOf, length }: BuildForkChainParams): AslDefinition => {
    const states: Record<string, AslState> = {};
    for (let index = 0; index < length; index++) {
        states[`Fork${index}`] = {
            Type: 'Parallel',
            Branches: Array.from({ length: branchCount ?? 2 }, (_, branchIndex) =>
                branchOf(`F${index}B${branchIndex}`),
            ),
            Next: index === length - 1 ? 'Done' : `Fork${index + 1}`,
        };
    }
    states.Done = { Type: 'Succeed' };
    return { StartAt: 'Fork0', States: states };
};

const layoutOf = ({ definition, layout, options }: LayoutOfParams): { parsed: StateNode[]; result: LayoutResult } => {
    const { edges, nodes } = parseAsl({ definition });
    return { parsed: nodes, result: new DagreLayout({ layout, ...options }).calculate(nodes, edges) };
};

const isVerticalLayout = (layout: FlowLayout): boolean => layout === 'TB' || layout === 'BT';

/** +1 when the flow runs towards larger coordinates (TB, LR), -1 when it runs back (BT, RL). */
const flowSignOf = (layout: FlowLayout): number => (layout === 'BT' || layout === 'RL' ? -1 : 1);

interface FlowOfPointParams {
    layout: FlowLayout;
    point: { x: number; y: number };
}

/** A point's coordinate along the flow axis, increasing downstream in every direction. */
const flowOfPoint = ({ layout, point }: FlowOfPointParams): number =>
    flowSignOf(layout) * (isVerticalLayout(layout) ? point.y : point.x);

interface FindLaidOutNodeParams {
    id: string;
    result: LayoutResult;
}

const findLaidOutNode = ({ id, result }: FindLaidOutNodeParams): StateNode => {
    const node = result.nodes.find((candidate) => candidate.id === id);
    if (!node) throw new Error(`No laid-out node '${id}'`);
    return node;
};

/**
 * Look up a laid-out node's span along the flow axis of `layout`, in flow order: in BT
 * and RL the coordinate is negated, so `start` is always the upstream edge.
 */
const spanAlong = ({ layout, result }: SpanAlongParams) => {
    return (id: string): FlowSpan => {
        const node = findLaidOutNode({ id, result });
        const vertical = isVerticalLayout(layout);
        const centre = flowSignOf(layout) * ((vertical ? node.y : node.x) ?? NaN);
        const size = (vertical ? node.height : node.width) ?? NaN;
        return { centre, end: centre + size / 2, start: centre - size / 2 };
    };
};

/** Look up a laid-out node's size across the flow axis of `layout`: its width in TB/BT, its height in LR/RL. */
const sizeAcross = ({ layout, result }: SpanAlongParams) => {
    return (id: string): number => {
        const node = findLaidOutNode({ id, result });
        return (isVerticalLayout(layout) ? node.width : node.height) ?? NaN;
    };
};

describe('Containers that start or end a branch', () => {
    interface DescendantIdsParams {
        containerId: string;
        nodes: StateNode[];
    }

    interface LaidOutDescendantIdsParams {
        containerId: string;
        nodes: StateNode[];
    }

    const descendantIds = ({ containerId, nodes }: DescendantIdsParams): string[] => {
        const nodesById = new Map(nodes.map((node) => [node.id, node]));
        const descendants: string[] = [];
        const visit = (id: string): void => {
            for (const childId of nodesById.get(id)?.children ?? []) {
                descendants.push(childId);
                visit(childId);
            }
        };
        visit(containerId);
        return descendants;
    };

    /** Ids under `containerId` that dagre laid out: markers and states, not open containers. */
    const laidOutDescendantIds = ({ containerId, nodes }: LaidOutDescendantIdsParams): string[] => {
        const nodesById = new Map(nodes.map((node) => [node.id, node]));
        return descendantIds({ containerId, nodes }).filter((id) => {
            const node = nodesById.get(id);
            return node !== undefined && !isOpenContainer(node);
        });
    };

    describe.each(['TB', 'LR'] as const)('%s', (layout) => {
        it.each(Object.entries(branchShapes))('stacks a Parallel chain whose branches have %s', (_name, branchOf) => {
            const { parsed, result } = layoutOf({ definition: buildForkChain({ branchOf, length: 3 }), layout });
            const span = spanAlong({ layout, result });

            for (const index of [1, 2]) {
                expect(span(`Fork${index}`).centre).toBeGreaterThan(span(`Fork${index - 1}`).end);
            }
            const doneStart = span('Done').start;
            const insideLastFork = laidOutDescendantIds({ containerId: 'Fork2', nodes: parsed });
            expect(insideLastFork.length).toBeGreaterThan(0);
            for (const id of insideLastFork) {
                expect(doneStart, id).toBeGreaterThan(span(id).end);
            }
        });
    });

    it('ranks the states around a Parallel nested two deep in the first state of a branch', () => {
        const { parsed, result } = layoutOf({ definition: nestedTwoDeep, layout: 'TB' });
        const span = spanAlong({ layout: 'TB', result });

        expect(span('LoopTask').start).toBeGreaterThan(span('Start').end);
        const doneStart = span('Done').start;
        for (const id of laidOutDescendantIds({ containerId: 'Outer', nodes: parsed })) {
            expect(doneStart, id).toBeGreaterThan(span(id).end);
        }
    });

    it('ranks Complete below the Map that ends a branch of nested-map', () => {
        const { result } = layoutOf({ definition: loadFixture('nested-map'), layout: 'TB' });
        const span = spanAlong({ layout: 'TB', result });

        expect(span(branchEndMarkerId('FanOut', 0)).centre).toBeGreaterThan(
            span(iteratorEndMarkerId('ProcessBatch')).centre,
        );
        expect(span('Complete').start).toBeGreaterThanOrEqual(span('FanOut').end);
    });
});

describe('Parallel chains', () => {
    const onePassBranch = (id: string): AslDefinition => ({
        StartAt: id,
        States: { [id]: { Type: 'Pass', End: true } },
    });

    const chainCases: [string, (prefix: string) => AslDefinition, number][] = [
        ['three Passes', threePasses, 2],
        ['three Passes, in three branches', threePasses, 3],
        ...Object.entries(branchShapes).map(
            ([name, branchOf]): [string, (prefix: string) => AslDefinition, number] => [name, branchOf, 2],
        ),
    ];

    describe.each(['TB', 'LR'] as const)('%s', (layout) => {
        it.each(chainCases)(
            'lays out each Parallel in a chain whose branches have %s at the size it has alone',
            (_name, branchOf, branchCount) => {
                const { result: aloneResult } = layoutOf({
                    definition: buildForkChain({ branchCount, branchOf, length: 1 }),
                    layout,
                });
                const alone = sizeAcross({ layout, result: aloneResult })('Fork0');
                const { result: chainResult } = layoutOf({
                    definition: buildForkChain({ branchCount, branchOf, length: 6 }),
                    layout,
                });
                const sizeOf = sizeAcross({ layout, result: chainResult });

                for (let index = 0; index < 6; index++) {
                    expect(sizeOf(`Fork${index}`), `Fork${index}`).toBeCloseTo(alone, 6);
                }
            },
        );
    });

    it.each(['TB', 'LR'] as const)(
        "keeps a Parallel's branches on one rank when a Choice loops back into it (%s)",
        (layout) => {
            const definition: AslDefinition = {
                StartAt: 'Init',
                States: {
                    Init: { Type: 'Pass', Next: 'Fork' },
                    Fork: {
                        Type: 'Parallel',
                        Branches: [onePassBranch('ForkB0'), onePassBranch('ForkB1')],
                        Next: 'Check',
                    },
                    Check: {
                        Type: 'Choice',
                        Choices: [{ Variable: '$.again', BooleanEquals: true, Next: 'Fork' }],
                        Default: 'Done',
                    },
                    Done: { Type: 'Succeed' },
                },
            };
            const { result } = layoutOf({ definition, layout });
            const span = spanAlong({ layout, result });

            expect(span('ForkB1').centre).toBeCloseTo(span('ForkB0').centre, 6);
            for (const id of ['ForkB0', 'ForkB1']) {
                expect(span('Check').start, id).toBeGreaterThan(span(id).end);
            }
        },
    );

    describe.each(['TB', 'LR'] as const)('a Parallel that is the first state (%s)', (layout) => {
        const loopChoice = (next: string): AslState => ({
            Type: 'Choice',
            Choices: [{ Variable: '$.again', BooleanEquals: true, Next: 'Fork' }],
            Default: next,
        });

        it.each([
            ['one Choice loops', ['Check']],
            ['two Choices loop', ['Check', 'Recheck']],
        ] as const)('keeps its branches on one rank above its successor when %s back into it', (_name, choices) => {
            const states: Record<string, AslState> = {
                Fork: {
                    Type: 'Parallel',
                    Branches: [onePassBranch('ForkB0'), onePassBranch('ForkB1')],
                    Next: choices[0],
                },
            };
            choices.forEach((id, index) => {
                states[id] = loopChoice(choices[index + 1] ?? 'Done');
            });
            states.Done = { Type: 'Succeed' };
            const { result } = layoutOf({ definition: { StartAt: 'Fork', States: states }, layout });
            const span = spanAlong({ layout, result });

            expect(span('ForkB1').centre).toBeCloseTo(span('ForkB0').centre, 6);
            expect(span('Check').start).toBeGreaterThan(span('Fork').end);
        });
    });

    it("ranks a Parallel's entry states below the later of two states that lead into it", () => {
        const definition: AslDefinition = {
            StartAt: 'Route',
            States: {
                Route: {
                    Type: 'Choice',
                    Choices: [{ Variable: '$.short', BooleanEquals: true, Next: 'Short' }],
                    Default: 'Long1',
                },
                Short: { Type: 'Pass', Next: 'Fork' },
                Long1: { Type: 'Pass', Next: 'Long2' },
                Long2: { Type: 'Pass', Next: 'Long3' },
                Long3: { Type: 'Pass', Next: 'Fork' },
                Fork: {
                    Type: 'Parallel',
                    Branches: [onePassBranch('ForkB0'), onePassBranch('ForkB1')],
                    Next: 'Done',
                },
                Done: { Type: 'Succeed' },
            },
        };
        const { result } = layoutOf({ definition, layout: 'TB' });
        const span = spanAlong({ layout: 'TB', result });

        for (const entry of ['ForkB0', 'ForkB1']) {
            expect(span(entry).start, entry).toBeGreaterThan(span('Short').end);
            expect(span(entry).start, entry).toBeGreaterThan(span('Long3').end);
        }
    });
});

describe('Container boxes along the flow axis', () => {
    interface ClearanceViolationsParams {
        layout: FlowLayout;
        result: LayoutResult;
    }

    interface FlowRect {
        crossEnd: number;
        crossStart: number;
        first: number;
        flowEnd: number;
        flowStart: number;
        id: string;
        last: number;
    }

    /**
     * Every container box that comes closer than CONTAINER_CLEARANCE to a state or
     * box before or after it, as `"earlier~later: gap"`. Only pairs that overlap across the
     * flow axis and sit on different layers count: a neighbour that shares a layer with a
     * box is cleared across the flow instead (see "Container boxes across the flow axis").
     */
    const clearanceViolations = ({ layout, result }: ClearanceViolationsParams): string[] => {
        const vertical = isVerticalLayout(layout);
        const nodesById = new Map(result.nodes.map((node) => [node.id, node]));
        const descendants = new Map<string, Set<string>>();
        const descendantsOf = (id: string): Set<string> => {
            const cached = descendants.get(id);
            if (cached) return cached;
            const found = new Set<string>();
            descendants.set(id, found);
            for (const childId of nodesById.get(id)?.children ?? []) {
                found.add(childId);
                for (const nested of descendantsOf(childId)) found.add(nested);
            }
            return found;
        };
        const centreOf = (node: StateNode): number =>
            flowOfPoint({ layout, point: { x: node.x ?? 0, y: node.y ?? 0 } });
        const rectOf = (node: StateNode, first: number, last: number): FlowRect => {
            const centre = centreOf(node);
            const halfFlow = ((vertical ? node.height : node.width) ?? 0) / 2;
            const crossCentre = (vertical ? node.x : node.y) ?? 0;
            const halfCross = ((vertical ? node.width : node.height) ?? 0) / 2;
            return {
                crossEnd: crossCentre + halfCross,
                crossStart: crossCentre - halfCross,
                first,
                flowEnd: centre + halfFlow,
                flowStart: centre - halfFlow,
                id: node.id,
                last,
            };
        };

        const leafRects = result.nodes
            .filter((node) => !isOpenContainer(node))
            .map((node) => rectOf(node, centreOf(node), centreOf(node)));
        const boxRects: FlowRect[] = [];
        for (const container of result.nodes.filter((node) => isOpenContainer(node))) {
            const leaves = [...descendantsOf(container.id)]
                .map((id) => nodesById.get(id))
                .filter((node): node is StateNode => node !== undefined && !isOpenContainer(node));
            if (!leaves.some((node) => !isMarkerNode(node))) continue;
            const centres = leaves.map(centreOf);
            boxRects.push(rectOf(container, Math.min(...centres), Math.max(...centres)));
        }

        const violations = new Set<string>();
        for (const box of boxRects) {
            for (const other of [...leafRects, ...boxRects]) {
                if (other.id === box.id || descendantsOf(box.id).has(other.id)) continue;
                if (descendantsOf(other.id).has(box.id)) continue;
                if (Math.min(box.crossEnd, other.crossEnd) - Math.max(box.crossStart, other.crossStart) <= 1e-6) continue;
                const pair = other.last < box.first ? [other, box] : box.last < other.first ? [box, other] : undefined;
                if (!pair) continue;
                const [earlier, later] = pair;
                const gap = later.flowStart - earlier.flowEnd;
                if (gap < CONTAINER_CLEARANCE - 1e-6) violations.add(`${earlier.id}~${later.id}: ${gap.toFixed(1)}`);
            }
        }
        return [...violations];
    };

    interface GapParams {
        earlier: string;
        later: string;
        span: (id: string) => FlowSpan;
    }

    const gap = ({ earlier, later, span }: GapParams): number => span(later).start - span(earlier).end;

    const twoMapsInARow: AslDefinition = {
        StartAt: 'A',
        States: {
            A: { Type: 'Pass', Next: 'M1' },
            M1: mapState({ next: 'M2', prefix: 'M1' }),
            M2: mapState({ next: 'B', prefix: 'M2' }),
            B: { Type: 'Succeed' },
        },
    };

    const forkPairs: [string, string][] = [
        ['Fork0', 'Fork1'],
        ['Fork1', 'Fork2'],
        ['Fork2', 'Done'],
    ];

    const shapes: [string, AslDefinition, [string, string][]][] = [
        [
            'a Parallel chain whose branches are three Passes',
            buildForkChain({ branchOf: threePasses, length: 3 }),
            forkPairs,
        ],
        [
            'a Parallel chain whose branches are a single Map',
            buildForkChain({ branchOf: branchShapes['a Map as its only state'], length: 3 }),
            forkPairs,
        ],
        [
            'a Parallel nested two deep at both ends of a branch',
            nestedTwoDeep,
            [
                ['Start', 'Outer'],
                ['Start', 'Inner'],
                ['Outer', 'Done'],
                ['Inner', branchEndMarkerId('Outer', 0)],
            ],
        ],
        [
            'two Maps in a row',
            twoMapsInARow,
            [
                ['A', 'M1'],
                ['M1', 'M2'],
                ['M2', 'B'],
            ],
        ],
    ];

    describe.each(['TB', 'LR', 'BT', 'RL'] as const)('%s', (layout) => {
        it.each(shapes)('keeps the box of %s clear of the states before and after it', (_name, definition, pairs) => {
            const { result } = layoutOf({ definition, layout });
            const span = spanAlong({ layout, result });

            for (const [earlier, later] of pairs) {
                expect(gap({ earlier, later, span }), `${earlier} -> ${later}`).toBeGreaterThanOrEqual(
                    CONTAINER_CLEARANCE - 1e-6,
                );
            }
        });
    });

    describe('adds only the space a boundary is missing', () => {
        it.each(['TB', 'BT'] as const)('around a Parallel nested two deep in %s', (layout) => {
            const { result } = layoutOf({ definition: nestedTwoDeep, layout });
            const span = spanAlong({ layout, result });

            expect(gap({ earlier: 'Start', later: 'Outer', span })).toBeCloseTo(10, 6);
            expect(gap({ earlier: 'Outer', later: 'Done', span })).toBeCloseTo(10, 6);
        });

        it('in a Parallel chain whose branches are a single Map', () => {
            const definition = buildForkChain({ branchOf: branchShapes['a Map as its only state'], length: 3 });
            const { result } = layoutOf({ definition, layout: 'TB' });
            const span = spanAlong({ layout: 'TB', result });

            expect(gap({ earlier: 'Fork0', later: 'Fork1', span })).toBeCloseTo(10, 6);
            expect(gap({ earlier: 'Fork2', later: 'Done', span })).toBeCloseTo(10, 6);
        });

        it('and nothing around a Parallel that already has the room', () => {
            const definition: AslDefinition = {
                StartAt: 'Lead',
                States: {
                    Lead: { Type: 'Pass', Next: 'Fork' },
                    Fork: { Type: 'Parallel', Branches: [threePasses('B0'), threePasses('B1')], Next: 'Done' },
                    Done: { Type: 'Succeed' },
                },
            };
            const { result } = layoutOf({ definition, layout: 'TB' });
            const span = spanAlong({ layout: 'TB', result });

            expect(gap({ earlier: 'Lead', later: 'Fork', span })).toBeCloseTo(10, 6);
            expect(gap({ earlier: 'Fork', later: 'Done', span })).toBeCloseTo(26, 6);
        });
    });

    describe('with a rank separation below the clearance', () => {
        const leadMapDone: AslDefinition = {
            StartAt: 'Lead',
            States: {
                Lead: { Type: 'Pass', Next: 'Map' },
                Map: mapState({ next: 'Done', prefix: 'Map' }),
                Done: { Type: 'Succeed' },
            },
        };

        it.each([
            [20, 10],
            [0, 0],
        ])('at rankSeparation %d keeps a Map %d px clear', (rankSeparation, clearance) => {
            const { result } = layoutOf({ definition: leadMapDone, layout: 'TB', options: { rankSeparation } });
            const span = spanAlong({ layout: 'TB', result });

            expect(gap({ earlier: 'Lead', later: 'Map', span })).toBeCloseTo(clearance, 6);
            expect(gap({ earlier: 'Map', later: 'Done', span })).toBeCloseTo(clearance, 6);
        });
    });

    const fixtureNames = readdirSync(join(__dirname, 'fixtures'))
        .filter((file) => file.endsWith('.asl.json'))
        .map((file) => file.slice(0, -'.asl.json'.length));

    describe.each(['TB', 'LR', 'BT', 'RL'] as const)('every fixture in %s', (layout) => {
        it.each(fixtureNames)('leaves the boxes of %s the clearance', (name) => {
            const { result } = layoutOf({ definition: loadFixture(name), layout });
            expect(clearanceViolations({ layout, result })).toEqual([]);
        });
    });

    /** Labelled edges in every direction, some of them wholly before a box the layout moves. */
    const bypass: AslDefinition = {
        StartAt: 'Gate',
        States: {
            Gate: {
                Type: 'Choice',
                Choices: [{ Variable: '$.y', BooleanEquals: true, Next: 'Start' }],
                Default: 'Start',
            },
            Start: {
                Type: 'Choice',
                Choices: [{ Variable: '$.skip', BooleanEquals: true, Next: 'Check' }],
                Default: 'Outer',
            },
            Outer: { ...nestedTwoDeep.States.Outer, Next: 'Check' } as AslState,
            Check: {
                Type: 'Choice',
                Choices: [{ Variable: '$.again', BooleanEquals: true, Next: 'Retry' }],
                Default: 'Finish',
            },
            Retry: { Type: 'Pass', End: true },
            Finish: { Type: 'Succeed' },
        },
    };

    it.each(['TB', 'LR', 'BT', 'RL'] as const)('moves edge points and labels with the states in %s', (layout) => {
        const { result } = layoutOf({ definition: bypass, layout });
        const span = spanAlong({ layout, result });
        const nodesById = new Map(result.nodes.map((node) => [node.id, node]));
        const within = (flow: number, { end, start }: FlowSpan): boolean => flow >= start - 1e-6 && flow <= end + 1e-6;
        let labels = 0;

        for (const edge of result.edges) {
            const from = nodesById.get(edge.from);
            const to = nodesById.get(edge.to);
            if (edge.visualOnly || edge.from === edge.to || !from || !to) continue;
            if (isOpenContainer(from) || isOpenContainer(to)) continue;
            const first = edge.points[0];
            const last = edge.points[edge.points.length - 1];
            expect(within(flowOfPoint({ layout, point: first }), span(edge.from)), `${edge.id} start`).toBe(true);
            expect(within(flowOfPoint({ layout, point: last }), span(edge.to)), `${edge.id} end`).toBe(true);
            if (edge.labelPosition && span(edge.to).start > span(edge.from).end) {
                labels++;
                const labelFlow = flowOfPoint({ layout, point: edge.labelPosition });
                expect(labelFlow, `${edge.id} label`).toBeGreaterThanOrEqual(span(edge.from).end - 1e-6);
                expect(labelFlow, `${edge.id} label`).toBeLessThanOrEqual(span(edge.to).start + 1e-6);
            }
        }
        expect(labels).toBeGreaterThan(0);
    });

    describe.each(['BT', 'RL'] as const)('%s', (layout) => {
        it.each([
            ['nested-terminals', loadFixture('nested-terminals')],
            ['jsonata-io', loadFixture('jsonata-io')],
            ['a Parallel nested two deep', nestedTwoDeep],
        ])('never moves a state of %s below the origin', (_name, definition) => {
            const { result } = layoutOf({ definition, layout });
            const belowOrigin = result.nodes
                .filter((node) => !isOpenContainer(node))
                .filter(
                    (node) =>
                        (node.x ?? 0) - (node.width ?? 0) / 2 < 0 || (node.y ?? 0) - (node.height ?? 0) / 2 < 0,
                )
                .map((node) => node.id);
            expect(belowOrigin).toEqual([]);
        });
    });
});

describe('Container boxes across the flow axis', () => {
    const passTo = (next: string): AslState => ({ Type: 'Pass', Next: next });
    const forkOf = (branches: AslDefinition[], next?: string): AslState => ({
        Type: 'Parallel',
        Branches: branches,
        ...(next ? { Next: next } : { End: true }),
    });
    const onePass = (id: string): AslDefinition => ({ StartAt: id, States: { [id]: { Type: 'Pass', End: true } } });

    /** `Route` picks `Box` or `Side`; both lead to `Done`. `extra` holds any states after `Side`. */
    const choiceBeside = (box: AslState, side: AslState, extra: Record<string, AslState> = {}): AslDefinition => ({
        StartAt: 'Route',
        States: {
            Route: {
                Type: 'Choice',
                Choices: [{ Variable: '$.side', BooleanEquals: true, Next: 'Side' }],
                Default: 'Box',
            },
            Box: box,
            Side: side,
            ...extra,
            Done: { Type: 'Succeed' },
        },
    });

    const besideTwoMaps = choiceBeside(
        mapState({ next: 'Done', prefix: 'Box' }),
        mapState({ next: 'Done', prefix: 'Side' }),
    );
    const besideChain = choiceBeside(forkOf([onePass('Left'), onePass('Right')], 'Done'), passTo('Side1'), {
        Side1: passTo('Side2'),
        Side2: passTo('Done'),
    });
    const besideWideHeader = choiceBeside(
        {
            ...mapState({ next: 'Done', prefix: 'Box' }),
            ItemsPath: '$.aVeryLongPathToTheItemsThatWidensTheHeaderOfThisMap',
        } as AslState,
        passTo('Done'),
    );
    const nestedBesidePass: AslDefinition = {
        StartAt: 'Outer',
        States: {
            Outer: forkOf(
                [
                    {
                        StartAt: 'Box',
                        States: {
                            Box: {
                                Type: 'Map',
                                ItemProcessor: {
                                    StartAt: 'Inner',
                                    States: { Inner: forkOf([onePass('Left'), onePass('Right')]) },
                                },
                                End: true,
                            },
                        },
                    },
                    { StartAt: 'Side', States: { Side: passTo('Side1'), Side1: { Type: 'Pass', End: true } } },
                ],
                'Done',
            ),
            Done: { Type: 'Succeed' },
        },
    };

    /** The gap between two nodes across the flow axis; negative when they overlap there. */
    const gapAcross = ({ ids, layout, result }: SpanAlongParams & { ids: [string, string] }): number => {
        const crossLayout = isVerticalLayout(layout) ? 'LR' : 'TB';
        const [first, second] = ids.map(spanAlong({ layout: crossLayout, result }));
        return Math.max(first.start, second.start) - Math.min(first.end, second.end);
    };

    const covered: [string, AslDefinition, [string, string], LayoutDirection[]][] = [
        ['a catch handler', loadFixture('parallel-catch'), ['ParallelExecution', 'HandleError'], ['TB', 'BT']],
        ['a state in a sibling branch', loadFixture('nested-map'), ['ProcessBatch', 'Notify'], ['TB', 'BT']],
        ['another box', besideTwoMaps, ['Box', 'Side'], ['TB', 'BT', 'LR', 'RL']],
        ['a chain beside its bottom padding', besideChain, ['Box', 'Side'], ['LR', 'RL']],
        ['a state under its widened header', besideWideHeader, ['Box', 'Side'], ['TB', 'BT', 'LR', 'RL']],
        ['a state beside two nested boxes', nestedBesidePass, ['Box', 'Side'], ['TB', 'BT', 'LR', 'RL']],
    ];
    const coveredIn = covered.flatMap(([name, definition, ids, layouts]) =>
        layouts.map((layout) => [name, layout, definition, ids] as const),
    );

    it.each(coveredIn)('leaves exactly the clearance beside %s in %s', (_name, layout, definition, ids) => {
        const { result } = layoutOf({ definition, layout });
        expect(gapAcross({ ids: [...ids], layout, result })).toBeCloseTo(CONTAINER_CLEARANCE, 6);
    });

    it.each(coveredIn)('lets nodeSeparation 0 close the gap beside %s in %s', (_name, layout, definition, ids) => {
        const { result } = layoutOf({ definition, layout, options: { nodeSeparation: 0 } });
        expect(gapAcross({ ids: [...ids], layout, result })).toBeCloseTo(0, 6);
    });

    it('moves only what lies past the box', () => {
        const { result } = layoutOf({ definition: loadFixture('parallel-catch'), layout: 'TB' });
        const across = spanAlong({ layout: 'LR', result });
        expect(across('HandleError').start).toBeCloseTo(360, 6);
        expect(across('ParallelExecution')).toMatchObject({ end: 350, start: -20 });
    });

    it.each(['TB', 'LR', 'BT', 'RL'] as const)('moves edge points and labels with the states in %s', (layout) => {
        const { result } = layoutOf({
            definition: choiceBeside(
                mapState({ next: 'Done', prefix: 'Box' }),
                {
                    Type: 'Choice',
                    Choices: [{ Variable: '$.again', BooleanEquals: true, Next: 'Side1' }],
                    Default: 'Done',
                },
                { Side1: passTo('Done') },
            ),
            layout,
        });
        const nodesById = new Map(result.nodes.map((node) => [node.id, node]));
        const touches = (node: StateNode, point: { x: number; y: number }): boolean =>
            Math.abs(point.x - (node.x ?? 0)) <= (node.width ?? 0) / 2 + 1e-6 &&
            Math.abs(point.y - (node.y ?? 0)) <= (node.height ?? 0) / 2 + 1e-6;
        let labels = 0;

        for (const edge of result.edges) {
            const from = nodesById.get(edge.from);
            const to = nodesById.get(edge.to);
            if (edge.visualOnly || !from || !to || isOpenContainer(from) || isOpenContainer(to)) continue;
            const points = edge.points ?? [];
            expect(touches(from, points[0]), `${edge.id} start`).toBe(true);
            expect(touches(to, points[points.length - 1]), `${edge.id} end`).toBe(true);
            if (edge.labelPosition) {
                labels++;
                expect(points, `${edge.id} label`).toContainEqual({
                    x: expect.closeTo(edge.labelPosition.x, 6),
                    y: expect.closeTo(edge.labelPosition.y, 6),
                });
            }
        }
        expect(labels).toBeGreaterThan(0);
    });
});

describe('Catch handlers of containers', () => {
    const LAYOUTS = ['TB', 'BT', 'LR', 'RL'] as const;
    const catchInto = (next: string): Pick<AslState, 'Catch'> => ({
        Catch: [{ ErrorEquals: ['States.ALL'], Next: next }],
    });
    const forkInto = (state: Partial<AslState>): AslState => ({
        Type: 'Parallel',
        Branches: ['Left', 'Right'].map((id) => ({ StartAt: id, States: { [id]: { Type: 'Pass', End: true } } })),
        ...state,
    });
    const nestedIn = (inner: AslState): AslDefinition => ({
        StartAt: 'First',
        States: {
            First: { Type: 'Pass', Next: 'Outer' },
            Outer: {
                Type: 'Map',
                ItemProcessor: { StartAt: 'Each', States: { Each: inner, Failed: { Type: 'Fail' } } },
                Next: 'Done',
            },
            Done: { Type: 'Succeed' },
        },
    });
    const nested: [string, AslDefinition][] = [
        ['a Map', nestedIn({ ...mapState({ next: 'Done', prefix: 'Work' }), Next: undefined, End: true, ...catchInto('Failed') })],
        ['a Parallel', nestedIn(forkInto({ End: true, ...catchInto('Failed') }))],
    ];

    describe.each(LAYOUTS)('%s', (layout) => {
        it.each(nested)('ranks the handler of %s after it, inside the enclosing box', (_name, definition) => {
            const { result } = layoutOf({ definition, layout });
            const span = spanAlong({ layout, result });

            expect(span('Failed').start).toBeGreaterThanOrEqual(span('Each').end);
            expect(span('Outer').start).toBeGreaterThanOrEqual(span('First').end);
            expect(span('Outer').end).toBeGreaterThanOrEqual(span('Failed').end);
        });

        it('ranks the handler of a Map that can only fail after it', () => {
            const { result } = layoutOf({
                definition: {
                    StartAt: 'Main',
                    States: {
                        Main: {
                            Type: 'Map',
                            ItemProcessor: {
                                StartAt: 'Check',
                                States: { Check: { Type: 'Pass', Next: 'Reject' }, Reject: { Type: 'Fail' } },
                            },
                            End: true,
                            ...catchInto('Failed'),
                        },
                        Failed: { Type: 'Fail' },
                    },
                },
                layout,
            });
            const span = spanAlong({ layout, result });

            expect(span('Failed').start).toBeGreaterThanOrEqual(span('Main').end);
        });

        it('ranks a handler that retries the container after it', () => {
            const { result } = layoutOf({
                definition: {
                    StartAt: 'First',
                    States: {
                        First: { Type: 'Pass', Next: 'Fork' },
                        Fork: forkInto({ Next: 'Done', ...catchInto('Fix') }),
                        Fix: { Type: 'Pass', Next: 'Fork' },
                        Done: { Type: 'Succeed' },
                    },
                },
                layout,
            });
            const span = spanAlong({ layout, result });

            expect(span('Fork').start).toBeGreaterThanOrEqual(span('First').end);
            expect(span('Fix').start).toBeGreaterThanOrEqual(span('Fork').end);
            expect(span('Left').centre).toBeCloseTo(span('Right').centre, 6);
        });

        it('ranks a handler that is itself a container after it', () => {
            const { result } = layoutOf({
                definition: {
                    StartAt: 'Main',
                    States: {
                        Main: { ...mapState({ next: 'Done', prefix: 'Main' }), ...catchInto('Cleanup') },
                        Cleanup: forkInto({ End: true }),
                        Done: { Type: 'Succeed' },
                    },
                },
                layout,
            });
            const span = spanAlong({ layout, result });

            expect(span('Cleanup').start).toBeGreaterThanOrEqual(span('Main').end);
        });

        it('ranks a handler that takes several states to rejoin the flow after the container', () => {
            const { result } = layoutOf({
                definition: {
                    StartAt: 'First',
                    States: {
                        First: { Type: 'Pass', Next: 'Outer' },
                        Outer: {
                            Type: 'Map',
                            ItemProcessor: {
                                StartAt: 'Each',
                                States: {
                                    Each: { ...mapState({ next: 'Last', prefix: 'Each' }), ...catchInto('Fix1') },
                                    Fix1: { Type: 'Pass', Next: 'Fix2' },
                                    Fix2: { Type: 'Pass', Next: 'Fix3' },
                                    Fix3: { Type: 'Pass', Next: 'Last' },
                                    Last: { Type: 'Pass', End: true },
                                },
                            },
                            End: true,
                        },
                    },
                },
                layout,
            });
            const span = spanAlong({ layout, result });

            expect(span('Fix1').start).toBeGreaterThanOrEqual(span('Each').end);
            expect(span('Outer').start).toBeGreaterThanOrEqual(span('First').end);
        });

        it('leaves the ResultWriter of a Map that can only fail where it was', () => {
            const definition: AslDefinition = {
                StartAt: 'Main',
                States: {
                    Main: {
                        Type: 'Map',
                        ItemProcessor: {
                            ProcessorConfig: { Mode: 'DISTRIBUTED', ExecutionType: 'STANDARD' },
                            StartAt: 'Reject',
                            States: { Reject: { Type: 'Fail' } },
                        },
                        ResultWriter: {
                            Resource: 'arn:aws:states:::s3:putObject',
                            Parameters: { Bucket: 'results', Prefix: 'out' },
                        },
                        End: true,
                    } as AslState,
                },
            };
            const { parsed, result } = layoutOf({ definition, layout });
            const writer = parsed.find((node) => /ResultWriter/i.test(`${node.id} ${node.type}`));
            const span = spanAlong({ layout, result });

            expect(span(writer?.id ?? '').start).toBeLessThan(span('Main').end);
        });

        it('ranks a handler that retries through an earlier Choice after the container', () => {
            const { result } = layoutOf({
                definition: {
                    StartAt: 'First',
                    States: {
                        First: { Type: 'Pass', Next: 'Check' },
                        Check: {
                            Type: 'Choice',
                            Choices: [{ Variable: '$.done', BooleanEquals: true, Next: 'Done' }],
                            Default: 'Work',
                        },
                        Work: { ...mapState({ next: 'Done', prefix: 'Work' }), ...catchInto('Fix') },
                        Fix: { Type: 'Pass', Next: 'Check' },
                        Done: { Type: 'Succeed' },
                    },
                },
                layout,
            });
            const span = spanAlong({ layout, result });

            expect(span('Fix').start).toBeGreaterThanOrEqual(span('Work').end);
        });

        it('ranks the handler of a Map that can only fail after it when the handler leads to its Next', () => {
            const { result } = layoutOf({
                definition: {
                    StartAt: 'First',
                    States: {
                        First: { Type: 'Pass', Next: 'Work' },
                        Work: {
                            Type: 'Map',
                            ItemProcessor: { StartAt: 'Reject', States: { Reject: { Type: 'Fail' } } },
                            Next: 'Done',
                            ...catchInto('Fix'),
                        },
                        Fix: { Type: 'Pass', Next: 'Done' },
                        Done: { Type: 'Succeed' },
                    },
                },
                layout,
            });
            const span = spanAlong({ layout, result });

            expect(span('Fix').start).toBeGreaterThanOrEqual(span('Work').end);
        });

        it('keeps the order of a loop after the container when its catch enters the loop midway', () => {
            const { result } = layoutOf({
                definition: {
                    StartAt: 'Main',
                    States: {
                        Main: { ...mapState({ next: 'ForkA', prefix: 'Main' }), ...catchInto('ForkB') },
                        ForkA: forkInto({ Next: 'ForkB' }),
                        ForkB: {
                            Type: 'Parallel',
                            Branches: ['Up', 'Down'].map((id) => ({
                                StartAt: id,
                                States: { [id]: { Type: 'Pass', End: true } },
                            })),
                            Next: 'Again',
                        },
                        Again: {
                            Type: 'Choice',
                            Choices: [{ Variable: '$.again', BooleanEquals: true, Next: 'ForkA' }],
                            Default: 'Done',
                        },
                        Done: { Type: 'Succeed' },
                    },
                },
                layout,
            });
            const span = spanAlong({ layout, result });

            expect(span('ForkA').start).toBeGreaterThanOrEqual(span('Main').end);
            expect(span('ForkB').start).toBeGreaterThanOrEqual(span('ForkA').end);
        });

        it('keeps a handler that rejoins the flow beside the container, off its Next edge', () => {
            const { result } = layoutOf({
                definition: {
                    StartAt: 'Fork',
                    States: {
                        Fork: forkInto({ Next: 'Done', ...catchInto('Fix') }),
                        Fix: { Type: 'Pass', Next: 'Notify' },
                        Notify: { Type: 'Pass', Next: 'Done' },
                        Done: { Type: 'Succeed' },
                    },
                },
                layout,
            });
            const across = spanAlong({ layout: isVerticalLayout(layout) ? 'LR' : 'TB', result });
            const gapToFork = (id: string): number =>
                Math.max(across(id).start, across('Fork').start) - Math.min(across(id).end, across('Fork').end);

            expect(gapToFork('Fix')).toBeGreaterThanOrEqual(0);
            expect(gapToFork('Notify')).toBeGreaterThanOrEqual(0);
        });

        it('leaves the flow alone when the catch leads back to an earlier state', () => {
            const definitionWith = (state: Pick<AslState, 'Catch'>): AslDefinition => ({
                StartAt: 'First',
                States: {
                    First: { Type: 'Pass', Next: 'Fork' },
                    Fork: forkInto({ Next: 'Done', ...state }),
                    Done: { Type: 'Succeed' },
                },
            });
            const { result } = layoutOf({ definition: definitionWith(catchInto('First')), layout });
            const { result: withoutCatch } = layoutOf({ definition: definitionWith({}), layout });

            const positionsOf = ({ nodes }: LayoutResult) => nodes.map(({ id, x, y }) => ({ id, x, y }));
            expect(positionsOf(result)).toEqual(positionsOf(withoutCatch));
        });
    });
});

describe('Containers with a branch that ends in a Fail', () => {
    const branchOf = (...states: AslState[]): ((prefix: string) => AslDefinition) => (prefix) => ({
        StartAt: `${prefix}0`,
        States: Object.fromEntries(
            states.map((state, index) => [
                `${prefix}${index}`,
                index < states.length - 1 ? { ...state, Next: `${prefix}${index + 1}` } : state,
            ]),
        ),
    });
    const succeeds = branchOf({ Type: 'Pass', End: true });
    const failsLate = branchOf({ Type: 'Pass' }, { Type: 'Pass' }, { Type: 'Fail' });
    // A Choice between ending the branch and a few steps to a Fail.
    const checkOf = (fails: (prefix: string) => AslDefinition): AslDefinition => ({
        StartAt: 'Valid',
        States: {
            Valid: {
                Type: 'Choice',
                Choices: [{ Variable: '$.valid', BooleanEquals: true, Next: 'Good' }],
                Default: 'Bad0',
            },
            Good: { Type: 'Pass', End: true },
            ...fails('Bad').States,
        },
    });
    const forkOf = ({ id, ...state }: Partial<AslState> & { id: string }): AslState => ({
        Type: 'Parallel',
        Branches: [succeeds(`${id}Work`), failsLate(`${id}Check`)],
        ...state,
    });
    const after: Record<string, AslState> = { After: { Type: 'Pass', End: true } };
    const failsAtOnce = branchOf({ Type: 'Fail' });
    interface WideOfParams {
        branch: (prefix: string) => AslDefinition;
        prefix: string;
        size: number;
    }
    const wideOf = ({ branch, prefix, size }: WideOfParams): AslDefinition[] =>
        Array.from({ length: size }, (_, index) => branch(`${prefix}${index}x`));
    interface ManyHandlersOfParams {
        handler: AslState;
        size: number;
    }
    // A Parallel with `size` failing branches that catches into as many handlers.
    const manyHandlersOf = ({ handler, size }: ManyHandlersOfParams): AslDefinition => ({
        StartAt: 'Fork',
        States: {
            Fork: {
                Type: 'Parallel',
                Branches: [
                    succeeds('Work'),
                    failsLate('Late'),
                    ...wideOf({ branch: failsAtOnce, prefix: 'Bad', size: size - 1 }),
                ],
                Catch: Array.from({ length: size }, (_, index) => ({
                    ErrorEquals: [`Error${index}`],
                    Next: `Handler${index}`,
                })),
                Next: 'After',
            },
            ...after,
            ...Object.fromEntries(Array.from({ length: size }, (_, index) => [`Handler${index}`, handler])),
        },
    });
    const onlyFails: AslState = { Type: 'Map', ItemProcessor: failsLate('Check'), Next: 'After' };

    // Each machine, and the state or box that has to come after the box named first.
    const machines: [string, AslDefinition, string, string][] = [
        [
            'a Parallel with a longer failing branch',
            { StartAt: 'Fork', States: { Fork: forkOf({ id: 'Fork', Next: 'After' }), ...after } },
            'Fork',
            'After',
        ],
        ['a Map that can only fail', { StartAt: 'Work', States: { Work: onlyFails, ...after } }, 'Work', 'After'],
        [
            'a Parallel that leads to another',
            {
                StartAt: 'Fork',
                States: { Fork: forkOf({ id: 'Fork', Next: 'Other' }), Other: forkOf({ id: 'Other', End: true }) },
            },
            'Fork',
            'Other',
        ],
        [
            'a Parallel that ends the branch of another',
            {
                StartAt: 'Outer',
                States: {
                    Outer: {
                        Type: 'Parallel',
                        Branches: [{ StartAt: 'Fork', States: { Fork: forkOf({ id: 'Fork', End: true }) } }],
                        Next: 'After',
                    },
                    ...after,
                },
            },
            'Outer',
            'After',
        ],
        [
            'a Map holding a handler that notifies, then fails',
            {
                StartAt: 'Outer',
                States: {
                    Outer: {
                        Type: 'Map',
                        ItemProcessor: {
                            StartAt: 'Fork',
                            States: {
                                Fork: forkOf({
                                    id: 'Fork',
                                    Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Notify' }],
                                    End: true,
                                }),
                                Notify: { Type: 'Pass', Next: 'Failed' },
                                Failed: { Type: 'Fail' },
                            },
                        },
                        Next: 'After',
                    },
                    ...after,
                },
            },
            'Outer',
            'After',
        ],
        [
            'a Parallel that the next one retries',
            {
                StartAt: 'Fork',
                States: {
                    Fork: forkOf({ id: 'Fork', Next: 'After' }),
                    After: {
                        Type: 'Parallel',
                        Branches: [succeeds('Save')],
                        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Fork' }],
                        End: true,
                    },
                },
            },
            'Fork',
            'After',
        ],
        [
            'a Parallel that a later Map leads back to',
            {
                StartAt: 'Fork',
                States: {
                    Fork: { Type: 'Parallel', Branches: [succeeds('Left'), succeeds('Right')], Next: 'More' },
                    More: {
                        Type: 'Choice',
                        Choices: [{ Variable: '$.more', BooleanEquals: true, Next: 'Batch' }],
                        Default: 'Done',
                    },
                    Batch: { Type: 'Map', ItemProcessor: checkOf(failsLate), Next: 'Fork' },
                    Done: { Type: 'Succeed' },
                },
            },
            'Fork',
            'More',
        ],
        [
            'a Parallel that the handler of the next Map leads back to',
            {
                StartAt: 'Fork',
                States: {
                    Fork: forkOf({ id: 'Fork', Next: 'After' }),
                    After: {
                        Type: 'Map',
                        ItemProcessor: succeeds('Save'),
                        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Fix' }],
                        End: true,
                    },
                    Fix: { Type: 'Map', ItemProcessor: checkOf(failsLate), Next: 'Fork' },
                },
            },
            'Fork',
            'After',
        ],
        [
            'a Parallel with many failing branches, one of which can sit lower',
            {
                StartAt: 'Fork',
                States: {
                    Fork: {
                        Type: 'Parallel',
                        Branches: [
                            branchOf(...Array<AslState>(6).fill({ Type: 'Pass' }), { Type: 'Fail' })('Deep'),
                            failsLate('Second'),
                            failsLate('Third'),
                            checkOf(failsLate),
                        ],
                        Next: 'After',
                    },
                    ...after,
                },
            },
            'Fork',
            'After',
        ],
        [
            'a Parallel of which every branch fails, before another',
            {
                StartAt: 'Fork',
                States: {
                    Fork: { Type: 'Parallel', Branches: [failsLate('Left'), failsLate('Right')], Next: 'After' },
                    After: { Type: 'Parallel', Branches: [succeeds('Save'), succeeds('Send')], End: true },
                },
            },
            'Fork',
            'After',
        ],
        [
            'a Parallel that a later one with many failing branches retries',
            {
                StartAt: 'Fork',
                States: {
                    Fork: { Type: 'Parallel', Branches: [succeeds('Left'), succeeds('Right')], Next: 'After' },
                    After: {
                        Type: 'Parallel',
                        Branches: [succeeds('Save'), ...wideOf({ branch: failsLate, prefix: 'Bad', size: 3 })],
                        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Fork' }],
                        End: true,
                    },
                },
            },
            'Fork',
            'After',
        ],
        [
            'a Parallel with many failing branches and many handlers',
            manyHandlersOf({ handler: { Type: 'Fail' }, size: 4 }),
            'Fork',
            'After',
        ],
        [
            'a Parallel with many handlers, the last handler,',
            manyHandlersOf({ handler: { Type: 'Fail' }, size: 4 }),
            'Fork',
            'Handler3',
        ],
    ];

    // Counted rather than timed: dagre's time grows with these edges, and a count can't flake.
    it.each<[string, (size: number) => AslDefinition]>([
        [
            'the Next is as wide as the failing Parallel',
            (size) => ({
                StartAt: 'Fork',
                States: {
                    Fork: {
                        Type: 'Parallel',
                        Branches: wideOf({ branch: failsAtOnce, prefix: 'Bad', size }),
                        Next: 'Wide',
                    },
                    Wide: {
                        Type: 'Parallel',
                        Branches: wideOf({ branch: succeeds, prefix: 'Good', size }),
                        End: true,
                    },
                },
            }),
        ],
        [
            'the handler is as wide as the failing Parallel',
            (size) => ({
                StartAt: 'Fork',
                States: {
                    Fork: {
                        Type: 'Parallel',
                        Branches: [succeeds('Work'), ...wideOf({ branch: failsAtOnce, prefix: 'Bad', size })],
                        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Wide' }],
                        Next: 'After',
                    },
                    Wide: {
                        Type: 'Parallel',
                        Branches: wideOf({ branch: succeeds, prefix: 'Good', size }),
                        End: true,
                    },
                    ...after,
                },
            }),
        ],
        [
            'there are as many handlers as failing branches',
            (size) => manyHandlersOf({ handler: { Type: 'Fail' }, size }),
        ],
    ])('gives dagre a linear number of edges when %s', (_name, build) => {
        const layoutSpy = vi.spyOn(dagre, 'layout');
        try {
            const [small, large] = [20, 40].map((size) => {
                layoutOf({ definition: build(size), layout: 'TB' });
                return layoutSpy.mock.lastCall?.[0].edgeCount() ?? NaN;
            });
            // Twice the size is twice the edges, where one link per pair is about four times.
            expect(small).toBeGreaterThan(20);
            expect(large / small).toBeLessThan(2.2);
        } finally {
            layoutSpy.mockRestore();
        }
    });

    describe.each(['TB', 'BT', 'LR', 'RL'] as const)('%s', (layout) => {
        it.each(machines)('ranks what follows %s after its box', (_name, definition, box, next) => {
            const { result } = layoutOf({ definition, layout });
            const span = spanAlong({ layout, result });

            expect(span(next).start).toBeGreaterThanOrEqual(span(box).end);
        });

        it('ranks the end marker of the branch a failing Parallel closes after its box', () => {
            const [, definition] = machines[3];
            const { result } = layoutOf({ definition, layout });
            const span = spanAlong({ layout, result });

            expect(span(branchEndMarkerId('Outer', 0)).start).toBeGreaterThanOrEqual(span('Fork').end);
        });

        it('ranks a handler after a Fail deeper than the end marker', () => {
            const definition: AslDefinition = {
                StartAt: 'Fork',
                States: {
                    Fork: forkOf({
                        id: 'Fork',
                        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Failed' }],
                        End: true,
                    }),
                    Failed: { Type: 'Fail' },
                },
            };
            const { result } = layoutOf({ definition, layout });
            const span = spanAlong({ layout, result });

            expect(span('Failed').start).toBeGreaterThanOrEqual(span('Fork').end);
        });
    });

    it.each(['TB', 'LR'] as const)('keeps an early Fail right after the state that leads to it (%s)', (layout) => {
        const definition: AslDefinition = {
            StartAt: 'Each',
            States: {
                Each: {
                    Type: 'Map',
                    ItemProcessor: {
                        StartAt: 'Check',
                        States: {
                            Check: {
                                Type: 'Choice',
                                Choices: [{ Variable: '$.valid', BooleanEquals: true, Next: 'Process' }],
                                Default: 'Reject',
                            },
                            Process: { Type: 'Pass', Next: 'Save' },
                            Save: { Type: 'Pass', End: true },
                            Reject: { Type: 'Fail' },
                        },
                    },
                    Next: 'After',
                },
                ...after,
            },
        };
        const { result } = layoutOf({ definition, layout });
        const span = spanAlong({ layout, result });

        expect(span('Reject').centre).toBeCloseTo(span('Process').centre, 6);
    });

    it.each(['TB', 'LR'] as const)('keeps a handler container level with the Next when few links lead to it (%s)', (layout) => {
        const definition: AslDefinition = {
            StartAt: 'Fork',
            States: {
                Fork: forkOf({ id: 'Fork', Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Wide' }], Next: 'After' }),
                Wide: { Type: 'Parallel', Branches: wideOf({ branch: succeeds, prefix: 'Good', size: 2 }), End: true },
                ...after,
            },
        };
        const span = spanAlong({ layout, result: layoutOf({ definition, layout }).result });

        expect(span('Good0x0').centre).toBeCloseTo(span('After').centre, 6);
    });

    // Positions from before Fail states were ranked (#747). Only a Fail may move a state.
    it.each<[string, AslDefinition, Record<string, [number, number]>]>([
        [
            'many branches and many handlers, one of them wide',
            {
                StartAt: 'Fork',
                States: {
                    Fork: {
                        Type: 'Parallel',
                        Branches: wideOf({ branch: succeeds, prefix: 'Work', size: 4 }),
                        Catch: ['Wide', 'Two', 'Three', 'Four'].map((handler) => ({
                            ErrorEquals: [handler],
                            Next: handler,
                        })),
                        Next: 'After',
                    },
                    Wide: { Type: 'Parallel', Branches: wideOf({ branch: succeeds, prefix: 'Good', size: 2 }), End: true },
                    Two: { Type: 'Succeed' },
                    Three: { Type: 'Succeed' },
                    Four: { Type: 'Succeed' },
                    ...after,
                },
            },
            { After: [1080, 250], Fork: [655, 75], Four: [230, 250], Two: [570, 250], Wide: [825, 275] },
        ],
        [
            'a handler that retries itself and the start',
            {
                StartAt: 'Fork',
                States: {
                    Fix: {
                        Type: 'Parallel',
                        Branches: wideOf({ branch: succeeds, prefix: 'Fix', size: 2 }),
                        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Fork' }],
                        Next: 'Fix',
                    },
                    Save: {
                        Type: 'Parallel',
                        Branches: [succeeds('Save')],
                        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Fix' }],
                        Next: 'After',
                    },
                    Fork: { Type: 'Parallel', Branches: wideOf({ branch: succeeds, prefix: 'Work', size: 2 }), Next: 'Save' },
                    ...after,
                },
            },
            { After: [110, 426], Fix: [267.5, 561], Fork: [165, 75], Save: [165, 275] },
        ],
    ])('leaves a machine without a Fail where it was: %s', (_name, definition, expected) => {
        const { result } = layoutOf({ definition, layout: 'TB' });

        for (const [id, position] of Object.entries(expected)) {
            const { x, y } = findLaidOutNode({ id, result });
            expect([x, y], id).toEqual(position);
        }
    });

    it.each(['TB', 'LR'] as const)('keeps every Parallel in a chain at the size it has alone (%s)', (layout) => {
        const chainOf = (length: number): AslDefinition => ({
            StartAt: 'Fork0',
            States: {
                ...Object.fromEntries(
                    Array.from({ length }, (_, index) => [
                        `Fork${index}`,
                        forkOf({ id: `Fork${index}`, Next: index < length - 1 ? `Fork${index + 1}` : 'After' }),
                    ]),
                ),
                ...after,
            },
        });
        const alone = sizeAcross({ layout, result: layoutOf({ definition: chainOf(1), layout }).result })('Fork0');
        const sizeOf = sizeAcross({ layout, result: layoutOf({ definition: chainOf(6), layout }).result });

        for (let index = 0; index < 6; index++) {
            expect(sizeOf(`Fork${index}`), `Fork${index}`).toBeCloseTo(alone, 6);
        }
    });
});

describe('Shared catch handlers', () => {
    const layoutOf = (definition: AslDefinition, layout: LayoutDirection = 'TB', rankSeparation = 50) => {
        const { nodes, edges } = parseAsl({ definition });
        return new DagreLayout({ layout, rankSeparation }).calculate(nodes, edges);
    };
    const errorEdges = (result: ReturnType<typeof layoutOf>, target: string) =>
        result.edges.filter((edge) => edge.type === 'error' && edge.to === target);
    const laneEdges = (result: ReturnType<typeof layoutOf>, layout: LayoutDirection) =>
        result.edges.filter((edge) => isLaneRoute({ edge, layout, nodes: result.nodes }));

    it('routes all but the deepest catch edge along a lane', () => {
        const result = layoutOf(buildSharedCatchChain({ length: 12 }));
        const catches = errorEdges(result, 'Failed');
        expect(catches).toHaveLength(12);
        const lanes = laneEdges(result, 'TB');
        expect(lanes).toHaveLength(11);
        expect(lanes.map((edge) => edge.id)).not.toContain('Step11->Failed#error#0');
        for (const edge of lanes) {
            const points = edge.points ?? [];
            expect(points).toHaveLength(10);
            const laneX = points[2].x;
            for (const point of points.slice(2, 8)) {
                expect(Math.abs(point.x - laneX)).toBeLessThan(1e-6);
            }
        }
    });

    it('keeps a catch lane for a catcher whose path to the next one runs through a Parallel chain', () => {
        const result = layoutOf(parallelChainInChain());
        const fromT2 = errorEdges(result, 'Failed').find((edge) => edge.from === 'T2');
        expect(fromT2?.catchLane).toBe(true);
    });

    it('keeps the handler below every catcher when a branch rejoins late', () => {
        const result = layoutOf(pulledShape());
        const failed = result.nodes.find((node) => node.id === 'Failed');
        for (const catcher of ['B0', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5']) {
            const node = result.nodes.find((candidate) => candidate.id === catcher);
            expect(failed?.y, catcher).toBeGreaterThan(node?.y ?? Infinity);
        }
    });

    const segmentsOf = (points: Array<{ x: number; y: number }>) =>
        points.slice(1).map((point, index) => [points[index], point] as const);

    it.each(
        (['TB', 'BT', 'LR', 'RL'] as const).flatMap((layout) =>
            [
                ['chain', () => buildSharedCatchChain({ length: 12 })],
                ['parallel in chain', parallelInChain],
            ].map(([name, build]) => [layout, name, build] as const),
        ),
    )('lane routes are axis-aligned and cross no node (%s, %s)', (layout, _name, build) => {
        const result = layoutOf((build as () => AslDefinition)(), layout);
        const lanes = laneEdges(result, layout);
        expect(lanes.length).toBeGreaterThan(0);
        for (const edge of lanes) {
            for (const [start, end] of segmentsOf(edge.points ?? [])) {
                expect(Math.min(Math.abs(start.x - end.x), Math.abs(start.y - end.y))).toBeLessThan(1e-6);
                for (const node of result.nodes) {
                    if (node.id === edge.from || node.id === edge.to) {
                        continue;
                    }
                    const halfWidth = (node.width || 0) / 2 - 0.5;
                    const halfHeight = (node.height || 0) / 2 - 0.5;
                    const crosses =
                        Math.max(start.x, end.x) > (node.x || 0) - halfWidth &&
                        Math.min(start.x, end.x) < (node.x || 0) + halfWidth &&
                        Math.max(start.y, end.y) > (node.y || 0) - halfHeight &&
                        Math.min(start.y, end.y) < (node.y || 0) + halfHeight;
                    expect(crosses, `${edge.id} crosses ${node.id}`).toBe(false);
                }
            }
        }
    });

    it('routes a chain past a Parallel through the clear gap', () => {
        const result = layoutOf(parallelInChain());
        expect(laneEdges(result, 'TB').length).toBeGreaterThan(0);
    });

    it.each(['TB', 'LR'] as const)('leaves catchers inside a Map iterator to dagre (%s)', (layout) => {
        const result = layoutOf(catchersInsideMap(), layout);
        const catches = errorEdges(result, 'IFail');
        expect(catches).toHaveLength(4);
        expect(laneEdges(result, layout)).toHaveLength(0);
        for (const edge of catches) {
            expect((edge.points ?? []).length).toBeGreaterThanOrEqual(2);
        }
    });

    const labelBoxesOf = (result: ReturnType<typeof layoutOf>, layout: LayoutDirection) => {
        const themeFontSize = getTheme().fontSize;
        return laneEdges(result, layout)
            .filter((edge) => edge.label && edge.labelPosition)
            .map((edge) => {
                const size = measureEdgeLabel({ label: edge.label as string, themeFontSize });
                const centre = edge.labelPosition as { x: number; y: number };
                return {
                    bottom: centre.y + size.height / 2,
                    centre,
                    edge,
                    left: centre.x - size.width / 2,
                    right: centre.x + size.width / 2,
                    top: centre.y - size.height / 2,
                };
            });
    };

    // Fixtures where every lane label has a spot clear of every stub.
    const cleanLabelFixtures = [
        ['TB same-row fan-out', sameRowFanOut, 'TB', 50],
        ['LR 12-chain', () => buildSharedCatchChain({ length: 12 }), 'LR', 50],
        ['RL 12-chain', () => buildSharedCatchChain({ length: 12 }), 'RL', 50],
        ['TB 8-way fan-out', () => wideFanOut({ count: 8 }), 'TB', 50],
        ['LR 6-way fan-out', () => wideFanOut({ count: 6 }), 'LR', 50],
        ['BT 8-way fan-out', () => wideFanOut({ count: 8 }), 'BT', 50],
        ['TB interleaved handlers', interleavedHandlers, 'TB', 50],
        ['LR interleaved handlers', interleavedHandlers, 'LR', 50],
        ['TB loop back into the chain', loopBackIntoChain, 'TB', 50],
        ['TB converging fan-out', convergingFanOut, 'TB', 50],
        ['TB converging fan-out, rankSeparation 30', convergingFanOut, 'TB', 30],
        ['TB converging fan-out, rankSeparation 16', convergingFanOut, 'TB', 16],
        ['TB converging fan-out, rankSeparation 100', convergingFanOut, 'TB', 100],
        ['TB round-robin handlers', () => roundRobinHandlers({ length: 20 }), 'TB', 50],
    ] as const;
    const labelFixtures = [
        ...cleanLabelFixtures,
        ['LR round-robin handlers', () => roundRobinHandlers({ length: 20 }), 'LR', 50],
    ] as const;

    const expectNoLabelOverlap = (result: ReturnType<typeof layoutOf>, layout: LayoutDirection) => {
        const boxes = labelBoxesOf(result, layout);
        for (let first = 0; first < boxes.length; first += 1) {
            for (let second = first + 1; second < boxes.length; second += 1) {
                const apart =
                    boxes[first].right <= boxes[second].left ||
                    boxes[second].right <= boxes[first].left ||
                    boxes[first].bottom <= boxes[second].top ||
                    boxes[second].bottom <= boxes[first].top;
                expect(apart, `${boxes[first].edge.id} overlaps ${boxes[second].edge.id}`).toBe(true);
            }
        }
    };

    it.each(labelFixtures)('gives lane labels non-overlapping positions (%s)', (_name, build, layout, rankSeparation) => {
        const result = layoutOf(build(), layout, rankSeparation);
        expect(labelBoxesOf(result, layout).length).toBeGreaterThanOrEqual(2);
        expectNoLabelOverlap(result, layout);
    });

    // The renderer draws a label at the point of its own path nearest labelPosition, so a
    // label off its trunk is drawn somewhere else - on a fan-out, all on one corner.
    const expectLabelsOnOwnTrunks = (
        result: ReturnType<typeof layoutOf>,
        layout: LayoutDirection,
        rankSeparation: number,
    ) => {
        const vertical = layout === 'TB' || layout === 'BT';
        const flow = (point: { x: number; y: number }) => (vertical ? point.y : point.x);
        const cross = (point: { x: number; y: number }) => (vertical ? point.x : point.y);
        // A curved edge only runs exactly along its trunk from a quarter of the rank
        // separation past each corner.
        const clearance = Math.max(4, rankSeparation / 4) - 1e-6;
        for (const { bottom, centre, edge, left, right, top } of labelBoxesOf(result, layout)) {
            const points = edge.points ?? [];
            const trunkStart = points[2];
            const trunkEnd = points[points.length - 3];
            expect(Math.abs(cross(centre) - cross(trunkStart)), edge.id).toBeLessThan(1e-6);
            const low = Math.min(flow(trunkStart), flow(trunkEnd));
            const high = Math.max(flow(trunkStart), flow(trunkEnd));
            const [labelLow, labelHigh] = vertical ? [top, bottom] : [left, right];
            if (high - low < labelHigh - labelLow + 2 * clearance) {
                // Too short a stretch for the label: it is centred on it instead.
                expect(flow(centre), edge.id).toBeCloseTo((low + high) / 2, 6);
                continue;
            }
            expect(labelLow, edge.id).toBeGreaterThanOrEqual(low + clearance);
            expect(labelHigh, edge.id).toBeLessThanOrEqual(high - clearance);
        }
    };

    it.each(labelFixtures)('keeps each lane label on its own trunk stretch (%s)', (_name, build, layout, rankSeparation) => {
        expectLabelsOnOwnTrunks(layoutOf(build(), layout, rankSeparation), layout, rankSeparation);
    });

    it('lays out random shared-catch machines with every label on its trunk and none overlapping', () => {
        let containerLanes = 0;
        for (const [index, { definition, layout, rankSeparation }] of randomCatchMachines({ count: 60, seed: 1 }).entries()) {
            const result = layoutOf(definition, layout, rankSeparation);
            expect(result.nodes.length, `machine ${index}`).toBeGreaterThan(0);
            expectNoLabelOverlap(result, layout);
            expectLabelsOnOwnTrunks(result, layout, rankSeparation);
            const containers = result.nodes.filter((node) => node.isContainer && !node.collapsed);
            const lanes = result.edges.filter((edge) => edge.catchLane);
            if (containers.length > 0) {
                containerLanes += lanes.length;
            }
            // Checked here from the final geometry, not with the layout's own collision test.
            for (const edge of lanes) {
                for (const [start, end] of segmentsOf(edge.points ?? [])) {
                    for (const box of containers) {
                        const halfWidth = (box.width || 0) / 2 - 0.5;
                        const halfHeight = (box.height || 0) / 2 - 0.5;
                        const enters =
                            Math.max(start.x, end.x) > (box.x || 0) - halfWidth &&
                            Math.min(start.x, end.x) < (box.x || 0) + halfWidth &&
                            Math.max(start.y, end.y) > (box.y || 0) - halfHeight &&
                            Math.min(start.y, end.y) < (box.y || 0) + halfHeight;
                        expect(enters, `machine ${index}: ${edge.id} enters ${box.id}`).toBe(false);
                    }
                }
            }
        }
        // Machines with a Parallel still get lanes, so their layouts run the container
        // collision retries rather than skipping lanes altogether.
        expect(containerLanes).toBeGreaterThan(0);
    });

    it('lays out the machine whose label packing once never finished', () => {
        // Rounding made a label placed just clear of a stub row look as if it still
        // covered it, so placeLabel moved it to the same spot forever.
        const result = layoutOf(loadFixture('lane-label-rounding'), 'RL', 22);
        expect(result.edges.some((edge) => edge.catchLane)).toBe(true);
        expectNoLabelOverlap(result, 'RL');
        expectLabelsOnOwnTrunks(result, 'RL', 22);
        // Several labels here are longer than one rank, so on one trunk they cannot avoid
        // the next stub joining it; each covers at most that one.
        expect(maxStubsPerLabel(stubsThroughLabels(result, 'RL'))).toBeLessThanOrEqual(1);
    });

    // Every stub that reaches a label's trunk, by joining it or passing through to a lane
    // further out, as [stub edge id, label edge id] pairs whose row the label covers.
    const stubsThroughLabels = (result: ReturnType<typeof layoutOf>, layout: LayoutDirection) => {
        const vertical = layout === 'TB' || layout === 'BT';
        const cross = (point: { x: number; y: number }) => (vertical ? point.x : point.y);
        const flow = (point: { x: number; y: number }) => (vertical ? point.y : point.x);
        const stubs = laneEdges(result, layout).flatMap((edge) =>
            segmentsOf(edge.points ?? [])
                .filter(([start, end]) => Math.abs(flow(start) - flow(end)) < 1e-6)
                .map(([start, end]) => ({ edge, end, start })),
        );
        const hits: Array<[string, string]> = [];
        for (const box of labelBoxesOf(result, layout)) {
            const laneCross = cross(box.centre);
            const [labelLow, labelHigh] = vertical ? [box.top, box.bottom] : [box.left, box.right];
            for (const stub of stubs) {
                const reach = [cross(stub.start), cross(stub.end)];
                const touches = Math.min(...reach) <= laneCross + 1e-6 && Math.max(...reach) >= laneCross - 1e-6;
                const row = flow(stub.start);
                if (stub.edge.id !== box.edge.id && touches && row > labelLow && row < labelHigh) {
                    hits.push([stub.edge.id, box.edge.id]);
                }
            }
        }
        return hits;
    };

    // The most stubs any one label covers, from stubsThroughLabels' pairs.
    const maxStubsPerLabel = (hits: Array<[string, string]>): number => {
        const perLabel = new Map<string, number>();
        for (const [, label] of hits) {
            perLabel.set(label, (perLabel.get(label) ?? 0) + 1);
        }
        return Math.max(0, ...perLabel.values());
    };

    it.each(cleanLabelFixtures)('keeps lane labels off every stub that reaches their trunk (%s)', (_name, build, layout, rankSeparation) => {
        expect(stubsThroughLabels(layoutOf(build(), layout, rankSeparation), layout)).toEqual([]);
    });

    it('lets a label cover as few stubs as it can when none of its spots is clear', () => {
        // In LR each three-error label is longer than one rank, so on the two inner lanes
        // every spot is crossed by an outer lane's stub. One stub per label is the least.
        const result = layoutOf(roundRobinHandlers({ length: 20 }), 'LR');
        expect(maxStubsPerLabel(stubsThroughLabels(result, 'LR'))).toBeLessThanOrEqual(1);
        // A new trunk cannot clear an outer lane's stub, so none is opened for it.
        const trunks = new Set(laneEdges(result, 'LR').map((edge) => Math.round((edge.points ?? [])[2].y)));
        expect(trunks.size).toBe(3);
    });

    it('stacks a crowded handler onto as few extra trunks as its labels need', () => {
        const result = layoutOf(wideFanOut({ count: 8 }));
        const lanes = laneEdges(result, 'TB');
        expect(lanes).toHaveLength(8);
        const trunks = new Set(lanes.map((edge) => Math.round((edge.points ?? [])[2].x)));
        // Labels slide toward the handler before a new trunk opens: six fit on the
        // first trunk's stretch, so eight need two trunks, not three.
        expect(trunks.size).toBe(2);
    });

    it('routes lane edges into the side of a handler ranked above its catchers', () => {
        const result = layoutOf(loopBackIntoChain());
        const recover = result.nodes.find((node) => node.id === 'Recover');
        const lanes = laneEdges(result, 'TB');
        expect(lanes.length).toBeGreaterThan(0);
        for (const edge of lanes) {
            const source = result.nodes.find((node) => node.id === edge.from);
            expect(recover?.y ?? Infinity).toBeLessThan(source?.y ?? -Infinity);
            const points = edge.points ?? [];
            const end = points[points.length - 1];
            // Leaves its source upward and enters Recover through the bottom, the side
            // facing its catchers.
            expect(points[1].y, edge.id).toBeLessThan(points[0].y);
            expect(end.y, edge.id).toBeGreaterThan(recover?.y ?? Infinity);
        }
    });

    it('hands only the colliding catch edges back to dagre when a container sits on the lane side', () => {
        const result = layoutOf(parallelBesideChain({ length: 30 }));
        const parallel = result.nodes.find((node) => node.id === 'Par');
        const lanes = laneEdges(result, 'TB');
        expect(lanes.length).toBeGreaterThan(20);
        expect(lanes.every((edge) => edge.catchLane)).toBe(true);
        expect(
            findLaneCollisions({
                boxes: [parallel as StateNode],
                routes: new Map(lanes.map((edge) => [edge.id, { points: edge.points ?? [] }])),
            }).size,
        ).toBe(0);
    });

    it.each([0, 8])('leaves catch edges to dagre at rankSeparation %i', (rankSeparation) => {
        const { nodes, edges } = parseAsl({ definition: buildSharedCatchChain({ length: 12 }) });
        const result = new DagreLayout({ layout: 'TB', rankSeparation }).calculate(nodes, edges);
        expect(laneEdges(result, 'TB')).toHaveLength(0);
    });

    it('uses lanes from CATCH_LANE_MIN_RANK_SEPARATION up', () => {
        const { nodes, edges } = parseAsl({ definition: buildSharedCatchChain({ length: 12 }) });
        const result = new DagreLayout({ layout: 'TB', rankSeparation: CATCH_LANE_MIN_RANK_SEPARATION }).calculate(nodes, edges);
        expect(laneEdges(result, 'TB')).toHaveLength(11);
    });

    it('leaves layouts alone below the threshold', () => {
        const result = layoutOf(buildSharedCatchChain({ length: 3 }));
        expect(laneEdges(result, 'TB')).toHaveLength(0);
        for (const edge of errorEdges(result, 'Failed')) {
            expect((edge.points ?? []).length).toBeGreaterThanOrEqual(2);
        }
    });
});
