import { describe, expect, it } from 'vitest';
import { findRejoiningCatchEdges, selectContainerCatchLinks } from '../src/layout/containerCatchEdges';
import type { GraphEdge } from '../src/types';

describe('selectContainerCatchLinks', () => {
    it('keeps only the last of a chain of containers that share a handler', () => {
        const last = { edgeId: 'c', from: 'EndC', to: 'Failed' };
        expect(
            selectContainerCatchLinks({
                candidates: [
                    { edgeId: 'a', from: 'EndA', to: 'Failed' },
                    { edgeId: 'b', from: 'EndB', to: 'Failed' },
                    last,
                ],
                nodeIds: ['EndA', 'EndB', 'EndC', 'Failed'],
                rankedEdges: [
                    { from: 'EndA', to: 'EndB' },
                    { from: 'EndB', to: 'EndC' },
                ],
            }),
        ).toEqual([last]);
    });

    it('keeps the link of every container when neither leads to the other', () => {
        const candidates = [
            { edgeId: 'a', from: 'EndA', to: 'Failed' },
            { edgeId: 'b', from: 'EndB', to: 'Failed' },
        ];
        expect(
            selectContainerCatchLinks({
                candidates,
                nodeIds: ['Start', 'EndA', 'EndB', 'Failed'],
                rankedEdges: [
                    { from: 'Start', to: 'EndA' },
                    { from: 'Start', to: 'EndB' },
                ],
            }),
        ).toEqual(candidates);
    });

    it('keeps a link whose handler leads back to the container', () => {
        const link = { edgeId: 'a', from: 'End', to: 'Fix' };
        expect(
            selectContainerCatchLinks({
                candidates: [link],
                nodeIds: ['Start', 'Fix', 'Work', 'End'],
                rankedEdges: [
                    { from: 'Start', to: 'Work' },
                    { from: 'Fix', to: 'Work' },
                    { from: 'Work', to: 'End' },
                ],
            }),
        ).toEqual([link]);
    });

    it('drops every link of a catch edge when one of them closes a loop', () => {
        expect(
            selectContainerCatchLinks({
                candidates: [
                    { edgeId: 'a', from: 'End', to: 'Left' },
                    { edgeId: 'a', from: 'End', to: 'Right' },
                ],
                nodeIds: ['Start', 'Left', 'Right', 'End'],
                rankedEdges: [
                    { from: 'Start', to: 'Left' },
                    { from: 'Start', to: 'Right' },
                    { from: 'Left', to: 'End' },
                ],
            }),
        ).toEqual([]);
    });
});

describe('findRejoiningCatchEdges', () => {
    const edge = (from: string, to: string, type: GraphEdge['type'] = 'normal'): GraphEdge => ({
        from,
        id: `${from}->${to}`,
        to,
        type,
    });
    const catchEdge = edge('Box', 'Fix', 'error');
    const childrenByContainer = new Map([
        ['Box', new Set(['Work'])],
        ['Repair', new Set(['Patch'])],
    ]);
    const rejoins = (edges: GraphEdge[]): boolean =>
        findRejoiningCatchEdges({
            catchEdges: [catchEdge],
            childrenByContainer,
            edges: [catchEdge, edge('Box', 'Work'), edge('Box', 'Done'), ...edges],
        }).has(catchEdge.id);

    it.each<[string, boolean, GraphEdge[]]>([
        ['leads straight to it', true, [edge('Fix', 'Done')]],
        ['leads to it through a container', true, [edge('Fix', 'Repair'), edge('Repair', 'Patch'), edge('Repair', 'Done')]],
        ['ends the flow', false, []],
        ['only leads back to the container', false, [edge('Fix', 'Box')]],
        ['only leads back to a state inside the container', false, [edge('Fix', 'Work')]],
    ])('a handler that %s: %s', (_name, expected, edges) => {
        expect(rejoins(edges)).toBe(expected);
    });

    it('ignores the other catch edges of the container', () => {
        const other = edge('Box', 'Failed', 'error');
        const edges = [catchEdge, other, edge('Box', 'Done'), edge('Fix', 'Failed')];
        expect(findRejoiningCatchEdges({ catchEdges: [catchEdge, other], childrenByContainer, edges }).size).toBe(0);
    });
});
