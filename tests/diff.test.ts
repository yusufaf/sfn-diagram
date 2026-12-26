import { describe, expect, it } from 'vitest'
import { generateDiff, generateMermaid, generateMermaidDiff } from '../src/index'
import { generateHtml } from '../src/html'
import { computeContainerChangeAnnotations } from '../src/diff'
import type { AslDefinition } from '../src/types'

const baseAsl: AslDefinition = {
    StartAt: 'StepA',
    States: {
        StepA: { Next: 'StepB', Type: 'Pass' },
        StepB: { Next: 'StepC', Type: 'Task', Resource: 'arn:aws:lambda:::function:fn' },
        StepC: { End: true, Type: 'Succeed' },
    },
}

const modifiedAsl: AslDefinition = {
    StartAt: 'StepA',
    States: {
        // StepA unchanged
        StepA: { Next: 'StepB', Type: 'Pass' },
        // StepB modified (Resource changed)
        StepB: { Next: 'NewStep', Resource: 'arn:aws:lambda:::function:fn-v2', Type: 'Task' },
        // StepC removed
        // NewStep added
        NewStep: { End: true, Type: 'Pass' },
    },
}

describe('generateDiff', () => {
    it('returns svg string', () => {
        const result = generateDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.svg).toContain('<svg')
        expect(result.svg).toContain('</svg>')
    })

    it('identifies added states', () => {
        const result = generateDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.metadata.added).toContain('NewStep')
        expect(result.metadata.added).toHaveLength(1)
    })

    it('identifies modified states', () => {
        const result = generateDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.metadata.modified).toContain('StepB')
        expect(result.metadata.modified).toHaveLength(1)
    })

    it('identifies removed states', () => {
        const result = generateDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.metadata.removed).toContain('StepC')
        expect(result.metadata.removed).toHaveLength(1)
    })

    it('identifies unchanged states', () => {
        const result = generateDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.metadata.unchanged).toContain('StepA')
        expect(result.metadata.unchanged).toHaveLength(1)
    })

    it('accepts JSON strings as input', () => {
        const result = generateDiff({
            after: JSON.stringify(modifiedAsl),
            before: JSON.stringify(baseAsl),
        })
        expect(result.metadata.added).toContain('NewStep')
    })

    it('applies green fill to added nodes', () => {
        const result = generateDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.svg).toContain('#c8e6c9')
    })

    it('applies yellow fill to modified nodes', () => {
        const result = generateDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.svg).toContain('#fff9c4')
    })

    it('applies red fill to removed nodes', () => {
        const result = generateDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.svg).toContain('#ffcdd2')
    })

    it('has zero diff when definitions are identical', () => {
        const result = generateDiff({ after: baseAsl, before: baseAsl })
        expect(result.metadata.added).toHaveLength(0)
        expect(result.metadata.modified).toHaveLength(0)
        expect(result.metadata.removed).toHaveLength(0)
        expect(result.metadata.unchanged).toHaveLength(3)
    })

    it('returns positive dimensions', () => {
        const result = generateDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.width).toBeGreaterThan(0)
        expect(result.height).toBeGreaterThan(0)
    })

    it('treats states with reordered properties as unchanged', () => {
        // Same state, keys written in a different order — must not be flagged as modified
        const reordered: AslDefinition = {
            StartAt: 'StepA',
            States: {
                StepA: { Type: 'Pass', Next: 'StepB' },
                StepB: { Resource: 'arn:aws:lambda:::function:fn', Type: 'Task', Next: 'StepC' },
                StepC: { Type: 'Succeed', End: true },
            },
        }
        const result = generateDiff({ after: reordered, before: baseAsl })
        expect(result.metadata.modified).toHaveLength(0)
        expect(result.metadata.unchanged).toHaveLength(3)
    })

    it('merges a caller-supplied nodeOverrides instead of discarding diff coloring', () => {
        const result = generateDiff({
            after: modifiedAsl,
            before: baseAsl,
            nodeOverrides: { StepA: { fill: '#123456' } },
        })
        // Caller's override for the unrelated, unchanged StepA node is applied...
        expect(result.svg).toContain('#123456')
        // ...without wiping out the diff coloring for the nodes generateDiff itself colors.
        expect(result.svg).toContain('#fff9c4') // StepB, modified
        expect(result.svg).toContain('#c8e6c9') // NewStep, added
        expect(result.svg).toContain('#ffcdd2') // StepC, removed
    })
})

describe('computeContainerChangeAnnotations', () => {
    // The counting/precedence logic is exercised directly against synthetic sets here;
    // the live nested-diff path that feeds it is covered in diffNested.test.ts.

    it('counts hidden changed ids and annotates only containers with a nonzero count', () => {
        const result = computeContainerChangeAnnotations({
            changedNames: new Set(['Branch1', 'Branch3']),
            effectiveTargets: new Set(['FanOut', 'Empty']),
            existingOverrides: {},
            hiddenIdsByTarget: new Map([
                ['FanOut', new Set(['Branch1', 'Branch2'])],
                ['Empty', new Set(['Branch4'])],
            ]),
        })

        expect(result.nodeAnnotations).toEqual({ FanOut: '1 changed inside' })
        expect(result.nodeOverrides).toEqual({ FanOut: { fill: '#fff9c4', stroke: '#f57f17', strokeWidth: 2 } })
    })

    it('ignores a requested target absent from effectiveTargets (swallowed by an ancestor)', () => {
        const result = computeContainerChangeAnnotations({
            changedNames: new Set(['Inner']),
            effectiveTargets: new Set(['Outer']),
            existingOverrides: {},
            // hiddenIdsByTarget still carries an entry for the swallowed target — see
            // computeCollapsePlan — but it has no placeholder of its own to annotate.
            hiddenIdsByTarget: new Map([
                ['Outer', new Set(['Inner'])],
                ['Inner', new Set()],
            ]),
        })

        expect(Object.keys(result.nodeAnnotations)).toEqual(['Outer'])
    })

    it('keeps a more specific existing override instead of overwriting it with modified', () => {
        const result = computeContainerChangeAnnotations({
            changedNames: new Set(['Branch1']),
            effectiveTargets: new Set(['FanOut']),
            existingOverrides: { FanOut: { fill: '#c8e6c9', stroke: '#2e7d32', strokeWidth: 2 } },
            hiddenIdsByTarget: new Map([['FanOut', new Set(['Branch1'])]]),
        })

        // No override returned for FanOut — the caller's own (added) color stands —
        // but the annotation is still produced regardless.
        expect(result.nodeOverrides).toEqual({})
        expect(result.nodeAnnotations).toEqual({ FanOut: '1 changed inside' })
    })

    it('produces nothing for a target with no hidden changes', () => {
        const result = computeContainerChangeAnnotations({
            changedNames: new Set(['Unrelated']),
            effectiveTargets: new Set(['FanOut']),
            existingOverrides: {},
            hiddenIdsByTarget: new Map([['FanOut', new Set(['Branch1'])]]),
        })

        expect(result.nodeAnnotations).toEqual({})
        expect(result.nodeOverrides).toEqual({})
    })
})

describe('a diff with catch branches hidden (#562)', () => {
    const handled = [{ ErrorEquals: ['States.ALL'], Next: 'Handler' }];
    const before: AslDefinition = {
        StartAt: 'A',
        States: {
            A: { Next: 'Old', Type: 'Pass' },
            Old: { Next: 'OldFan', Type: 'Pass' },
            OldFan: {
                Branches: [{ StartAt: 'Z', States: { Z: { End: true, Type: 'Pass' } } }],
                Next: 'Fan',
                Type: 'Parallel',
            },
            Fan: {
                Branches: [
                    { StartAt: 'X', States: { OldInFan: { End: true, Type: 'Pass' }, X: { Next: 'OldInFan', Type: 'Pass' } } },
                ],
                Catch: handled,
                End: true,
                Type: 'Parallel',
            },
            Handler: {
                Branches: [
                    { StartAt: 'Y', States: { OldInHandler: { End: true, Type: 'Pass' }, Y: { Next: 'OldInHandler', Type: 'Pass' } } },
                ],
                End: true,
                Type: 'Parallel',
            },
        },
    };
    const after: AslDefinition = {
        StartAt: 'A',
        States: {
            A: { Next: 'Fan', Type: 'Pass' },
            Fan: {
                Branches: [{ StartAt: 'X', States: { X: { End: true, Type: 'Pass' } } }],
                Catch: handled,
                End: true,
                Type: 'Parallel',
            },
            Handler: {
                Branches: [{ StartAt: 'Y', States: { Y: { End: true, Type: 'Pass' } } }],
                End: true,
                Type: 'Parallel',
            },
        },
    };
    const kept = ['Old', 'OldFan', 'OldInFan'];
    const dropped = ['Handler', 'OldInHandler'];

    it('generateDiff keeps the removed states', () => {
        const { svg } = generateDiff({ after, before, catchHandling: 'hide' });

        for (const id of kept) expect(svg, id).toContain(`data-state-id="${id}"`);
        for (const id of dropped) expect(svg, id).not.toContain(`data-state-id="${id}"`);
    });

    it('generateMermaidDiff keeps the removed states', () => {
        const { code } = generateMermaidDiff({ after, before, catchHandling: 'hide' });

        for (const id of kept) expect(code, id).toMatch(new RegExp(`\\b${id}\\b`));
        for (const id of dropped) expect(code, id).not.toMatch(new RegExp(`\\b${id}\\b`));
    });

    it('generateHtml keeps the removed states', () => {
        const { html } = generateHtml({ aslDefinition: after, catchHandling: 'hide', collapse: false, diff: { before } });

        for (const id of kept) expect(html, id).toContain(`data-state-id="${id}"`);
        for (const id of dropped) expect(html, id).not.toContain(`data-state-id="${id}"`);
    });
});

describe('generateDiff with collapse', () => {
    const containerBaseAsl: AslDefinition = {
        StartAt: 'FanOut',
        States: {
            FanOut: {
                Type: 'Parallel',
                Branches: [
                    { StartAt: 'Branch1', States: { Branch1: { Type: 'Task', Resource: 'arn:b1', End: true } } },
                ],
                Next: 'StepX',
            },
            StepX: { Next: 'Done', Resource: 'arn:x', Type: 'Task' },
            Done: { End: true, Type: 'Succeed' },
        },
    }

    it('colors a container modified by a change in one of its branches and counts it once collapsed', () => {
        // computeStateDiff compares a container as a whole, so a change inside
        // FanOut's own branch makes FanOut itself "modified" (its own status, applied
        // before collapse) — and, since #206, Branch1 is classified on its own too, so
        // the collapsed placeholder also reports the hidden change.
        const after: AslDefinition = {
            ...containerBaseAsl,
            States: {
                ...containerBaseAsl.States,
                FanOut: {
                    ...containerBaseAsl.States.FanOut,
                    Branches: [
                        { StartAt: 'Branch1', States: { Branch1: { Type: 'Task', Resource: 'arn:b1-v2', End: true } } },
                    ],
                },
            },
        }
        const result = generateDiff({ after, before: containerBaseAsl, collapse: true })

        expect(result.metadata.modified).toEqual(['FanOut', 'Branch1'])
        expect(result.svg).toContain('#fff9c4')
        expect(result.svg).toContain('1 changed inside')
    })

    it('does not annotate a placeholder whose hidden contents are unchanged', () => {
        const after: AslDefinition = {
            ...containerBaseAsl,
            States: { ...containerBaseAsl.States, StepX: { Next: 'Done', Resource: 'arn:x-v2', Type: 'Task' } },
        }
        const result = generateDiff({ after, before: containerBaseAsl, collapse: true })

        expect(result.metadata.modified).toEqual(['StepX'])
        expect(result.svg).not.toContain('changed inside')
    })
})

describe('generateMermaidDiff', () => {
    it('returns stateDiagram code with the same change summary as generateDiff', () => {
        const result = generateMermaidDiff({ after: modifiedAsl, before: baseAsl })
        expect(result.code).toContain('stateDiagram-v2')
        expect(result.metadata.added).toEqual(['NewStep'])
        expect(result.metadata.modified).toContain('StepB')
        expect(result.metadata.removed).toEqual(['StepC'])
        expect(result.metadata.unchanged).toContain('StepA')
    })

    it('colours added, modified, and removed states via diff classes', () => {
        const result = generateMermaidDiff({ after: modifiedAsl, before: baseAsl })

        expect(result.code).toContain('classDef diffAdded')
        expect(result.code).toContain('classDef diffModified')
        expect(result.code).toContain('classDef diffRemoved')

        expect(result.code).toContain('class NewStep diffAdded')
        expect(result.code).toContain('class StepB diffModified')
        // Removed states are kept as orphan nodes so they stay visible
        expect(result.code).toContain('class StepC diffRemoved')
    })

    it('keeps the error and cause labels of a removed Fail state, literal or path', () => {
        const before: AslDefinition = {
            StartAt: 'StepA',
            States: {
                StepA: { Next: 'FailLiteral', Type: 'Pass' },
                FailLiteral: { Cause: 'Bad input', Error: 'ValidationError', Type: 'Fail' },
                FailPath: { CausePath: '$.cause', ErrorPath: '$.error', Type: 'Fail' },
            },
        }
        const after: AslDefinition = {
            StartAt: 'StepA',
            States: { StepA: { End: true, Type: 'Pass' } },
        }

        const result = generateMermaidDiff({ after, before })

        expect(result.code).toContain('class FailLiteral diffRemoved')
        expect(result.code).toContain('error#58; ValidationError')
        expect(result.code).toContain('class FailPath diffRemoved')
        expect(result.code).toContain('error#58; $.error')
    })

    it('renders a removed state under the query language it was written in', () => {
        // The orphan is parsed inside the after definition, which here has gone back
        // to JSONPath; the JSONata expression must still be unwrapped.
        const before: AslDefinition = {
            QueryLanguage: 'JSONata',
            StartAt: 'StepA',
            States: {
                StepA: { Next: 'Reject', Type: 'Pass' },
                Reject: { Error: "{% 'Rejected' %}", Type: 'Fail' },
            },
        }
        const after: AslDefinition = {
            StartAt: 'StepA',
            States: { StepA: { End: true, Type: 'Pass' } },
        }

        const result = generateMermaidDiff({ after, before })

        expect(result.code).toContain('class Reject diffRemoved')
        expect(result.code).toContain("error#58; 'Rejected'")
        expect(result.code).not.toContain('{%')
    })

    it('does not affect plain generateMermaid output (no diff classes)', () => {
        const plain = generateMermaid({ aslDefinition: baseAsl })
        expect(plain.code).not.toContain('diffAdded')
        expect(plain.code).not.toContain('diffModified')
        expect(plain.code).not.toContain('diffRemoved')
    })

    it('is byte-identical when layout/theme are omitted', () => {
        const withOptions = generateMermaidDiff({ after: modifiedAsl, before: baseAsl })
        const without = generateMermaidDiff({
            after: modifiedAsl,
            before: baseAsl,
            layout: undefined,
            theme: undefined,
        })
        expect(without.code).toBe(withOptions.code)
    })

    it('honours layout', () => {
        const result = generateMermaidDiff({ after: modifiedAsl, before: baseAsl, layout: 'LR' })
        expect(result.code).toContain('direction LR')
    })
})
