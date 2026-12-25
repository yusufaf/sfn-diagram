import { describe, expect, it } from 'vitest';
import { findRejoiningCatchEdges, selectContainerEndLinks } from '../src/layout/containerCatchEdges';
import type { GraphEdge } from '../src/types';

describe('selectContainerEndLinks', () => {
    it('keeps only the last of a chain of containers that share a handler', () => {
        const last = { edgeId: 'c', from: 'EndC', to: 'Failed' };
        expect(
            selectContainerEndLinks({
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
            selectContainerEndLinks({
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
            selectContainerEndLinks({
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
            selectContainerEndLinks({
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

describe('selectContainerEndLinks with a widely shared handler', () => {
    const lanes = [1, 2, 3, 4];
    const flow = [
        { from: 'Fork1', to: 'Fork2' },
        { from: 'Fork2', to: 'Fork3' },
        { from: 'Fork3', to: 'Fork4' },
        ...lanes.map((lane) => ({ from: `Fork${lane}`, to: `End${lane}` })),
    ];
    const linkOf = (lane: number) => ({ edgeId: `e${lane}`, from: `End${lane}`, to: 'Failed' });
    const nodeIds = [...lanes.flatMap((lane) => [`Fork${lane}`, `End${lane}`]), 'Failed'];

    it('ranks it below the deepest container only', () => {
        expect(
            selectContainerEndLinks({ candidates: lanes.map(linkOf), nodeIds, rankedEdges: flow }),
        ).toEqual([linkOf(4)]);
    });

    it('ranks it below every container when there are few', () => {
        const candidates = lanes.slice(1).map(linkOf);
        expect(selectContainerEndLinks({ candidates, nodeIds, rankedEdges: flow })).toEqual(candidates);
    });

    it('does not count a path through the link of a container that is not the deepest', () => {
        // EndA leads to H only through EndX -> H1, which the deeper D1 replaces.
        const kept = { edgeId: 'a', from: 'EndA', to: 'H' };
        expect(
            selectContainerEndLinks({
                candidates: [
                    kept,
                    { edgeId: 'x', from: 'EndX', to: 'H1' },
                    ...['D1', 'D2', 'D3'].map((from) => ({ edgeId: from, from, to: 'H1' })),
                ],
                nodeIds: ['EndA', 'EndX', 'Top', 'Mid', 'D1', 'D2', 'D3', 'H1', 'H'],
                rankedEdges: [
                    { from: 'EndA', to: 'EndX' },
                    { from: 'Top', to: 'Mid' },
                    ...['D1', 'D2', 'D3'].map((to) => ({ from: 'Mid', to })),
                    { from: 'H1', to: 'H' },
                ],
            }),
        ).toContainEqual(kept);
    });

    it('does not count a path through a dropped catch edge', () => {
        // Edge `loop` closes a loop through Left, so its link to Right is dropped too.
        // Right -> Failed must not make EndB's link look redundant through it.
        const kept = { edgeId: 'b', from: 'EndA', to: 'Failed' };
        expect(
            selectContainerEndLinks({
                candidates: [
                    { edgeId: 'loop', from: 'EndA', to: 'Left' },
                    { edgeId: 'loop', from: 'EndA', to: 'Right' },
                    kept,
                ],
                nodeIds: ['Start', 'Left', 'EndA', 'Right', 'Failed'],
                rankedEdges: [
                    { from: 'Start', to: 'Left' },
                    { from: 'Left', to: 'EndA' },
                    { from: 'Start', to: 'Right' },
                    { from: 'Right', to: 'Failed' },
                ],
            }),
        ).toEqual([kept]);
    });
});

describe('selectContainerEndLinks with many Fail states', () => {
    const nodeIds = ['Check0', 'Check1', 'Check2', 'Check3', 'Fail0', 'Fail1', 'Fail2', 'Fail3', 'Next'];
    const linksOf = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
            edgeId: 'next',
            from: `Fail${index}`,
            fromFail: true,
            leadsOn: true,
            to: 'Next',
        }));
    const rankedEdges = [0, 1, 2, 3].flatMap((index) => [
        { from: `Check${index}`, to: `Fail${index}` },
        ...(index < 3 ? [{ from: `Check${index}`, to: `Check${index + 1}` }] : []),
    ]);

    it('ranks what follows the container below the deepest only', () => {
        expect(selectContainerEndLinks({ candidates: linksOf(4), nodeIds, rankedEdges })).toEqual([linksOf(4)[3]]);
    });

    it('leaves every Fail out when the way past it is longer', () => {
        expect(
            selectContainerEndLinks({
                candidates: linksOf(4),
                nodeIds: [...nodeIds, 'Save', 'End'],
                rankedEdges: [
                    ...rankedEdges,
                    { from: 'Check3', to: 'Save' },
                    { from: 'Save', to: 'End' },
                    { from: 'End', to: 'Next' },
                ],
            }),
        ).toEqual([]);
    });

    it('keeps the link of a Fail that a branch without the deepest one leads to as well', () => {
        // Nothing holds Other at the top, so dagre can place Fail0 below Fail3.
        expect(
            selectContainerEndLinks({
                candidates: linksOf(4),
                nodeIds: ['Other', ...nodeIds],
                rankedEdges: [...rankedEdges, { from: 'Other', to: 'Fail0' }],
            }),
        ).toEqual([linksOf(4)[0], linksOf(4)[3]]);
    });

    it('ranks it below every Fail when there are few', () => {
        expect(selectContainerEndLinks({ candidates: linksOf(3), nodeIds, rankedEdges })).toEqual(linksOf(3));
    });

    it('drops the catch edge, not the Next, when the next container retries this one', () => {
        // The search reaches Check through the catch edge first, so Reject -> Save looks like
        // the link that closes the loop.
        const next = { edgeId: 'next', from: 'Reject', fromFail: true, leadsOn: true, to: 'Save' };
        expect(
            selectContainerEndLinks({
                candidates: [
                    next,
                    { edgeId: 'retry', from: 'EndSave', to: 'Check' },
                    { edgeId: 'retry', from: 'EndSave', to: 'Work' },
                ],
                nodeIds: ['Work', 'EndWork', 'Check', 'Reject', 'Save', 'EndSave'],
                rankedEdges: [
                    { from: 'Work', to: 'EndWork' },
                    { from: 'Check', to: 'Reject' },
                    { from: 'EndWork', to: 'Save' },
                    { from: 'Save', to: 'EndSave' },
                ],
            }),
        ).toEqual([next]);
    });

    it('drops the Next when it is what leads back, not the catch edge', () => {
        // Work catches into Fix, and Fix leads back to Work.
        const handler = { edgeId: 'catch', from: 'EndWork', to: 'Check' };
        expect(
            selectContainerEndLinks({
                candidates: [{ edgeId: 'back', from: 'Reject', fromFail: true, leadsOn: true, to: 'Work' }, handler],
                nodeIds: ['Work', 'EndWork', 'Check', 'Reject'],
                rankedEdges: [
                    { from: 'Work', to: 'EndWork' },
                    { from: 'Check', to: 'Reject' },
                ],
            }),
        ).toEqual([handler]);
    });
});

describe('findRejoiningCatchEdges', () => {
    const edge = ({ from, to, type = 'normal' }: Partial<GraphEdge> & Pick<GraphEdge, 'from' | 'to'>): GraphEdge => ({
        from,
        id: `${from}->${to}`,
        to,
        type,
    });
    const catchEdge = edge({ from: 'Box', to: 'Fix', type: 'error' });
    const childrenByContainer = new Map([
        ['Box', new Set(['Work'])],
        ['Repair', new Set(['Patch'])],
    ]);
    const rejoins = (edges: GraphEdge[]): boolean =>
        findRejoiningCatchEdges({
            catchEdges: [catchEdge],
            childrenByContainer,
            edges: [catchEdge, edge({ from: 'Box', to: 'Work' }), edge({ from: 'Box', to: 'Done' }), ...edges],
        }).has(catchEdge.id);

    it.each<[string, boolean, GraphEdge[]]>([
        ['leads straight to it', true, [edge({ from: 'Fix', to: 'Done' })]],
        ['leads to it through a container', false, [edge({ from: 'Fix', to: 'Repair' }), edge({ from: 'Repair', to: 'Patch' }), edge({ from: 'Repair', to: 'Done' })]],
        ['ends the flow', false, []],
        [
            'takes longer to reach it than the smallest container is deep',
            false,
            [edge({ from: 'Fix', to: 'B' }), edge({ from: 'B', to: 'C' }), edge({ from: 'C', to: 'Done' })],
        ],
        [
            'polls in a loop of its own before leading to it',
            true,
            [
                edge({ from: 'Fix', to: 'Check' }),
                edge({ from: 'Check', to: 'Done' }),
                edge({ from: 'Check', to: 'Wait' }),
                edge({ from: 'Wait', to: 'Fix' }),
            ],
        ],
        [
            'has one short and one long way to it',
            false,
            [
                edge({ from: 'Fix', to: 'Done' }),
                edge({ from: 'Fix', to: 'B' }),
                edge({ from: 'B', to: 'C' }),
                edge({ from: 'C', to: 'Done' }),
            ],
        ],
        [
            'reaches it, with a long way that ends elsewhere',
            true,
            [
                edge({ from: 'Fix', to: 'Done' }),
                edge({ from: 'Fix', to: 'B' }),
                edge({ from: 'B', to: 'C' }),
                edge({ from: 'C', to: 'D' }),
            ],
        ],
        [
            'leads to it and then around a loop to the container',
            true,
            [edge({ from: 'Fix', to: 'Done' }), edge({ from: 'Done', to: 'Box' })],
        ],
        [
            'can lead to it or back to the container',
            false,
            [edge({ from: 'Fix', to: 'Done' }), edge({ from: 'Fix', to: 'Retry' }), edge({ from: 'Retry', to: 'Box' })],
        ],
        ['only leads back to the container', false, [edge({ from: 'Fix', to: 'Box' })]],
        ['only leads back to a state inside the container', false, [edge({ from: 'Fix', to: 'Work' })]],
    ])('a handler that %s: %s', (_name, expected, edges) => {
        expect(rejoins(edges)).toBe(expected);
    });

    it('ignores the other catch edges of the container', () => {
        const other = edge({ from: 'Box', to: 'Failed', type: 'error' });
        const edges = [catchEdge, other, edge({ from: 'Box', to: 'Done' }), edge({ from: 'Fix', to: 'Failed' })];
        expect(findRejoiningCatchEdges({ catchEdges: [catchEdge, other], childrenByContainer, edges }).size).toBe(0);
    });
});
