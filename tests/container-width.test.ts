import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAsl } from '../src/AslParser';
import { DagreLayout } from '../src/layout';
import { SvgRenderer } from '../src/renderers';
import { CONTAINER_MAX_HEADER_WIDTH, CONTAINER_PADDING } from '../src/constants';
import type { AslDefinition, LayoutDirection, StateNode } from '../src/types';

/**
 * A container's box was sized purely from its children, so a Distributed Map's full
 * sub-label (mode, concurrency, tolerance, batching) or a long container name could
 * need more width than the children left it - see the `distributed-map` fixture,
 * where the header used to render `Distributed · max 100 · …` instead of the full
 * line. DagreLayout.calculateContainerBounds now widens a container to fit its
 * header too, capped at CONTAINER_MAX_HEADER_WIDTH so a single long expression
 * can't stretch a container across the whole diagram instead of eliding.
 */

function loadFixture(name: string): AslDefinition {
    return JSON.parse(
        readFileSync(join(__dirname, 'fixtures', `${name}.asl.json`), 'utf8'),
    ) as AslDefinition;
}

function render(
    definition: AslDefinition,
    layoutDirection: LayoutDirection = 'TB',
): { nodes: StateNode[]; svg: string } {
    const { edges, nodes } = parseAsl({ definition });
    const layout = new DagreLayout({ layout: layoutDirection }).calculate(nodes, edges);
    return { nodes: layout.nodes, svg: new SvgRenderer({ layout: layoutDirection }).render(layout).svg };
}

interface Box {
    id: string;
    xMax: number;
    xMin: number;
    yMax: number;
    yMin: number;
}

function boxOf(node: StateNode): Box {
    const halfWidth = (node.width ?? 0) / 2;
    const halfHeight = (node.height ?? 0) / 2;
    return {
        id: node.id,
        xMax: (node.x ?? 0) + halfWidth,
        xMin: (node.x ?? 0) - halfWidth,
        yMax: (node.y ?? 0) + halfHeight,
        yMin: (node.y ?? 0) - halfHeight,
    };
}

function overlaps(a: Box, b: Box): boolean {
    return a.xMin < b.xMax && a.xMax > b.xMin && a.yMin < b.yMax && a.yMax > b.yMin;
}

/**
 * The container's own name text, not the `data-state-id`/edge-id attributes that
 * necessarily carry the full, un-elided id alongside it.
 */
function headerNameText(svg: string, containerId: string): string {
    const group = svg.match(
        new RegExp(`<g class="container[^"]*" data-state-id="${containerId}"[^>]*>([\\s\\S]*?)</g>`),
    );
    expect(group).not.toBeNull();
    const nameText = group![1].match(/<text [^>]*>([^<]*)<\/text>/);
    expect(nameText).not.toBeNull();
    return nameText![1];
}

/** Every id reachable from a container through nested `children` links, container included. */
function descendantIds(node: StateNode, byId: Map<string, StateNode>): Set<string> {
    const ids = new Set<string>([node.id]);
    for (const childId of node.children ?? []) {
        const child = byId.get(childId);
        if (!child) continue;
        for (const id of descendantIds(child, byId)) ids.add(id);
    }
    return ids;
}

describe('container header width', () => {
    it('widens distributed-map to its header, dropping only the part past the width cap', () => {
        const { svg } = render(loadFixture('distributed-map'));
        // Six parts overrun CONTAINER_MAX_HEADER_WIDTH; the container grows to the cap
        // and the last part (`label OrderBatch`) is dropped whole rather than cut.
        expect(svg).toContain('Distributed · max 100 · tolerate 5% · batches of 50 · items $.items · …');
        expect(svg).not.toContain('label OrderBatch');
    });

    const fixtureNames = readdirSync(join(__dirname, 'fixtures'))
        .filter((file) => file.endsWith('.asl.json'))
        .map((file) => basename(file, '.asl.json'));

    it.each(['TB', 'LR', 'BT', 'RL'] as const)(
        'does not overlap a container box with anything outside it, in any fixture in %s',
        (layout) => {
            const visited: string[] = [];
            const overlapping: string[] = [];
            for (const name of fixtureNames) {
                const { nodes } = render(loadFixture(name), layout);
                const byId = new Map(nodes.map((node) => [node.id, node]));
                for (const container of nodes.filter((node) => node.isContainer)) {
                    visited.push(`${name}/${container.id}`);
                    const inside = descendantIds(container, byId);
                    for (const other of nodes) {
                        if (inside.has(other.id) || descendantIds(other, byId).has(container.id)) continue;
                        if (overlaps(boxOf(container), boxOf(other))) {
                            overlapping.push(`${name}: ${container.id} x ${other.id}`);
                        }
                    }
                }
            }

            // Guards the loop itself: an earlier version of this test skipped every container.
            expect(visited).toContain('parallel-catch/ParallelExecution');
            expect(visited).toContain('nested-map/ProcessBatch');
            expect(overlapping).toEqual([]);
        },
    );

    it('caps a very long container name at CONTAINER_MAX_HEADER_WIDTH and elides it', () => {
        const longName = 'VeryLongContainerNameThatWouldOtherwiseStretchTheDiagram'.repeat(3);
        const definition: AslDefinition = {
            StartAt: longName,
            States: {
                [longName]: {
                    Type: 'Parallel',
                    Branches: [
                        {
                            StartAt: 'A',
                            States: { A: { Type: 'Pass', End: true } },
                        },
                    ],
                    Next: 'Done',
                },
                Done: { Type: 'Succeed' },
            },
        };

        const { nodes, svg } = render(definition);
        const container = nodes.find((node) => node.id === longName)!;

        expect(container.width).toBe(CONTAINER_MAX_HEADER_WIDTH);
        const nameText = headerNameText(svg, longName);
        expect(nameText).not.toBe(longName);
        expect(nameText).toContain('…');
    });

    it('keeps the children-derived width when children need more room than the header', () => {
        const definition: AslDefinition = {
            StartAt: 'P',
            States: {
                P: {
                    Type: 'Parallel',
                    Branches: [
                        {
                            StartAt: 'BranchA',
                            States: {
                                BranchA: {
                                    Type: 'Task',
                                    Resource: 'arn:aws:lambda:::function:a-fairly-long-resource-name',
                                    End: true,
                                },
                            },
                        },
                        {
                            StartAt: 'BranchB',
                            States: {
                                BranchB: {
                                    Type: 'Task',
                                    Resource: 'arn:aws:lambda:::function:another-fairly-long-one',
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

        const { nodes } = render(definition);
        const byId = new Map(nodes.map((node) => [node.id, node]));
        const container = nodes.find((node) => node.id === 'P')!;

        const children = (container.children ?? [])
            .map((id) => byId.get(id))
            .filter((child): child is StateNode => child !== undefined);
        let minX = Infinity;
        let maxX = -Infinity;
        for (const child of children) {
            const halfWidth = (child.width ?? 0) / 2;
            minX = Math.min(minX, (child.x ?? 0) - halfWidth);
            maxX = Math.max(maxX, (child.x ?? 0) + halfWidth);
        }
        // Reconstructs the pre-fix, children-only formula to confirm the short name
        // "P" left the width exactly where the children put it, rather than growing
        // or shrinking it toward a header-driven minimum.
        expect(container.width).toBe(maxX - minX + CONTAINER_PADDING * 2);
    });

    it('widens a childless container for its header too, not just the 400px default', () => {
        // calculateContainerBounds has a separate early-return branch for a container
        // whose children resolve to none (e.g. every child was filtered out as a
        // BranchEnd/IteratorEnd marker) - a long name here must not fall back to a
        // hardcoded 400px the way the normal, children-driven path no longer does.
        const longName = 'VeryLongContainerNameThatWouldOtherwiseStretchTheDiagram'.repeat(3);
        const container: StateNode = {
            id: longName,
            isContainer: true,
            label: longName,
            type: 'Parallel',
        };

        const layout = new DagreLayout({}).calculate([container], []);
        const result = layout.nodes.find((node) => node.id === longName)!;

        expect(result.width).toBe(CONTAINER_MAX_HEADER_WIDTH);
    });
});
