import { describe, expect, it } from 'vitest';
import {
    flowShiftAt,
    planContainerClearance,
    rawShiftAt,
    shiftEdgePoints,
    signedFlowOf,
} from '../src/layout/containerClearance';
import type { StateNode } from '../src/types';

const pass = (id: string, x: number, y: number, height = 60): StateNode => ({
    height,
    id,
    label: id,
    type: 'Pass',
    width: 100,
    x,
    y,
});

interface BoxParams {
    bottom: number;
    children: string[];
    id: string;
    top: number;
}

const box = (params: BoxParams): StateNode => ({
    children: params.children,
    height: params.bottom - params.top,
    id: params.id,
    isContainer: true,
    label: params.id,
    type: 'Map',
    width: 180,
    x: 0,
    y: (params.top + params.bottom) / 2,
});

describe('flowShiftAt', () => {
    const cuts = [
        { amount: 30, at: 100 },
        { amount: 5, at: 200 },
    ];

    it.each([
        [99, 0],
        [100, 30],
        [250, 35],
    ])('moves flow %d downstream by %d', (flow, shift) => {
        expect(flowShiftAt({ cuts, flow })).toBe(shift);
    });
});

describe('rawShiftAt', () => {
    const cuts = [
        { amount: 30, at: 100 },
        { amount: 5, at: 200 },
    ];

    it.each([
        ['TB', 99, 0],
        ['TB', 100, 30],
        ['TB', 250, 35],
        ['BT', 99, 35],
        ['BT', 100, 5],
        ['BT', 250, 0],
    ] as const)('in %s adds %d -> %d to the raw coordinate', (layout, flow, shift) => {
        expect(rawShiftAt({ cuts, flow, layout })).toBe(shift);
    });
});

describe('signedFlowOf', () => {
    it.each([
        ['TB', 7],
        ['BT', -7],
        ['LR', 3],
        ['RL', -3],
    ] as const)('in %s reads %d, increasing downstream', (layout, flow) => {
        expect(signedFlowOf({ layout, point: { x: 3, y: 7 } })).toBe(flow);
    });
});

describe('shiftEdgePoints', () => {
    const cuts = [{ amount: 20, at: 150 }];

    it('moves the endpoints with their nodes and interior points by their own flow in TB', () => {
        const points = [
            { x: 0, y: 80 },
            { x: 0, y: 150 },
            { x: 0, y: 210 },
        ];
        expect(shiftEdgePoints({ cuts, layout: 'TB', points, sourceFlow: 50, targetFlow: 240 })).toEqual([
            { x: 0, y: 80 },
            { x: 0, y: 170 },
            { x: 0, y: 230 },
        ]);
    });

    it('moves only x in LR', () => {
        const points = [
            { x: 80, y: 7 },
            { x: 150, y: 7 },
            { x: 210, y: 7 },
        ];
        expect(shiftEdgePoints({ cuts, layout: 'LR', points, sourceFlow: 50, targetFlow: 240 })).toEqual([
            { x: 80, y: 7 },
            { x: 170, y: 7 },
            { x: 230, y: 7 },
        ]);
    });

    it('moves the upstream end and keeps the downstream end in BT', () => {
        const points = [
            { x: 0, y: 210 },
            { x: 0, y: 150 },
            { x: 0, y: 80 },
        ];
        expect(
            shiftEdgePoints({
                cuts: [{ amount: 20, at: -150 }],
                layout: 'BT',
                points,
                sourceFlow: -240,
                targetFlow: -50,
            }),
        ).toEqual([
            { x: 0, y: 230 },
            { x: 0, y: 150 },
            { x: 0, y: 80 },
        ]);
    });

    it('returns the same points when there are no cuts', () => {
        const points = [{ x: 0, y: 80 }];
        expect(shiftEdgePoints({ cuts: [], layout: 'TB', points, sourceFlow: 0, targetFlow: 0 })).toBe(points);
    });
});

describe('planContainerClearance', () => {
    // A child 60 tall at y 140 spans 110..170; its box starts CONTAINER_PADDING above it.
    const child = pass('Child', 0, 140);
    const loop = box({ bottom: 260, children: ['Child'], id: 'Loop', top: 70 });

    it('adds the space a box is missing before the first layer inside it', () => {
        const predecessor = pass('Before', 0, 50);
        expect(
            planContainerClearance({
                clearance: 10,
                containers: [loop],
                layout: 'TB',
                nodes: [predecessor, child],
            }),
        ).toEqual([{ amount: 20, at: 140 }]);
    });

    it('ignores a state beside the box across the flow axis', () => {
        const beside = pass('Beside', 500, 50);
        expect(
            planContainerClearance({ clearance: 10, containers: [loop], layout: 'TB', nodes: [beside, child] }),
        ).toEqual([]);
    });

    it('ignores a state on the same layer as the content of the box', () => {
        const neighbour = pass('Neighbour', 95, 140);
        expect(
            planContainerClearance({ clearance: 10, containers: [loop], layout: 'TB', nodes: [neighbour, child] }),
        ).toEqual([]);
    });

    it('counts the space one nested box gets towards the boxes around it', () => {
        // Tops at child top - 40, - 80 and - 120; the predecessor ends at child top - 50,
        // so the boxes need 0, 40 and 80: one cut of 80, not 120.
        const predecessor = pass('Before', 0, 30);
        const inner = box({ bottom: 300, children: ['Loop'], id: 'Inner', top: 30 });
        const outer = box({ bottom: 340, children: ['Inner'], id: 'Outer', top: -10 });
        expect(
            planContainerClearance({
                clearance: 10,
                containers: [outer, inner, loop],
                layout: 'TB',
                nodes: [predecessor, child],
            }),
        ).toEqual([{ amount: 80, at: 140 }]);
    });
});
