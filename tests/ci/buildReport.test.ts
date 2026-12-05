import { describe, expect, it, vi } from 'vitest';
import type { AslDefinition } from '../../src/types';
import {
    assembleCommentBody,
    buildAslFileSection,
    buildExecutionOverlaySection,
    buildLintSection,
    formatStateList,
    LINT_ERROR_DIAGRAM_NOTE,
    isAslDefinition,
    matchesPatterns,
    parseAslFile,
    parseAslJson,
    renderAslFileSection,
    renderExecutionOverlaySection,
} from '../../src/ci/buildReport';

const beforeAsl: AslDefinition = {
    StartAt: 'ValidateOrder',
    States: {
        ValidateOrder: { Type: 'Pass', Next: 'CheckStock' },
        CheckStock: {
            Choices: [
                {
                    BooleanEquals: true,
                    Next: 'ChargePayment',
                    Variable: '$.inStock',
                },
            ],
            Default: 'CancelOrder',
            Type: 'Choice',
        },
        ChargePayment: {
            Next: 'ShipOrder',
            Resource: 'arn:aws:lambda:::function:charge-v1',
            Type: 'Task',
        },
        ShipOrder: {
            Next: 'OrderComplete',
            Resource: 'arn:aws:lambda:::function:ship',
            Type: 'Task',
        },
        CancelOrder: { Error: 'OutOfStock', Type: 'Fail' },
        OrderComplete: { Type: 'Succeed' },
    },
};

// FraudCheck added, ChargePayment modified, CancelOrder removed.
const afterAsl: AslDefinition = {
    StartAt: 'ValidateOrder',
    States: {
        ValidateOrder: { Type: 'Pass', Next: 'CheckStock' },
        CheckStock: {
            Choices: [
                {
                    BooleanEquals: true,
                    Next: 'ChargePayment',
                    Variable: '$.inStock',
                },
            ],
            Default: 'OrderComplete',
            Type: 'Choice',
        },
        ChargePayment: {
            Next: 'FraudCheck',
            Resource: 'arn:aws:lambda:::function:charge-v2',
            Type: 'Task',
        },
        FraudCheck: {
            Next: 'ShipOrder',
            Resource: 'arn:aws:lambda:::function:fraud',
            Type: 'Task',
        },
        ShipOrder: {
            Next: 'OrderComplete',
            Resource: 'arn:aws:lambda:::function:ship',
            Type: 'Task',
        },
        OrderComplete: { Type: 'Succeed' },
    },
};

describe('isAslDefinition', () => {
    it('accepts a minimal valid ASL shape', () => {
        expect(
            isAslDefinition({
                StartAt: 'A',
                States: { A: { Type: 'Succeed' } },
            }),
        ).toBe(true);
    });

    it('rejects non-ASL objects and non-objects', () => {
        expect(isAslDefinition({ foo: 'bar' })).toBe(false);
        expect(isAslDefinition(null)).toBe(false);
        expect(isAslDefinition('a string')).toBe(false);
        expect(isAslDefinition({ StartAt: 1, States: {} })).toBe(false);
    });
});

describe('parseAslJson', () => {
    it('parses valid ASL JSON', () => {
        expect(parseAslJson(JSON.stringify(beforeAsl))).toEqual(beforeAsl);
    });

    it('ignores a leading byte order mark', () => {
        expect(parseAslJson(`\uFEFF${JSON.stringify(beforeAsl)}`)).toEqual(beforeAsl);
    });

    it('reads an unquoted DefinitionSubstitutions placeholder (#722)', () => {
        const content = '{"StartAt": "W", "States": {"W": {"Type": "Wait", "Seconds": ${Poll}, "End": true}}}';
        expect(parseAslJson(content)?.States.W).toEqual({ Type: 'Wait', Seconds: '${Poll}', End: true });
    });

    it('returns null for invalid JSON', () => {
        expect(parseAslJson('{not json')).toBeNull();
    });

    it('returns null for well-formed JSON that is not ASL', () => {
        expect(parseAslJson(JSON.stringify({ hello: 'world' }))).toBeNull();
    });
});

describe('parseAslFile', () => {
    const yaml = [
        'StartAt: ValidateOrder',
        'States:',
        '  ValidateOrder: { Type: Pass, Next: CheckStock }',
    ].join('\n');

    it('reads a .asl.yaml file as YAML', () => {
        expect(parseAslFile({ content: yaml, path: 'flows/order.asl.yaml' })).toEqual({
            StartAt: 'ValidateOrder',
            States: { ValidateOrder: { Type: 'Pass', Next: 'CheckStock' } },
        });
    });

    it('reads .yml and an upper-case extension as YAML', () => {
        expect(parseAslFile({ content: yaml, path: 'order.asl.yml' })).not.toBeNull();
        expect(parseAslFile({ content: yaml, path: 'ORDER.ASL.YAML' })).not.toBeNull();
    });

    it('ignores a leading byte order mark in YAML', () => {
        const bom = String.fromCharCode(0xfeff);
        expect(parseAslFile({ content: bom + yaml, path: 'order.asl.yaml' })).not.toBeNull();
    });

    it('reads any other extension as JSON only', () => {
        expect(parseAslFile({ content: JSON.stringify(beforeAsl), path: 'order.asl' })).toEqual(beforeAsl);
        expect(parseAslFile({ content: yaml, path: 'order.asl.json' })).toBeNull();
    });

    it('returns null for invalid YAML instead of a partial document', () => {
        expect(parseAslFile({ content: 'StartAt: A\nStates: {', path: 'order.asl.yaml' })).toBeNull();
    });

    it('returns null for duplicate keys', () => {
        const duplicated = 'StartAt: A\nStartAt: B\nStates:\n  A: { Type: Succeed }\n';
        expect(parseAslFile({ content: duplicated, path: 'order.asl.yaml' })).toBeNull();
    });

    it('returns null for well-formed YAML that is not ASL', () => {
        expect(parseAslFile({ content: 'hello: world\n', path: 'order.asl.yaml' })).toBeNull();
    });

    it('keeps timestamp-looking values as strings', () => {
        const content = [
            'StartAt: Check',
            'States:',
            '  Check:',
            '    Type: Choice',
            '    Choices:',
            '      - { Variable: $.at, TimestampEquals: 2026-01-01T00:00:00Z, Next: Done }',
            '  Done: { Type: Succeed }',
        ].join('\n');
        const parsed = parseAslFile({ content, path: 'order.asl.yaml' });
        const check = parsed?.States.Check as { Choices: { TimestampEquals: unknown }[] };
        expect(check.Choices[0].TimestampEquals).toBe('2026-01-01T00:00:00Z');
    });
});

describe('matchesPatterns', () => {
    const patterns = ['**/*.asl.json', '**/*.asl'];

    it('matches nested ASL files', () => {
        expect(matchesPatterns('workflows/order.asl.json', patterns)).toBe(
            true,
        );
        expect(matchesPatterns('deep/nested/state.asl', patterns)).toBe(true);
    });

    it('matches a top-level ASL file via matchBase', () => {
        expect(matchesPatterns('order.asl.json', patterns)).toBe(true);
    });

    it('rejects non-ASL files', () => {
        expect(matchesPatterns('README.md', patterns)).toBe(false);
        expect(matchesPatterns('src/order.ts', patterns)).toBe(false);
    });
});

describe('buildLintSection', () => {
    it('returns an empty string for no diagnostics', () => {
        expect(buildLintSection([])).toBe('');
    });

    it('counts errors and warnings separately and escapes table cells', () => {
        const markdown = buildLintSection([
            { code: 'end-with-next', message: 'a | b', path: '/States/x~1y', severity: 'error' },
            { code: 'unreachable-state', message: 'line one\nline two', path: '/States/Z', severity: 'warning' },
            { code: 'unreachable-state', message: 'w', path: '/States/W', severity: 'warning' },
        ]);

        expect(markdown).toContain('<summary>🔍 Lint: ❌ 1 error, ⚠️ 2 warnings</summary>');
        expect(markdown).toContain('| ❌ | `/States/x~1y` | a \\| b | `end-with-next` |');
        expect(markdown).toContain('| ⚠️ | `/States/Z` | line one line two | `unreachable-state` |');
    });
});

describe('Markdown cell escaping', () => {
    // js/incomplete-sanitization. Escaping `|` without first escaping the backslash
    // turned an input of `\|` into `\\|` — an escaped backslash followed by a *live*
    // pipe — so a lint message or JSON pointer could end its own table cell and inject
    // Markdown into the comment this posts to a PR or MR.
    //
    // Verified by reverting the backslash rule in escapeMarkdownCell, which fails the
    // first case below while leaving the plain `a|b` case passing — which is why the
    // pre-existing test did not catch this.

    /**
     * Column delimiters in a row: pipes preceded by an even number of backslashes.
     *
     * A row legitimately contains these — they separate the cells — so the test is not
     * "are there unescaped pipes" but "does this message add any", which is what
     * breaking out of a cell means.
     */
    function countDelimiters(row: string): number {
        let delimiters = 0;
        for (let index = 0; index < row.length; index += 1) {
            if (row[index] !== '|') continue;
            let backslashes = 0;
            for (let back = index - 1; back >= 0 && row[back] === '\\'; back -= 1) {
                backslashes += 1;
            }
            if (backslashes % 2 === 0) delimiters += 1;
        }
        return delimiters;
    }

    function diagnosticRow(message: string): string {
        const markdown = buildLintSection([
            { code: 'end-with-next', message, path: '/States/x', severity: 'error' },
        ]);
        const row = markdown
            .split('\n')
            .find((line) => line.startsWith('|') && line.includes('end-with-next'));
        expect(row, `row for ${JSON.stringify(message)}`).toBeDefined();
        return row!;
    }

    const EXPECTED_DELIMITERS = countDelimiters(diagnosticRow('benign'));

    it('a benign message produces a well-formed four-column row', () => {
        expect(EXPECTED_DELIMITERS).toBe(5);
    });

    it.each([['a\\|b'], ['a|b'], ['back\\slash'], ['x\\\\|y'], ['many || pipes'], ['\\']])(
        'a message of %j adds no column delimiter',
        (message) => {
            expect(countDelimiters(diagnosticRow(message))).toBe(EXPECTED_DELIMITERS);
        },
    );

    // A lone CR is a line ending to CommonMark, so it ends the table row just as a bare
    // pipe ends a cell — and `/\r?\n/` requires the \n, so it let a bare CR straight
    // through. Verified by restoring that pattern, which fails the first case here.
    it.each([['a\rb'], ['a\r\nb'], ['a\nb'], ['a\n\rb']])(
        'a message of %j survives with no line ending left in the row',
        (message) => {
            const row = diagnosticRow(message);
            expect(row).not.toMatch(/[\r\n]/);
            expect(countDelimiters(row)).toBe(EXPECTED_DELIMITERS);
        },
    );
});

describe('formatStateList', () => {
    it('wraps each name in backticks and comma-joins', () => {
        expect(formatStateList(['A', 'B'])).toBe('`A`, `B`');
    });

    it('returns an empty string for no names', () => {
        expect(formatStateList([])).toBe('');
    });
});

describe('buildAslFileSection', () => {
    it('returns null when neither side parsed as ASL', () => {
        expect(
            buildAslFileSection({
                afterAsl: null,
                beforeAsl: null,
                filename: 'x.asl.json',
            }),
        ).toBeNull();
    });

    it('names both paths of a rename in the heading (#522)', () => {
        const section = buildAslFileSection({
            afterAsl: beforeAsl,
            beforeAsl,
            filename: 'flows/new.asl.json',
            previousFilename: 'flows/old.asl.json',
        });
        expect(section?.header.startsWith('### `flows/old.asl.json` → `flows/new.asl.json`\n')).toBe(true);
        expect(section?.header).toContain('✅ No changes');
    });

    it('names one path when previousFilename is absent or the same', () => {
        for (const previousFilename of [undefined, 'flows/order.asl.json']) {
            const section = buildAslFileSection({
                afterAsl,
                beforeAsl,
                filename: 'flows/order.asl.json',
                previousFilename,
            });
            expect(section?.header.startsWith('### `flows/order.asl.json`\n')).toBe(true);
        }
    });

    it('builds a "New file" section for an added file', () => {
        const section = buildAslFileSection({
            afterAsl,
            beforeAsl: null,
            filename: 'flows/new.asl.json',
        });
        expect(section).not.toBeNull();
        expect(section?.header).toContain('✨ **New file**');
        expect(section?.mermaidLabel).toBe('📊 Diagram');
        expect(section?.mermaidOpenByDefault).toBe(false);
        expect(section?.afterAsl).toEqual(afterAsl);
        expect(section?.mermaidCode).toContain('stateDiagram-v2');
    });

    it('builds a "File deleted" section with a before-diagram', () => {
        const section = buildAslFileSection({
            afterAsl: null,
            beforeAsl,
            filename: 'flows/gone.asl.json',
        });
        expect(section?.header).toContain('⚠️ **File deleted**');
        expect(section?.mermaidLabel).toBe('📊 Before diagram');
        expect(section?.afterAsl).toBeNull();
    });

    it('builds a diff section with a change-summary table for a modified file', () => {
        const section = buildAslFileSection({
            afterAsl,
            beforeAsl,
            filename: 'flows/order.asl.json',
        });
        expect(section?.header).toContain('➕ Added');
        expect(section?.header).toContain('`FraudCheck`');
        expect(section?.header).toContain('✏️ Modified');
        expect(section?.header).toContain('❌ Removed');
        expect(section?.header).toContain('`CancelOrder`');
        expect(section?.mermaidOpenByDefault).toBe(true);
        expect(section?.mermaidCode).toContain('classDef diffAdded');
    });

    it('adds a collapsed lint section to a new file with findings', () => {
        const section = buildAslFileSection({
            afterAsl: {
                StartAt: 'A',
                States: {
                    A: { End: true, Type: 'Pass' },
                    Orphan: { End: true, Type: 'Pass' },
                },
            },
            beforeAsl: null,
            filename: 'flows/new.asl.json',
        });

        expect(section?.header).toContain('<details>\n<summary>🔍 Lint: ⚠️ 1 warning</summary>');
        expect(section?.header).toContain(
            '| ⚠️ | `/States/Orphan` | State "Orphan" is unreachable from StartAt "A" | `unreachable-state` |',
        );
        // The diagram still follows, so the header ends where it used to.
        expect(section?.header.endsWith('</details>\n\n')).toBe(true);
    });

    it('adds the lint section after the change table of a modified file', () => {
        const section = buildAslFileSection({
            afterAsl: {
                ...afterAsl,
                States: { ...afterAsl.States, Extra: { End: true, Type: 'Pass' } },
            },
            beforeAsl,
            filename: 'flows/order.asl.json',
        });

        expect(section?.header.indexOf('➕ Added')).toBeLessThan(section!.header.indexOf('🔍 Lint'));
        expect(section?.header).toContain('`/States/Extra`');
    });

    it('replaces the diagram with the lint table and a note when the definition has errors', () => {
        const broken: AslDefinition = {
            StartAt: 'A',
            States: { A: { Next: 'Gone', Type: 'Pass' } },
        };

        const added = buildAslFileSection({ afterAsl: broken, beforeAsl: null, filename: 'flows/new.asl.json' });
        expect(added?.mermaidCode).toBe('');
        expect(added?.header).toContain('✨ **New file**');
        expect(added?.header).toContain('🔍 Lint: ❌ 1 error');
        expect(added?.header).toContain('`dangling-transition`');
        expect(added?.header.endsWith(`${LINT_ERROR_DIAGRAM_NOTE}\n\n`)).toBe(true);
        // Rendering never reaches the fenced block, with or without a diagram budget.
        expect(renderAslFileSection(added!)).toBe(added!.header);
        expect(renderAslFileSection(added!, { includeDiagram: false })).toBe(added!.header);

        const modified = buildAslFileSection({ afterAsl: broken, beforeAsl, filename: 'flows/order.asl.json' });
        expect(modified?.mermaidCode).toBe('');
        expect(modified?.header).not.toContain('| | States |');
        expect(modified?.header).toContain(LINT_ERROR_DIAGRAM_NOTE);

        const deleted = buildAslFileSection({ afterAsl: null, beforeAsl: broken, filename: 'flows/gone.asl.json' });
        expect(deleted?.mermaidCode).toBe('');
        expect(deleted?.header).toContain('⚠️ **File deleted**');
        expect(deleted?.header).not.toContain('Lint');
        expect(deleted?.header).toContain(LINT_ERROR_DIAGRAM_NOTE);
    });

    it('omits the lint section for a clean definition and a deleted file', () => {
        expect(
            buildAslFileSection({ afterAsl, beforeAsl: null, filename: 'flows/new.asl.json' })?.header,
        ).not.toContain('Lint');
        expect(
            buildAslFileSection({
                afterAsl: null,
                beforeAsl: { StartAt: 'A', States: { A: { End: true, Type: 'Pass' }, B: { End: true, Type: 'Pass' } } },
                filename: 'flows/gone.asl.json',
            })?.header,
        ).not.toContain('Lint');
    });

    it('reports "No changes" when a modified file diffs to no state changes', () => {
        const section = buildAslFileSection({
            afterAsl: beforeAsl,
            beforeAsl,
            filename: 'flows/same.asl.json',
        });
        expect(section?.header).toContain('✅ No changes');
    });

    it('applies catchHandling to plain (added/deleted) sections but not to a diff', () => {
        const withCatch: AslDefinition = {
            StartAt: 'Risky',
            States: {
                Risky: {
                    Type: 'Task',
                    Resource: 'arn:aws:lambda:::function:risky',
                    Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Handle' }],
                    End: true,
                },
                Handle: { Type: 'Fail', Error: 'Boom' },
            },
        };
        const shown = buildAslFileSection({
            afterAsl: withCatch,
            beforeAsl: null,
            filename: 'a.asl.json',
        });
        const hidden = buildAslFileSection(
            { afterAsl: withCatch, beforeAsl: null, filename: 'a.asl.json' },
            { catchHandling: 'hide' },
        );
        expect(shown?.mermaidCode).toContain('Handle');
        expect(hidden?.mermaidCode).not.toContain('Handle');
    });

    const withParallel: AslDefinition = {
        StartAt: 'Branches',
        States: {
            Branches: {
                Type: 'Parallel',
                Branches: [
                    { StartAt: 'BranchA', States: { BranchA: { Type: 'Succeed' } } },
                    { StartAt: 'BranchB', States: { BranchB: { Type: 'Succeed' } } },
                ],
                End: true,
            },
        },
    };

    it('applies collapse to a plain section', () => {
        const expanded = buildAslFileSection({
            afterAsl: withParallel,
            beforeAsl: null,
            filename: 'p.asl.json',
        });
        const collapsed = buildAslFileSection(
            { afterAsl: withParallel, beforeAsl: null, filename: 'p.asl.json' },
            { collapse: true },
        );
        expect(collapsed?.mermaidCode.length).toBeLessThan(expanded!.mermaidCode.length);
        expect(collapsed?.mermaidCode).not.toContain('BranchA');
    });

    it('applies layout to a plain section', () => {
        const section = buildAslFileSection(
            { afterAsl, beforeAsl: null, filename: 'a.asl.json' },
            { layout: 'LR' },
        );
        expect(section?.mermaidCode).toContain('direction LR');
    });

    it('applies theme to a plain section', () => {
        const section = buildAslFileSection(
            { afterAsl, beforeAsl: null, filename: 'a.asl.json' },
            { theme: 'dark' },
        );
        expect(section?.mermaidCode).toContain('classDef taskState fill:#9c3400,stroke:#ffb74d,stroke-width:2px');
    });

    it('applies layout but not collapse to a diff section', () => {
        const section = buildAslFileSection(
            { afterAsl, beforeAsl, filename: 'order.asl.json' },
            { collapse: true, layout: 'LR' },
        );
        expect(section?.mermaidCode).toContain('direction LR');
    });
});

describe('renderAslFileSection', () => {
    const section = buildAslFileSection({
        afterAsl,
        beforeAsl: null,
        filename: 'flows/new.asl.json',
    });

    it('inlines the mermaid block by default', () => {
        const markdown = renderAslFileSection(section!);
        expect(markdown).toContain('```mermaid');
        expect(markdown).toContain('<details>');
    });

    it('renders diff sections as <details open>', () => {
        const diffSection = buildAslFileSection({
            afterAsl,
            beforeAsl,
            filename: 'flows/order.asl.json',
        });
        expect(renderAslFileSection(diffSection!)).toContain('<details open>');
    });

    it('omits the mermaid block and header stays intact when includeDiagram is false', () => {
        const markdown = renderAslFileSection(section!, {
            includeDiagram: false,
        });
        expect(markdown).not.toContain('```mermaid');
        expect(markdown).toContain('Diagram omitted');
        expect(markdown).toContain('✨ **New file**');
    });

    it('honours a custom omissionNote and still emits the header', () => {
        const markdown = renderAslFileSection(section!, {
            includeDiagram: false,
            omissionNote: '> 📎 See the attached artifact',
        });
        expect(markdown).not.toContain('```mermaid');
        expect(markdown).toContain('> 📎 See the attached artifact');
        expect(markdown).toContain('✨ **New file**');
    });
});

describe('buildExecutionOverlaySection', () => {
    it('skips with an info log when there are no candidates', async () => {
        const result = await buildExecutionOverlaySection({
            candidates: [],
            fetchExecution: vi.fn(),
            mode: 'latest',
            stateMachineArn: 'arn:aws:states:us-east-1:1:stateMachine:x',
        });
        expect(result.section).toBeNull();
        expect(result.log).toMatchObject({ level: 'info' });
    });

    it('skips with a warning when multiple candidates are present', async () => {
        const result = await buildExecutionOverlaySection({
            candidates: [
                { afterAsl, filename: 'a.asl.json' },
                { afterAsl, filename: 'b.asl.json' },
            ],
            fetchExecution: vi.fn(),
            mode: 'latest',
            stateMachineArn: 'arn:aws:states:us-east-1:1:stateMachine:x',
        });
        expect(result.section).toBeNull();
        expect(result.log).toMatchObject({ level: 'warning' });
    });

    it('surfaces a fetch failure as a warning, not a throw', async () => {
        const result = await buildExecutionOverlaySection({
            candidates: [{ afterAsl, filename: 'a.asl.json' }],
            fetchExecution: vi.fn().mockRejectedValue(new Error('boom')),
            mode: 'latest',
            stateMachineArn: 'arn:aws:states:us-east-1:1:stateMachine:x',
        });
        expect(result.section).toBeNull();
        expect(result.log?.message).toContain('boom');
    });

    it('reports info when no matching execution is found', async () => {
        const result = await buildExecutionOverlaySection({
            candidates: [{ afterAsl, filename: 'a.asl.json' }],
            fetchExecution: vi.fn().mockResolvedValue(undefined),
            mode: 'latest-failed',
            stateMachineArn: 'arn:aws:states:us-east-1:1:stateMachine:x',
        });
        expect(result.section).toBeNull();
        expect(result.log?.message).toContain('no failed execution found');
    });

    it('builds an execution overlay section on success', async () => {
        const result = await buildExecutionOverlaySection({
            candidates: [{ afterAsl, filename: 'a.asl.json' }],
            fetchExecution: vi.fn().mockResolvedValue({
                events: [],
                executionArn: 'arn:aws:states:us-east-1:1:execution:x:run-1',
                status: 'SUCCEEDED',
            }),
            mode: 'latest',
            stateMachineArn: 'arn:aws:states:us-east-1:1:stateMachine:x',
        });
        expect(result.section?.header).toContain('Execution overlay');
        expect(result.section?.header).toContain('run-1');
        expect(result.section?.header).toContain('⏹️ 0');
        expect(result.section?.header).toContain('caught · aborted · not reached');
        expect(renderExecutionOverlaySection(result.section!)).toContain('```mermaid');
    });

    it('renders an execution overlay section with the diagram omitted when includeDiagram is false', async () => {
        const result = await buildExecutionOverlaySection({
            candidates: [{ afterAsl, filename: 'a.asl.json' }],
            fetchExecution: vi.fn().mockResolvedValue({
                events: [],
                executionArn: 'arn:aws:states:us-east-1:1:execution:x:run-1',
                status: 'SUCCEEDED',
            }),
            mode: 'latest',
            stateMachineArn: 'arn:aws:states:us-east-1:1:stateMachine:x',
        });
        const markdown = renderExecutionOverlaySection(result.section!, { includeDiagram: false });
        expect(markdown).not.toContain('```mermaid');
        expect(markdown).toContain('Execution diagram omitted');
        expect(markdown).toContain('Execution overlay');
    });

    it('honours a custom omissionNote and still emits the header', async () => {
        const result = await buildExecutionOverlaySection({
            candidates: [{ afterAsl, filename: 'a.asl.json' }],
            fetchExecution: vi.fn().mockResolvedValue({
                events: [],
                executionArn: 'arn:aws:states:us-east-1:1:execution:x:run-1',
                status: 'SUCCEEDED',
            }),
            mode: 'latest',
            stateMachineArn: 'arn:aws:states:us-east-1:1:stateMachine:x',
        });
        const markdown = renderExecutionOverlaySection(result.section!, {
            includeDiagram: false,
            omissionNote: '> 📎 See the attached artifact',
        });
        expect(markdown).not.toContain('```mermaid');
        expect(markdown).toContain('> 📎 See the attached artifact');
        expect(markdown).toContain('Execution overlay');
    });
});

describe('assembleCommentBody', () => {
    it('joins marker, heading, sections, and footer', () => {
        const body = assembleCommentBody({
            marker: '<!-- x -->',
            sections: ['one', 'two'],
        });
        expect(body.startsWith('<!-- x -->\n')).toBe(true);
        expect(body).toContain('## 🔀 Step Functions Diagram Changes');
        expect(body).toContain('one\n---\n\ntwo');
        expect(body).toContain('sfn-diagram');
    });

    it('honors a custom heading and footer', () => {
        const body = assembleCommentBody({
            footer: 'custom footer',
            heading: '# Custom',
            marker: '<!-- x -->',
            sections: ['s'],
        });
        expect(body).toContain('# Custom');
        expect(body).toContain('custom footer');
    });
});
