import { describe, expect, it } from 'vitest';
import { buildIdResolver } from '../../src/graph/scopeIds';
import { generateSvg } from '../../src/index';
import type { AslDefinition, AslState } from '../../src/types';
import { replaceXmlForbiddenChars } from '../../src/utils/xmlChars';

/** A Parallel named `Fanout` whose branches are the given `States` blocks. */
function fanout(...branches: Array<Record<string, unknown>>): AslDefinition {
    return {
        StartAt: 'Fanout',
        States: {
            Fanout: {
                Type: 'Parallel',
                End: true,
                Branches: branches.map((states) => ({
                    StartAt: Object.keys(states)[0],
                    States: states,
                })),
            },
        },
    } as AslDefinition;
}

describe('buildIdResolver', () => {
    it('leaves a name that occurs in one scope alone', () => {
        const definition = fanout({ Alpha: { Type: 'Pass', End: true } });
        const resolver = buildIdResolver({ definition });

        expect(resolver.resolve('', 'Fanout')).toBe('Fanout');
        expect(resolver.resolve(resolver.branchScope('', 'Fanout', 0), 'Alpha')).toBe('Alpha');
    });

    it('qualifies a name that occurs in two branches', () => {
        const definition = fanout(
            { Validate: { Type: 'Pass', End: true } },
            { Validate: { Type: 'Pass', End: true } }
        );
        const resolver = buildIdResolver({ definition });

        const first = resolver.resolve(resolver.branchScope('', 'Fanout', 0), 'Validate');
        const second = resolver.resolve(resolver.branchScope('', 'Fanout', 1), 'Validate');

        expect(first).not.toBe(second);
        expect(first).toBe('Fanout__branch0__Validate');
        expect(second).toBe('Fanout__branch1__Validate');
    });

    it('lets the root occurrence keep the bare name', () => {
        const definition: AslDefinition = {
            StartAt: 'Validate',
            States: {
                Validate: { Type: 'Pass', Next: 'Fanout' },
                Fanout: {
                    Type: 'Parallel',
                    End: true,
                    Branches: [
                        {
                            StartAt: 'Validate',
                            States: { Validate: { Type: 'Pass', End: true } },
                        },
                    ],
                },
            },
        } as AslDefinition;

        const resolver = buildIdResolver({ definition });

        expect(resolver.resolve('', 'Validate')).toBe('Validate');
        expect(resolver.resolve(resolver.branchScope('', 'Fanout', 0), 'Validate')).toBe(
            'Fanout__branch0__Validate'
        );
    });

    it('qualifies every occurrence when none of them is at the root', () => {
        const definition = fanout(
            { Validate: { Type: 'Pass', End: true } },
            { Validate: { Type: 'Pass', End: true } }
        );
        const resolver = buildIdResolver({ definition });

        for (const index of [0, 1]) {
            expect(
                resolver.resolve(resolver.branchScope('', 'Fanout', index), 'Validate')
            ).not.toBe('Validate');
        }
    });

    it('scopes a Map processor as well as Parallel branches', () => {
        const definition: AslDefinition = {
            StartAt: 'Handle',
            States: {
                Handle: { Type: 'Pass', Next: 'Each' },
                Each: {
                    Type: 'Map',
                    End: true,
                    ItemProcessor: {
                        StartAt: 'Handle',
                        States: { Handle: { Type: 'Pass', End: true } },
                    },
                },
            },
        } as AslDefinition;

        const resolver = buildIdResolver({ definition });

        expect(resolver.resolve('', 'Handle')).toBe('Handle');
        expect(resolver.resolve(resolver.processorScope('', 'Each'), 'Handle')).toBe(
            'Each__iterator__Handle'
        );
    });

    it('composes scopes through three levels of nesting', () => {
        const inner = {
            StartAt: 'Work',
            States: { Work: { Type: 'Pass', End: true } },
        };
        const definition: AslDefinition = {
            StartAt: 'Work',
            States: {
                Work: { Type: 'Pass', Next: 'Fanout' },
                Fanout: {
                    Type: 'Parallel',
                    End: true,
                    Branches: [
                        {
                            StartAt: 'Each',
                            States: {
                                Each: { Type: 'Map', End: true, ItemProcessor: inner },
                            },
                        },
                    ],
                },
            },
        } as AslDefinition;

        const resolver = buildIdResolver({ definition });
        const branch = resolver.branchScope('', 'Fanout', 0);
        const processor = resolver.processorScope(branch, 'Each');

        expect(resolver.resolve('', 'Work')).toBe('Work');
        // A scope path is built from *resolved* container ids, so it only carries as
        // much path as it needs: `Each` occurs once and keeps its bare id, which keeps
        // the qualified id short instead of restating every level above it.
        expect(resolver.resolve(processor, 'Work')).toBe('Each__iterator__Work');
        expect(resolver.resolve(branch, 'Each')).toBe('Each');
    });

    it('does not let a state named "end" take its own branch end marker id', () => {
        // The marker for branch 0 of `Fanout` is `Fanout__branch0__end`, which is
        // exactly the id a colliding state named `end` in that branch would want.
        const definition = fanout(
            { end: { Type: 'Pass', End: true } },
            { end: { Type: 'Pass', End: true } }
        );

        const resolver = buildIdResolver({ definition });
        const first = resolver.resolve(resolver.branchScope('', 'Fanout', 0), 'end');

        expect(first).not.toBe('Fanout__branch0__end');
        expect(first.startsWith('Fanout__branch0__end')).toBe(true);
    });

    it('does not let a sibling state claim a container marker id', () => {
        // `A__branch0__end` is the id the extractor builds for branch 0's end marker,
        // with no chance to take a discriminator - so the plain state has to move aside.
        // It only does if the marker is reserved before that name is assigned, which
        // is why containers are processed first within a scope.
        const definition: AslDefinition = {
            StartAt: 'A__branch0__end',
            States: {
                A__branch0__end: { Type: 'Pass', Next: 'A' },
                A: {
                    Type: 'Parallel',
                    End: true,
                    Branches: [
                        { StartAt: 'Work', States: { Work: { Type: 'Pass', End: true } } },
                    ],
                },
            },
        } as AslDefinition;

        const resolver = buildIdResolver({ definition });

        expect(resolver.resolve('', 'A__branch0__end')).not.toBe('A__branch0__end');
    });

    it('reports every id a repeated name was given', () => {
        const definition = fanout(
            { Validate: { Type: 'Pass', End: true } },
            { Validate: { Type: 'Pass', End: true } }
        );

        const resolver = buildIdResolver({ definition });
        const ids = resolver.idsForName('Validate');

        expect(ids).toHaveLength(2);
        expect(new Set(ids).size).toBe(2);
        expect(resolver.idsForName('Nowhere')).toEqual([]);
    });

    // An id is written into data-state-id, where the SVG escapers turn a character XML
    // forbids into U+FFFD. The id has to match, or the viewer and overlays miss the node.
    it('replaces characters XML forbids in an id the same way the SVG escapers do', () => {
        const vertical = `Pro${String.fromCharCode(0x0b)}cess`;
        const formFeed = `Pro${String.fromCharCode(0x0c)}cess`;
        const definition: AslDefinition = {
            StartAt: vertical,
            States: {
                [vertical]: { Type: 'Pass', Next: formFeed },
                [formFeed]: { Type: 'Pass', End: true },
            },
        };

        const resolver = buildIdResolver({ definition });
        const ids = [resolver.resolve('', vertical), resolver.resolve('', formFeed)];

        expect(ids[0]).toBe(`Pro${String.fromCharCode(0xfffd)}cess`);
        expect(ids.map(replaceXmlForbiddenChars)).toEqual(ids);
        // Both names sanitize to the same string, so the second takes a discriminator.
        expect(new Set(ids).size).toBe(2);
        expect(resolver.idsForName(formFeed)).toEqual([ids[1]]);
    });

    describe('a state named like the marker of a container assigned after it (#516)', () => {
        const pass: AslState = { End: true, Type: 'Pass' };
        const parallel = (child: string, rest: Partial<AslState> = { End: true }): AslState =>
            ({ Branches: [{ StartAt: child, States: { [child]: pass } }], Type: 'Parallel', ...rest }) as AslState;
        const map = (child: string, rest: Partial<AslState> = { End: true }): AslState =>
            ({ ItemProcessor: { StartAt: child, States: { [child]: pass } }, Type: 'Map', ...rest }) as AslState;
        const reader = { ItemReader: { Resource: 'arn:aws:states:::s3:getObject' } };
        const writer = { ResultWriter: { Resource: 'arn:aws:states:::s3:putObject' } };

        const definitions: Array<[string, AslDefinition]> = [
            ['a Parallel branch end', { StartAt: 'P__branch0__end', States: { P__branch0__end: parallel('X', { Next: 'P' }), P: parallel('Y') } }],
            ['a Map iterator end', { StartAt: 'M__iterator__end', States: { M__iterator__end: map('X', { Next: 'M' }), M: map('Y') } }],
            ['an ItemReader', { StartAt: 'M__itemreader', States: { M__itemreader: map('X', { Next: 'M' }), M: map('Y', { End: true, ...reader } as Partial<AslState>) } }],
            ['a ResultWriter', { StartAt: 'M__resultwriter', States: { M__resultwriter: map('X', { Next: 'M' }), M: map('Y', { End: true, ...writer } as Partial<AslState>) } }],
            [
                'a container in a sibling scope',
                {
                    StartAt: 'Root',
                    States: {
                        Root: {
                            Branches: [
                                { StartAt: 'P__branch0__end', States: { P__branch0__end: pass } },
                                { StartAt: 'P', States: { P: parallel('Y') } },
                            ],
                            End: true,
                            Type: 'Parallel',
                        } as AslState,
                    },
                },
            ],
            [
                'a container one level further in',
                {
                    StartAt: 'P__branch0__end',
                    States: {
                        P__branch0__end: { Next: 'Root', Type: 'Pass' },
                        Root: { Branches: [{ StartAt: 'P', States: { P: parallel('Y') } }], End: true, Type: 'Parallel' } as AslState,
                    },
                },
            ],
        ];

        it.each(definitions)('gives every node its own id: %s', (_name, definition) => {
            const { svg } = generateSvg({ aslDefinition: definition });
            const ids = [...svg.matchAll(/data-state-id="([^"]*)"/g)].map((match) => match[1]);

            expect(ids.length).toBeGreaterThan(3);
            expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
        });

        it('moves the state with the odd name aside, not the container', () => {
            const resolver = buildIdResolver({ definition: definitions[0][1] });

            expect(resolver.resolve('', 'P')).toBe('P');
            expect(resolver.resolve('', 'P__branch0__end')).toBe('P__branch0__end__2');
        });
    });

    it('lets a name that needed no sanitizing keep its id when a sanitized one lands on it', () => {
        const replacement = String.fromCharCode(0xfffd);
        const dirty = `A${String.fromCharCode(0x0b)}`;
        const clean = `A${replacement}`;
        // The dirty name comes first in key order, so order alone would give it the id.
        const definition: AslDefinition = {
            StartAt: dirty,
            States: {
                [dirty]: { Type: 'Pass', Next: clean },
                [clean]: { Type: 'Pass', End: true },
            },
        };

        const resolver = buildIdResolver({ definition });

        expect(resolver.resolve('', clean)).toBe(clean);
        expect(resolver.resolve('', dirty)).toBe(`${clean}__2`);
    });

    it('qualifies a nested name by scope when it only collides with a root name once sanitized', () => {
        const nested = `X${String.fromCharCode(0x0b)}`;
        const root = `X${String.fromCharCode(0x0c)}`;
        const definition = fanout({ [nested]: { Type: 'Pass', End: true } });
        definition.States[root] = { Type: 'Pass', End: true };

        const resolver = buildIdResolver({ definition });
        const replacement = String.fromCharCode(0xfffd);

        expect(resolver.resolve('', root)).toBe(`X${replacement}`);
        expect(resolver.resolve(resolver.branchScope('', 'Fanout', 0), nested)).toBe(
            `Fanout__branch0__X${replacement}`
        );
    });

    it('leaves a dangling name as written, so it cannot attach to a state it only resembles', () => {
        const real = `Done${String.fromCharCode(0x0b)}`;
        const typo = `Done${String.fromCharCode(0x0c)}`;
        const definition: AslDefinition = { StartAt: real, States: { [real]: { Type: 'Succeed' } } };

        const resolver = buildIdResolver({ definition });

        expect(resolver.resolve('', typo)).toBe(typo);
        expect(resolver.resolve('', typo)).not.toBe(resolver.resolve('', real));
    });

    it('handles a state name containing the scope separator', () => {
        // Names may contain anything, including `__`, so neither the collision survey
        // nor the reverse index may be derived by splitting a joined key back apart.
        const definition = fanout(
            { 'we__ird name': { Type: 'Pass', End: true } },
            { 'we__ird name': { Type: 'Pass', End: true } }
        );

        const resolver = buildIdResolver({ definition });
        const ids = resolver.idsForName('we__ird name');

        expect(ids).toHaveLength(2);
        expect(new Set(ids).size).toBe(2);
    });

    it('keeps every assigned id distinct across a definition full of repeats', () => {
        const branchStates = {
            Validate: { Type: 'Pass', Next: 'Work' },
            Work: { Type: 'Pass', End: true },
        };
        const definition = fanout(branchStates, branchStates, branchStates);

        const resolver = buildIdResolver({ definition });
        const ids = [0, 1, 2].flatMap((index) => {
            const scope = resolver.branchScope('', 'Fanout', index);
            return [resolver.resolve(scope, 'Validate'), resolver.resolve(scope, 'Work')];
        });

        expect(new Set(ids).size).toBe(ids.length);
    });

    it('returns the bare name for a target that does not exist', () => {
        const resolver = buildIdResolver({
            definition: {
                StartAt: 'Work',
                States: { Work: { Type: 'Pass', End: true } },
            } as AslDefinition,
        });

        expect(resolver.resolve('', 'Nowhere')).toBe('Nowhere');
    });
});
