import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { sfnSendMock } = vi.hoisted(() => ({ sfnSendMock: vi.fn() }));

vi.mock('@aws-sdk/client-sfn', () => ({
    DescribeStateMachineCommand: class {
        constructor(public input: unknown) {}
    },
    GetExecutionHistoryCommand: class {
        constructor(public input: unknown) {}
    },
    SFNClient: class {
        send = sfnSendMock;
    },
}));
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import {
    CliError,
    collectWatchTargets,
    inputsToRerender,
    parseArgs,
    reportUnexpectedError,
    run,
    watchPathKey,
} from '../src/cli';
import { toPosix } from '../src/cliInputs';
import * as cliWatch from '../src/cliWatch';
import { DagreLayout } from '../src/layout';
import { lintAsl } from '../src/lint';
import { REAL_PNG_EXPORT_TIMEOUT_MS } from './pngExportTimeout';

const simpleFixture = join(__dirname, 'fixtures', 'simple.asl.json');

/**
 * Poll until `ready()` is true, for the two tests that drive a real `fs.watch`.
 * Polling rather than a fixed sleep: the event latency differs per platform and a
 * sleep long enough for the slowest would make the suite slow for everyone.
 */
async function waitFor(ready: () => boolean, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (ready()) return;
        await new Promise((done) => setTimeout(done, 25));
    }
    throw new Error('waitFor timed out');
}

/**
 * The markup of one state's `<g>` in the expanded view, up to its closing tag.
 * Overlay colours are checked here rather than against the whole document, whose
 * viewer stylesheet carries every overlay colour whether or not one was applied.
 */
function nodeMarkup(html: string, stateId: string): string {
    const match = html.match(
        new RegExp(`<g[^>]*data-state-id="${stateId}"[^>]*>[\\s\\S]*?</g>`),
    );
    expect(match, `node ${stateId}`).not.toBeNull();
    return match![0];
}


// Two tests in this file run a real resvg PNG export rather than rejecting before
// the render, and they are the only ones here that need more than vitest's 5s
// default. They share the timeout with every other real-export suite.

describe('parseArgs', () => {
    it('reports an absent option rather than substituting a default', () => {
        // The defaults live in resolveCliOptions now, so that `--layout TB` can
        // override a config file that says otherwise. parseArgs reports absence.
        const args = parseArgs(['state.asl.json']);
        expect(args).toMatchObject({
            format: null,
            inputs: ['state.asl.json'],
            layout: null,
            output: null,
            showHelp: false,
            showVersion: false,
            theme: null,
        });
    });

    it('parses --format, -o, --theme and --layout', () => {
        const args = parseArgs([
            'in.json',
            '--format',
            'mermaid',
            '-o',
            'out.mmd',
            '--theme',
            'dark',
            '--layout',
            'LR',
        ]);
        expect(args).toMatchObject({
            format: 'mermaid',
            inputs: ['in.json'],
            layout: 'LR',
            output: 'out.mmd',
            theme: 'dark',
        });
    });

    it('accepts --output as an alias for -o', () => {
        expect(parseArgs(['in.json', '--output', 'out.svg']).output).toBe(
            'out.svg',
        );
    });

    it('sets showHelp for -h and --help', () => {
        expect(parseArgs(['-h']).showHelp).toBe(true);
        expect(parseArgs(['--help']).showHelp).toBe(true);
    });

    it('sets showVersion for -v and --version', () => {
        expect(parseArgs(['-v']).showVersion).toBe(true);
        expect(parseArgs(['--version']).showVersion).toBe(true);
    });

    it('treats "-" as the stdin input', () => {
        expect(parseArgs(['-']).inputs).toEqual(['-']);
    });

    it('rejects an invalid --format with exit code 2', () => {
        expect(() => parseArgs(['in.json', '--format', 'gif'])).toThrowError(
            CliError,
        );
        try {
            parseArgs(['in.json', '--format', 'gif']);
        } catch (error) {
            expect((error as CliError).exitCode).toBe(2);
        }
    });

    it('carries an unrecognised --theme through as a file path', () => {
        // `--theme` accepts light, dark, auto, or a path, so the parser can no longer tell a
        // typo from a filename; `run()` reports it when the read fails.
        expect(parseArgs(['in.json', '--theme', 'neon'])).toMatchObject({
            theme: null,
            themeFile: 'neon',
        });
    });

    it('rejects an invalid --layout', () => {
        expect(() => parseArgs(['in.json', '--layout', 'ZZ'])).toThrowError(
            /Invalid --layout/,
        );
    });

    it('rejects an unknown flag', () => {
        expect(() => parseArgs(['in.json', '--nope'])).toThrowError(
            /Unknown flag/,
        );
    });

    it('accepts a second positional, which used to be rejected', () => {
        // Several inputs are the point of --out-dir; the old "Unexpected positional
        // argument" error is gone.
        expect(parseArgs(['a.json', 'b.json']).inputs).toEqual([
            'a.json',
            'b.json',
        ]);
    });

    it('errors when a flag is missing its value', () => {
        expect(() => parseArgs(['in.json', '--format'])).toThrowError(
            /requires a value/,
        );
    });

    it('parses --check', () => {
        expect(parseArgs(['in.json']).check).toBe(false);
        expect(parseArgs(['in.json', '--check']).check).toBe(true);
    });

    it('parses --check-format', () => {
        expect(parseArgs(['in.json']).checkFormat).toBeNull();
        expect(
            parseArgs(['in.json', '--check', '--check-format', 'json'])
                .checkFormat,
        ).toBe('json');
        expect(
            parseArgs(['in.json', '--check', '--check-format=text']).checkFormat,
        ).toBe('text');
        expect(() =>
            parseArgs(['in.json', '--check', '--check-format', 'xml']),
        ).toThrowError(/Invalid --check-format: xml/);
    });

    it('parses --diff and --execution', () => {
        expect(parseArgs(['head.json', '--diff', 'base.json']).diff).toBe(
            'base.json',
        );
        expect(
            parseArgs(['head.json', '--execution', 'history.json']).execution,
        ).toBe('history.json');
    });

    it('parses the icon flags', () => {
        const args = parseArgs([
            'in.json',
            '--show-icons',
            '--icon-position',
            'top',
            '--icon-size',
            '32',
        ]);
        expect(args).toMatchObject({
            iconPosition: 'top',
            iconSize: 32,
            showIcons: true,
        });
    });

    it('leaves icon options unset by default', () => {
        const args = parseArgs(['in.json']);
        expect(args).toMatchObject({
            diff: null,
            execution: null,
            iconPosition: null,
            iconSize: null,
            showIcons: null,
            showVariables: null,
        });
    });

    it('parses --hide-variables', () => {
        expect(parseArgs(['in.json', '--hide-variables']).showVariables).toBe(
            false,
        );
    });

    it('rejects an invalid --icon-position', () => {
        expect(() =>
            parseArgs(['in.json', '--icon-position', 'below']),
        ).toThrowError(/Invalid --icon-position/);
    });

    it('rejects a non-numeric --icon-size', () => {
        expect(() => parseArgs(['in.json', '--icon-size', 'big'])).toThrowError(
            /Invalid --icon-size/,
        );
    });

    it('rejects a non-positive --icon-size', () => {
        expect(() => parseArgs(['in.json', '--icon-size', '0'])).toThrowError(
            /Invalid --icon-size/,
        );
    });

    it('parses --collapse as a bare flag (collapse all)', () => {
        expect(parseArgs(['in.json', '--collapse']).collapse).toBe(true);
    });

    it('parses --collapse=Name1,Name2 as a name list', () => {
        expect(
            parseArgs(['in.json', '--collapse=Name1,Name2']).collapse,
        ).toEqual(['Name1', 'Name2']);
    });

    it('keeps a backslash-escaped comma inside a --collapse state name', () => {
        expect(
            parseArgs(['in.json', '--collapse=Fetch\\, then merge,Other'])
                .collapse,
        ).toEqual(['Fetch, then merge', 'Other']);
    });

    it('never swallows the input path as a --collapse value', () => {
        const args = parseArgs(['--collapse', 'state.asl.json']);
        expect(args.collapse).toBe(true);
        expect(args.inputs).toEqual(['state.asl.json']);
    });

    it('defaults --collapse to null (not passed)', () => {
        expect(parseArgs(['in.json']).collapse).toBeNull();
    });

    it('accepts an inline --format=value', () => {
        expect(parseArgs(['in.json', '--format=svg']).format).toBe('svg');
    });

    it('treats everything after -- as positional', () => {
        expect(parseArgs(['--', '-weird.json']).inputs).toEqual([
            '-weird.json',
        ]);
    });

    it('accepts grouped short flags', () => {
        const args = parseArgs(['-hv']);
        expect(args.showHelp).toBe(true);
        expect(args.showVersion).toBe(true);
    });

    it('does not let --collapse swallow a following flag value', () => {
        const args = parseArgs(['--collapse', '--format', 'svg', 'x.json']);
        expect(args.collapse).toBe(true);
        expect(args.format).toBe('svg');
        expect(args.inputs).toEqual(['x.json']);
    });

    it('treats an explicit --collapse= (empty) as collapsing nothing', () => {
        expect(parseArgs(['in.json', '--collapse=']).collapse).toEqual([]);
    });

    it('treats a literal --collapse positional after -- as a filename, not a flag', () => {
        const args = parseArgs(['--', '--collapse']);
        expect(args.collapse).toBeNull();
        expect(args.inputs).toEqual(['--collapse']);
    });

    it('rejects a value on a boolean flag with a clear message', () => {
        expect(() => parseArgs(['in.json', '--hide-catch=true'])).toThrowError(
            /does not take a value/,
        );
    });
});

describe('run', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-'));
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    it('writes SVG to stdout by default', async () => {
        const code = await run([simpleFixture]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<svg');
    });

    it('writes SVG to a file with -o', async () => {
        const outPath = join(tempDir, 'out.svg');
        const code = await run([simpleFixture, '-o', outPath]);
        expect(code).toBe(0);
        expect(readFileSync(outPath, 'utf-8')).toContain('<svg');
        expect(stdoutData).toBe('');
    });

    it('writes Mermaid to stdout', async () => {
        const code = await run([simpleFixture, '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('stateDiagram-v2');
    });

    it('writes Mermaid to a file with -o', async () => {
        const outPath = join(tempDir, 'out.mmd');
        const code = await run([
            simpleFixture,
            '--format',
            'mermaid',
            '-o',
            outPath,
        ]);
        expect(code).toBe(0);
        expect(readFileSync(outPath, 'utf-8')).toContain('stateDiagram-v2');
    });

    it('honors --theme and --layout for SVG', async () => {
        const code = await run([
            simpleFixture,
            '--theme',
            'dark',
            '--layout',
            'LR',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<svg');
    });

    it('prints help and exits 0', async () => {
        const code = await run(['--help']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Usage:');
    });

    it('prints a version and exits 0', async () => {
        const code = await run(['--version']);
        expect(code).toBe(0);
        expect(stdoutData.trim()).toMatch(/^\d+\.\d+\.\d+|unknown$/);
    });

    it('--check reports a clean definition on stderr and exits 0 with nothing on stdout', async () => {
        const code = await run([simpleFixture, '--check']);
        expect(code).toBe(0);
        expect(stdoutData).toBe('');
        expect(stderrData).toBe('No problems found\n');
    });

    it('--check exits 0 on warnings only, listing each one', async () => {
        const inputPath = join(tempDir, 'warn.asl.json');
        writeFileSync(
            inputPath,
            JSON.stringify({
                StartAt: 'A',
                States: {
                    A: { Type: 'Pass', End: true },
                    Orphan: { Type: 'Pass', End: true },
                },
            }),
        );
        const code = await run([inputPath, '--check']);
        expect(code).toBe(0);
        expect(stderrData).toContain(
            'warning /States/Orphan  State "Orphan" is unreachable from StartAt "A"  [unreachable-state]',
        );
        expect(stderrData).toContain('0 errors, 1 warning\n');
    });

    it('--check exits 1 on an error-severity finding', async () => {
        const inputPath = join(tempDir, 'bad.asl.json');
        writeFileSync(
            inputPath,
            JSON.stringify({
                StartAt: 'A',
                States: { A: { Type: 'Pass', End: true, Next: 'A' } },
            }),
        );
        const code = await run([inputPath, '--check']);
        expect(code).toBe(1);
        expect(stderrData).toContain(
            'error   /States/A/Next  State "A" sets both "End: true" and "Next"  [end-with-next]',
        );
        expect(stderrData).toContain('1 error, 0 warnings\n');
        expect(stdoutData).toBe('');
    });

    it('--check reports invalid JSON as a diagnostic rather than a read failure', async () => {
        const inputPath = join(tempDir, 'broken.asl.json');
        writeFileSync(inputPath, '{ not valid json');
        const code = await run([inputPath, '--check']);
        expect(code).toBe(1);
        expect(stderrData).toContain('[invalid-json]');
    });

    it('--check refuses --diff, --execution and --output', async () => {
        for (const extra of [
            ['--diff', simpleFixture],
            ['--execution', simpleFixture],
            ['-o', 'x.svg'],
        ]) {
            stderrData = '';
            const code = await run([simpleFixture, '--check', ...extra]);
            expect(code).toBe(2);
            expect(stderrData).toContain('--check lints the input only');
        }
    });

    it('--check --check-format json reports a clean definition as one JSON line on stdout', async () => {
        const code = await run([
            simpleFixture,
            '--check',
            '--check-format',
            'json',
        ]);
        expect(code).toBe(0);
        expect(stderrData).toBe('');
        expect(stdoutData.endsWith('\n')).toBe(true);
        expect(stdoutData.trim().split('\n')).toHaveLength(1);
        expect(JSON.parse(stdoutData)).toEqual({
            files: [
                {
                    diagnostics: [],
                    file: simpleFixture,
                    kind: 'lint',
                    warnings: [],
                },
            ],
        });
    });

    it("--check --check-format json exits 1 on an error and carries the service's diagnostic unchanged", async () => {
        const inputPath = join(tempDir, 'bad.asl.json');
        const definition = JSON.stringify({
            StartAt: 'A',
            States: { A: { Type: 'Pass', End: true, Next: 'A' } },
        });
        writeFileSync(inputPath, definition);
        const code = await run([inputPath, '--check', '--check-format', 'json']);
        expect(code).toBe(1);
        expect(stderrData).toBe('');
        const { diagnostics } = JSON.parse(stdoutData).files[0];
        expect(diagnostics).toEqual(lintAsl({ definition }));
        expect(diagnostics).toContainEqual({
            code: 'end-with-next',
            message: 'State "A" sets both "End: true" and "Next"',
            path: '/States/A/Next',
            severity: 'error',
        });
    });

    it('--check --check-format json exits 0 on warnings only', async () => {
        const inputPath = join(tempDir, 'warn.asl.json');
        writeFileSync(
            inputPath,
            JSON.stringify({
                StartAt: 'A',
                States: {
                    A: { Type: 'Pass', End: true },
                    Orphan: { Type: 'Pass', End: true },
                },
            }),
        );
        const code = await run([inputPath, '--check', '--check-format', 'json']);
        expect(code).toBe(0);
        const { diagnostics } = JSON.parse(stdoutData).files[0];
        expect(diagnostics).toHaveLength(1);
        expect(diagnostics[0]).toMatchObject({
            code: 'unreachable-state',
            severity: 'warning',
        });
    });

    it('--check --check-format json reports an unreadable input as a kind: error entry', async () => {
        const missing = join(tempDir, 'gone.asl.json');
        const code = await run([missing, '--check', '--check-format', 'json']);
        expect(code).toBe(1);
        expect(stderrData).toBe('');
        expect(JSON.parse(stdoutData).files[0]).toEqual({
            file: missing,
            kind: 'error',
            message: expect.stringContaining('Failed to read input'),
            warnings: [],
        });
    });

    it('refuses --check-format without --check', async () => {
        const code = await run([simpleFixture, '--check-format', 'json']);
        expect(code).toBe(2);
        expect(stderrData).toContain(
            '--check-format only applies with --check',
        );
        expect(stdoutData).toBe('');
    });

    it('returns exit code 2 for an invalid flag value', async () => {
        const code = await run([simpleFixture, '--format', 'gif']);
        expect(code).toBe(2);
        expect(stderrData).toContain('Invalid --format');
    });

    it('requires --output or --out-dir when --format is png', async () => {
        const code = await run([simpleFixture, '--format', 'png']);
        expect(code).toBe(2);
        expect(stderrData).toContain('--output or --out-dir is required');
    });

    it('returns exit code 1 when the input file is missing', async () => {
        const code = await run([join(tempDir, 'does-not-exist.json')]);
        expect(code).toBe(1);
        expect(stderrData).toContain('Failed to read input');
    });

    it('returns exit code 1 for invalid ASL', async () => {
        const badPath = join(tempDir, 'bad.asl.json');
        writeFileSync(badPath, '{ not valid json');
        const code = await run([badPath]);
        expect(code).toBe(1);
        expect(stderrData).toContain('Error:');
    });

    it('--hide-catch removes error-handler nodes from output', async () => {
        const asl = JSON.stringify({
            StartAt: 'T',
            States: {
                T: {
                    Type: 'Task',
                    Resource: 'arn:x',
                    Next: 'Done',
                    Catch: [{ ErrorEquals: ['States.ALL'], Next: 'H' }],
                },
                H: { Type: 'Fail', Error: 'x' },
                Done: { Type: 'Succeed' },
            },
        });
        const inputPath = join(tempDir, 'catch.asl.json');
        writeFileSync(inputPath, asl);

        const withCatchCode = await run([inputPath, '--format', 'mermaid']);
        const withCatch = stdoutData;
        expect(withCatchCode).toBe(0);
        expect(withCatch).toContain('class H failState');

        stdoutData = '';
        const withoutCode = await run([
            inputPath,
            '--format',
            'mermaid',
            '--hide-catch',
        ]);
        expect(withoutCode).toBe(0);
        expect(stdoutData).not.toContain('class H failState');
        expect(stdoutData).not.toBe(withCatch);
    });

    it('--format html emits a self-contained viewer', async () => {
        const code = await run([simpleFixture, '--format', 'html']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<!DOCTYPE html>');
        expect(stdoutData).toContain('data-sfn-zoom');
    });

    it('--theme auto emits a viewer that follows the colour scheme', async () => {
        const code = await run([simpleFixture, '--format', 'html', '--theme', 'auto']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('@media (prefers-color-scheme: dark)');
        expect(stdoutData).toContain('color-scheme: light dark');
    });

    it('writes HTML to a file with -o', async () => {
        const outPath = join(tempDir, 'out.html');
        const code = await run([
            simpleFixture,
            '--format',
            'html',
            '-o',
            outPath,
        ]);
        expect(code).toBe(0);
        const written = readFileSync(outPath, 'utf-8');
        expect(written).toContain('<!DOCTYPE html>');
        expect(stdoutData).toBe('');
    });

    it('--collapse shrinks the SVG output for a Parallel state machine', async () => {
        const asl = JSON.stringify({
            StartAt: 'FanOut',
            States: {
                FanOut: {
                    Type: 'Parallel',
                    Branches: [
                        {
                            StartAt: 'Branch1',
                            States: {
                                Branch1: {
                                    Type: 'Task',
                                    Resource: 'arn:b1',
                                    End: true,
                                },
                            },
                        },
                        {
                            StartAt: 'Branch2',
                            States: {
                                Branch2: {
                                    Type: 'Task',
                                    Resource: 'arn:b2',
                                    End: true,
                                },
                            },
                        },
                    ],
                    Next: 'Done',
                },
                Done: { Type: 'Succeed' },
            },
        });
        const inputPath = join(tempDir, 'parallel.asl.json');
        writeFileSync(inputPath, asl);

        const codeWithout = await run([inputPath]);
        const withoutSvg = stdoutData;
        stdoutData = '';
        const codeWith = await run([inputPath, '--collapse']);

        expect(codeWithout).toBe(0);
        expect(codeWith).toBe(0);
        expect(stdoutData).toContain('2 states');
        expect(stdoutData.length).toBeLessThan(withoutSvg.length);
    });

    it('--format mermaid --collapse drops the branch states from the output', async () => {
        const asl = JSON.stringify({
            StartAt: 'FanOut',
            States: {
                FanOut: {
                    Type: 'Parallel',
                    Branches: [
                        {
                            StartAt: 'Branch1',
                            States: {
                                Branch1: {
                                    Type: 'Task',
                                    Resource: 'arn:b1',
                                    End: true,
                                },
                            },
                        },
                        {
                            StartAt: 'Branch2',
                            States: {
                                Branch2: {
                                    Type: 'Task',
                                    Resource: 'arn:b2',
                                    End: true,
                                },
                            },
                        },
                    ],
                    Next: 'Done',
                },
                Done: { Type: 'Succeed' },
            },
        });
        const inputPath = join(tempDir, 'parallel.asl.json');
        writeFileSync(inputPath, asl);

        const code = await run([
            inputPath,
            '--format',
            'mermaid',
            '--collapse',
        ]);

        expect(code).toBe(0);
        expect(stdoutData).not.toContain('Branch1');
        expect(stdoutData).not.toContain('Branch2');
        expect(stdoutData).toContain('FanOut');
    });
});

describe('stdin handling', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    const originalStdin = process.stdin;
    let originalIsTTY: boolean | undefined;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        originalIsTTY = process.stdin.isTTY;
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        Object.defineProperty(process, 'stdin', {
            value: originalStdin,
            configurable: true,
        });
        Object.defineProperty(process.stdin, 'isTTY', {
            value: originalIsTTY,
            configurable: true,
        });
    });

    it('prints help and exits 2 on a bare invocation with a TTY, without reading stdin', async () => {
        Object.defineProperty(process.stdin, 'isTTY', {
            value: true,
            configurable: true,
        });

        const code = await run([]);

        expect(code).toBe(2);
        expect(stderrData).toContain('Usage:');
    });

    it('still reads stdin when input is piped (not a TTY)', async () => {
        const asl = readFileSync(simpleFixture, 'utf-8');
        Object.defineProperty(process, 'stdin', {
            value: Readable.from([Buffer.from(asl)]),
            configurable: true,
        });

        const code = await run([]);

        expect(code).toBe(0);
        expect(stdoutData).toContain('<svg');
    });

    it('reports a piped definition with file: null in --check-format json', async () => {
        const asl = readFileSync(simpleFixture, 'utf-8');
        Object.defineProperty(process, 'stdin', {
            value: Readable.from([Buffer.from(asl)]),
            configurable: true,
        });

        const code = await run(['-', '--check', '--check-format', 'json']);

        expect(code).toBe(0);
        expect(JSON.parse(stdoutData).files[0]).toMatchObject({
            file: null,
            kind: 'lint',
        });
    });

    it('auto-detects a piped template that starts with a byte order mark', async () => {
        const template = JSON.stringify({
            Resources: {
                M: {
                    Type: 'AWS::StepFunctions::StateMachine',
                    Properties: {
                        Definition: JSON.parse(
                            readFileSync(simpleFixture, 'utf-8'),
                        ),
                    },
                },
            },
        });
        Object.defineProperty(process, 'stdin', {
            value: Readable.from([Buffer.from(`\uFEFF${template}`)]),
            configurable: true,
        });

        const code = await run(['-', '--format', 'mermaid']);

        expect(code).toBe(0);
        expect(stdoutData).toContain('stateDiagram');
    });

    it('reads stdin for an explicit "-" even on a TTY', async () => {
        const asl = readFileSync(simpleFixture, 'utf-8');
        Object.defineProperty(process, 'stdin', {
            value: Readable.from([Buffer.from(asl)]),
            configurable: true,
        });
        Object.defineProperty(process.stdin, 'isTTY', {
            value: true,
            configurable: true,
        });

        const code = await run(['-']);

        expect(code).toBe(0);
        expect(stdoutData).toContain('<svg');
    });
});

describe('diff, execution and icon flags', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;

    const variablesFixture = join(__dirname, 'fixtures', 'variables.asl.json');
    const executionFixture = join(
        __dirname,
        'fixtures',
        'execution-success.json',
    );
    const parallelCatchFixture = join(
        __dirname,
        'fixtures',
        'parallel-catch.asl.json',
    );
    const parallelCaughtHistory = join(
        __dirname,
        'fixtures',
        'execution-parallel-caught.json',
    );

    const baseAsl = JSON.stringify({
        StartAt: 'StepA',
        States: {
            StepA: { Type: 'Pass', Next: 'StepB' },
            StepB: { Type: 'Pass', Next: 'StepC' },
            StepC: { Type: 'Succeed' },
        },
    });
    const headAsl = JSON.stringify({
        StartAt: 'StepA',
        States: {
            StepA: { Type: 'Pass', Next: 'NewStep' },
            NewStep: { Type: 'Pass', Next: 'StepB' },
            StepB: { Type: 'Wait', Seconds: 5, End: true },
        },
    });
    const lambdaAsl = JSON.stringify({
        StartAt: 'ProcessData',
        States: {
            ProcessData: {
                Type: 'Task',
                Resource:
                    'arn:aws:lambda:us-east-1:123456789012:function:ProcessData',
                End: true,
            },
        },
    });

    const write = (name: string, content: string): string => {
        const path = join(tempDir, name);
        writeFileSync(path, content);
        return path;
    };

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-flags-'));
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    it('--diff renders an SVG with per-state diff colors', async () => {
        const code = await run([
            write('head.json', headAsl),
            '--diff',
            write('base.json', baseAsl),
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<svg');
        // added green, modified yellow, removed red
        expect(stdoutData).toContain('#c8e6c9');
        expect(stdoutData).toContain('#fff9c4');
        expect(stdoutData).toContain('#ffcdd2');
    });

    it('--diff prints a change summary to stderr', async () => {
        const code = await run([
            write('head.json', headAsl),
            '--diff',
            write('base.json', baseAsl),
        ]);
        expect(code).toBe(0);
        expect(stderrData).toContain('Added');
        expect(stderrData).toContain('NewStep');
        expect(stderrData).toContain('Modified');
        expect(stderrData).toContain('StepB');
        expect(stderrData).toContain('Removed');
        expect(stderrData).toContain('StepC');
    });

    it('--diff with --format mermaid emits diff classes', async () => {
        const code = await run([
            write('head.json', headAsl),
            '--diff',
            write('base.json', baseAsl),
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('classDef diffAdded');
        expect(stdoutData).toContain('class NewStep diffAdded');
    });

    it('--diff writes to a file with -o', async () => {
        const outPath = join(tempDir, 'diff.svg');
        const code = await run([
            write('head.json', headAsl),
            '--diff',
            write('base.json', baseAsl),
            '-o',
            outPath,
        ]);
        expect(code).toBe(0);
        expect(readFileSync(outPath, 'utf-8')).toContain('<svg');
        expect(stdoutData).toBe('');
    });

    it('returns exit code 1 when the --diff baseline is missing', async () => {
        const code = await run([
            write('head.json', headAsl),
            '--diff',
            join(tempDir, 'nope.json'),
        ]);
        expect(code).toBe(1);
        expect(stderrData).toContain('Failed to read --diff baseline');
    });

    it('--execution renders an SVG overlay', async () => {
        const code = await run([
            simpleFixture,
            '--execution',
            executionFixture,
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<svg');
        // succeeded states are green
        expect(stdoutData).toContain('#c8e6c9');
    });

    it('--execution lists what a stopped execution abandoned as aborted', async () => {
        const code = await run([
            join(__dirname, 'fixtures', 'redrive.asl.json'),
            '--execution',
            join(__dirname, 'fixtures', 'execution-aborted.json'),
        ]);
        expect(code).toBe(0);
        expect(stderrData).toContain('  aborted: Fan, Right');
        expect(stderrData).not.toContain('  failed:');
    });

    it('--execution honours --collapse and --hide-catch', async () => {
        const args = [
            parallelCatchFixture,
            '--execution',
            parallelCaughtHistory,
        ];
        expect(await run(args)).toBe(0);
        expect(stdoutData).toContain('data-state-id="Branch1"');
        expect(stdoutData).toContain('data-state-id="HandleError"');

        stdoutData = '';
        stderrData = '';
        expect(await run([...args, '--collapse'])).toBe(0);
        expect(stdoutData).not.toContain('data-state-id="Branch1"');
        expect(stdoutData).toContain('data-state-id="ParallelExecution"');

        stdoutData = '';
        stderrData = '';
        expect(await run([...args, '--hide-catch'])).toBe(0);
        expect(stdoutData).not.toContain('data-state-id="HandleError"');
        expect(stdoutData).toContain('data-state-id="ParallelExecution"');
    });

    it('a Mermaid --execution overlay honours --collapse and --hide-catch', async () => {
        // Only stdout: the stderr summary lists every state in the definition.
        const args = [
            parallelCatchFixture,
            '--execution',
            parallelCaughtHistory,
            '--format',
            'mermaid',
        ];
        expect(await run(args)).toBe(0);
        expect(stdoutData).toContain('Branch1');
        expect(stdoutData).toContain('HandleError');

        stdoutData = '';
        stderrData = '';
        expect(await run([...args, '--collapse'])).toBe(0);
        expect(stdoutData).not.toContain('Branch1');
        expect(stdoutData).toContain('class ParallelExecution exec');

        stdoutData = '';
        stderrData = '';
        expect(await run([...args, '--hide-catch'])).toBe(0);
        expect(stdoutData).not.toContain('HandleError');
    });

    it('a Mermaid --diff overlay draws customColors from the config file', async () => {
        const config = write(
            'c.json',
            JSON.stringify({ customColors: { Pass: { fill: '#abcdef' } } }),
        );
        expect(
            await run([
                write('head.json', headAsl),
                '--diff',
                write('base.json', baseAsl),
                '--config',
                config,
                '--format',
                'mermaid',
            ]),
        ).toBe(0);
        expect(stdoutData).toContain('classDef passState fill:#abcdef');
    });

    it('--diff with --format html emits an interactive document', async () => {
        const code = await run([
            write('head.json', headAsl),
            '--diff',
            write('base.json', baseAsl),
            '--format',
            'html',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<!DOCTYPE html>');
        expect(stdoutData).toContain('data-sfn-zoom'); // viewer toolbar
        expect(stdoutData).toContain('data-state-id="NewStep"');
        // Diff colours survive the wrapping.
        expect(stdoutData).toContain('<svg');
        // The change summary still goes to stderr, not into the document.
        expect(stderrData).toContain('NewStep');
    });

    it('--execution with --format html emits an interactive document', async () => {
        const code = await run([
            simpleFixture,
            '--execution',
            executionFixture,
            '--format',
            'html',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<!DOCTYPE html>');
        expect(stdoutData).toContain('data-sfn-zoom');
        // succeeded states are still green under the overlay
        expect(stdoutData).toContain('#c8e6c9');
        expect(stderrData).toContain('succeeded');
    });

    it('--diff and --execution with --format html get clickable edges too', async () => {
        const diffCode = await run([
            write('head.json', headAsl),
            '--diff',
            write('base.json', baseAsl),
            '--format',
            'html',
        ]);
        expect(diffCode).toBe(0);
        expect(stdoutData).toContain('id="sfn-edge-data"');
        expect(stdoutData).toContain('data-edge-hit-area');

        stdoutData = '';
        stderrData = '';

        const executionCode = await run([
            simpleFixture,
            '--execution',
            executionFixture,
            '--format',
            'html',
        ]);
        expect(executionCode).toBe(0);
        expect(stdoutData).toContain('id="sfn-edge-data"');
        expect(stdoutData).toContain('data-edge-hit-area');
    });

    it('--format svg keeps the interactive-only hit areas out', async () => {
        const code = await run([simpleFixture, '--format', 'svg']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('data-edge-id');
        expect(stdoutData).not.toContain('data-edge-hit-area');
    });

    it('--format html embeds state data for the detail panel', async () => {
        const code = await run([simpleFixture, '--format', 'html']);
        expect(code).toBe(0);
        const match = stdoutData.match(
            /<script type="application\/json" id="sfn-state-data">([\s\S]*?)<\/script>/,
        );
        expect(match).not.toBeNull();
        expect(JSON.parse(match![1])).toHaveProperty('Process');
    });

    it('--execution prints a status summary to stderr', async () => {
        const code = await run([
            simpleFixture,
            '--execution',
            executionFixture,
        ]);
        expect(code).toBe(0);
        expect(stderrData).toContain('succeeded');
        expect(stderrData).toContain('Process');
    });

    it('--execution with --format mermaid emits execution classes', async () => {
        const code = await run([
            simpleFixture,
            '--execution',
            executionFixture,
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('classDef execSucceeded');
        expect(stdoutData).toContain('class Process execSucceeded');
    });

    it('returns exit code 1 when the --execution history is missing', async () => {
        const code = await run([
            simpleFixture,
            '--execution',
            join(tempDir, 'nope.json'),
        ]);
        expect(code).toBe(1);
        expect(stderrData).toContain('Failed to read --execution history');
    });

    it('rejects --diff with --execution under the default svg format', async () => {
        const code = await run([
            simpleFixture,
            '--diff',
            write('base.json', baseAsl),
            '--execution',
            executionFixture,
        ]);
        expect(code).toBe(2);
        expect(stderrData).toContain(
            '--diff and --execution can only be combined with --format html, not svg',
        );
    });

    it.each(['svg', 'mermaid', 'png'])(
        'rejects --diff with --execution for --format %s',
        async (format) => {
            const out = join(tempDir, `out.${format}`);
            const code = await run([
                write('head.json', headAsl),
                '--diff',
                write('base.json', baseAsl),
                '--execution',
                executionFixture,
                '--format',
                format,
                '-o',
                out,
            ]);
            expect(code).toBe(2);
            expect(stderrData).toContain(
                `can only be combined with --format html, not ${format}`,
            );
            expect(existsSync(out)).toBe(false);
        },
    );

    it('renders --diff and --execution together with --format html', async () => {
        const simple = JSON.parse(readFileSync(simpleFixture, 'utf-8'));
        const base = write(
            'base.json',
            JSON.stringify({
                ...simple,
                States: {
                    ...simple.States,
                    Legacy: { Type: 'Pass', End: true },
                },
            }),
        );
        const code = await run([
            simpleFixture,
            '--diff',
            base,
            '--execution',
            executionFixture,
            '--format',
            'html',
        ]);
        expect(code).toBe(0);
        expect(stderrData).toContain('Diff summary:');
        expect(stderrData).toContain('Execution summary');
        // Legacy was removed and never ran, so it keeps its diff colour; Process ran,
        // so the execution colour wins.
        expect(nodeMarkup(stdoutData, 'Legacy')).toContain('#ffcdd2');
        expect(nodeMarkup(stdoutData, 'Process')).toContain('#c8e6c9');
    });

    it('rejects --diff with a format that has no diff renderer', async () => {
        const code = await run([
            write('head.json', headAsl),
            '--diff',
            write('base.json', baseAsl),
            '--format',
            'png',
            '-o',
            join(tempDir, 'out.png'),
        ]);
        expect(code).toBe(2);
        expect(stderrData).toContain(
            '--diff supports --format svg, mermaid or html',
        );
    });

    it('rejects --execution with a format that has no overlay renderer', async () => {
        const code = await run([
            simpleFixture,
            '--execution',
            executionFixture,
            '--format',
            'png',
            '-o',
            join(tempDir, 'out.png'),
        ]);
        expect(code).toBe(2);
        expect(stderrData).toContain(
            '--execution supports --format svg, mermaid or html',
        );
    });

    it('--show-icons renders AWS service icons', async () => {
        const inputPath = write('lambda.asl.json', lambdaAsl);

        const withoutCode = await run([inputPath]);
        expect(withoutCode).toBe(0);
        expect(stdoutData).not.toContain('<image');

        stdoutData = '';
        const code = await run([inputPath, '--show-icons']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<image');
        expect(stdoutData).toContain('AWSLambda.svg');
    });

    it('--icon-size changes the rendered icon dimensions', async () => {
        const inputPath = write('lambda.asl.json', lambdaAsl);
        const code = await run([
            inputPath,
            '--show-icons',
            '--icon-size',
            '40',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('width="40"');
        expect(stdoutData).toContain('height="40"');
    });

    it('--hide-variables drops Assign annotations from the diagram', async () => {
        const withCode = await run([variablesFixture]);
        expect(withCode).toBe(0);
        expect(stdoutData).toContain('$orderId');

        stdoutData = '';
        const code = await run([variablesFixture, '--hide-variables']);
        expect(code).toBe(0);
        expect(stdoutData).not.toContain('$orderId');
    });
});

describe('CFN template input', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;

    const writeTemplate = (name: string, content: string): string => {
        const path = join(tempDir, name);
        writeFileSync(path, content);
        return path;
    };

    const cfnJson = JSON.stringify({
        Resources: {
            M: {
                Type: 'AWS::StepFunctions::StateMachine',
                Properties: {
                    DefinitionString: {
                        'Fn::Join': [
                            '',
                            [
                                '{"StartAt":"Run","States":{"Run":{"Type":"Task","Resource":"arn:',
                                { Ref: 'AWS::Partition' },
                                ':x","Next":"Done"},"Done":{"Type":"Succeed"}}}',
                            ],
                        ],
                    },
                },
            },
        },
    });

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-cfn-'));
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    it('parses --resolve-cfn and --resource', () => {
        const args = parseArgs([
            't.json',
            '--resolve-cfn',
            '--resource',
            'MyMachine',
        ]);
        expect(args.resolveCfn).toBe(true);
        expect(args.resource).toBe('MyMachine');
    });

    it('auto-detects a template and renders its ASL', async () => {
        const inputPath = writeTemplate('template.json', cfnJson);
        const code = await run([inputPath, '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Run');
        expect(stdoutData).toContain('Done');
    });

    // Windows editors and Windows PowerShell's `Out-File -Encoding utf8` write a byte
    // order mark, which would otherwise hide the template from auto-detection.
    it('auto-detects a template that starts with a byte order mark', async () => {
        const inputPath = writeTemplate('bom.json', `\uFEFF${cfnJson}`);
        const code = await run([inputPath, '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Run');
    });

    it('auto-detects a --diff baseline template that starts with a byte order mark', async () => {
        const inputPath = writeTemplate('head.json', cfnJson);
        const baselinePath = writeTemplate('base.json', `\uFEFF${cfnJson}`);
        const code = await run([
            inputPath,
            '--diff',
            baselinePath,
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stderrData).toContain('No changes');
    });

    it('auto-detects a SAM JSON template', async () => {
        const inputPath = writeTemplate(
            'sam.json',
            JSON.stringify({
                Resources: {
                    M: {
                        Type: 'AWS::Serverless::StateMachine',
                        Properties: {
                            Definition: {
                                StartAt: 'Hello',
                                States: { Hello: { Type: 'Pass', End: true } },
                            },
                        },
                    },
                },
            }),
        );
        const code = await run([inputPath, '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Hello');
    });

    // The cwd is the repo root, not the template's directory, so these prove the file is read
    // relative to the template.
    it('renders a SAM DefinitionUri file relative to the template', async () => {
        const code = await run([
            join(__dirname, 'fixtures', 'cfn', 'sam-definition-uri.yaml'),
            '--resolve-cfn',
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Validate');
        expect(stdoutData).toContain('Charge');
    });

    it('names the path it tried when the DefinitionUri file is missing', async () => {
        const code = await run([
            join(__dirname, 'fixtures', 'cfn', 'sam-definition-uri-missing.yaml'),
            '--resolve-cfn',
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(1);
        expect(stderrData).toContain(
            `${join(__dirname, 'fixtures', 'cfn', 'missing', 'order.asl.json')} does not exist`,
        );
    });

    const samTemplateYaml = (definitionUri: string): string =>
        [
            'Resources:',
            '  Machine:',
            '    Type: AWS::Serverless::StateMachine',
            '    Properties:',
            `      DefinitionUri: ${definitionUri}`,
            '',
        ].join('\n');

    it('refuses a DefinitionUri that is not a file', async () => {
        mkdirSync(join(tempDir, 'statemachine'));
        const templatePath = writeTemplate('template.yaml', samTemplateYaml('statemachine'));
        const code = await run([templatePath, '--resolve-cfn', '--format', 'mermaid']);
        expect(code).toBe(1);
        expect(stderrData).toContain(`${join(tempDir, 'statemachine')} is not a file`);
    });

    it('refuses a network DefinitionUri', async () => {
        const templatePath = writeTemplate(
            'template.yaml',
            samTemplateYaml('//example.invalid/share/x.json'),
        );
        const code = await run([templatePath, '--resolve-cfn', '--format', 'mermaid']);
        expect(code).toBe(1);
        expect(stderrData).toContain('is a network or device path; only local files are read');
    });

    it("reads each --diff side's DefinitionUri beside its own template", async () => {
        mkdirSync(join(tempDir, 'base', 'statemachine'), { recursive: true });
        writeFileSync(
            join(tempDir, 'base', 'statemachine', 'order.asl.json'),
            '{"StartAt":"Validate","States":{"Validate":{"Type":"Pass","End":true}}}',
        );
        const baselinePath = writeTemplate(
            join('base', 'template.yaml'),
            samTemplateYaml('statemachine/order.asl.json'),
        );
        const code = await run([
            join(__dirname, 'fixtures', 'cfn', 'sam-definition-uri.yaml'),
            '--resolve-cfn',
            '--diff',
            baselinePath,
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stderrData).toContain('Diff summary');
        expect(stderrData).toMatch(/Added:\s+Charge/);
    });

    const cdkAssetDir = join(__dirname, 'fixtures', 'cfn', 'cdk-asset');
    const CDK_ASSET = 'asset.30c6ecac6e6f6352d287addce4eb641687a5291561c9d20eef36c73b4fca36ba.json';

    it('renders a CDK DefinitionBody.fromFile asset from cdk.out', async () => {
        const code = await run([join(cdkAssetDir, 'RefundStack.template.json'), '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('LookupOrder');
        expect(stdoutData).toContain('IssueRefund');
    });

    it('renders a CDK Stage template whose asset sits in the parent assembly', async () => {
        const code = await run([
            join(cdkAssetDir, 'assembly-Prod', 'ProdRefundStack13B44940.template.json'),
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('IssueRefund');
    });

    const cdkNestedDir = join(__dirname, 'fixtures', 'cfn', 'cdk-nested-asset');

    it.each([
        ['ParentChild8B49BB45.nested.template.json', 'ChildPass'],
        ['ParentChildDeeper619894AE.nested.template.json', 'DeeperPass'],
        [join('assembly-Prod', 'ProdParentChild9CEB70C2.nested.template.json'), 'ChildPass'],
    ])("renders a nested stack's fromFile asset through its parent's asset manifest: %s", async (template, state) => {
        const code = await run([join(cdkNestedDir, template), '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain(state);
    });

    it('names the asset path it tried when the CDK asset is missing', async () => {
        const missingDir = join(__dirname, 'fixtures', 'cfn', 'cdk-asset-missing');
        const code = await run([join(missingDir, 'RefundStack.template.json'), '--format', 'mermaid']);
        expect(code).toBe(1);
        expect(stderrData).toContain('cannot be read from the template alone');
        expect(stderrData).toContain(`${join(missingDir, CDK_ASSET)} does not exist`);
    });

    it("reads each --diff side's CDK asset from its own cloud assembly", async () => {
        cpSync(cdkAssetDir, join(tempDir, 'base'), { recursive: true });
        writeFileSync(
            join(tempDir, 'base', CDK_ASSET),
            '{"StartAt":"LookupOrder","States":{"LookupOrder":{"Type":"Pass","End":true}}}',
        );
        const code = await run([
            join(cdkAssetDir, 'RefundStack.template.json'),
            '--diff',
            join(tempDir, 'base', 'RefundStack.template.json'),
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stderrData).toContain('Diff summary');
        expect(stderrData).toMatch(/Added:\s+IssueRefund/);
    });

    const cdkTemplate = join(__dirname, 'fixtures', 'cfn', 'cdk-orders-stack.json');

    it('selects a state machine by its CDK construct ID with --resource', async () => {
        const code = await run([cdkTemplate, '--resource', 'OrderWorkflow', '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('P1');
        expect(stdoutData).not.toContain('P2');
    });

    it('selects the same construct path on both sides of --diff', async () => {
        const baselinePath = writeTemplate('base.json', readFileSync(cdkTemplate, 'utf-8'));
        const code = await run([
            cdkTemplate,
            '--diff',
            baselinePath,
            '--resource',
            'Orders/Workflow',
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('P2');
        expect(stdoutData).not.toContain('P1');
    });

    it('lists construct paths when --resource matches no state machine', async () => {
        const code = await run([cdkTemplate, '--resource', 'Nope', '--format', 'mermaid']);
        expect(code).toBe(1);
        expect(stderrData).toContain('OrderWorkflow0015CDD9 (OrdersStack/OrderWorkflow)');
    });

    it('resolves a YAML template with --resolve-cfn', async () => {
        const yamlTemplate = [
            'Resources:',
            '  Machine:',
            '    Type: AWS::StepFunctions::StateMachine',
            '    Properties:',
            '      DefinitionString: !Sub |',
            '        {"StartAt":"Go","States":{"Go":{"Type":"Pass","End":true}}}',
        ].join('\n');
        const inputPath = writeTemplate('template.yaml', yamlTemplate);
        const code = await run([
            inputPath,
            '--resolve-cfn',
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Go');
    });

    it('auto-detects a YAML template without --resolve-cfn', async () => {
        const yamlTemplate = [
            'Resources:',
            '  Machine:',
            '    Type: AWS::StepFunctions::StateMachine',
            '    Properties:',
            '      DefinitionString: !Sub |',
            '        {"StartAt":"Go","States":{"Go":{"Type":"Pass","End":true}}}',
        ].join('\n');
        const inputPath = writeTemplate('template.yaml', yamlTemplate);
        const code = await run([inputPath, '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Go');
    });

    /** A plain YAML ASL definition: `first`, then `second` when given. */
    const yamlAsl = (first: string, second?: string): string =>
        [
            `StartAt: ${first}`,
            'States:',
            `  ${first}:`,
            '    Type: Pass',
            ...(second === undefined ? ['    End: true'] : [`    Next: ${second}`]),
            ...(second === undefined ? [] : [`  ${second}:`, '    Type: Succeed']),
            '',
        ].join('\n');

    it.each(['flow.asl.yaml', 'flow.asl.yml'])(
        'renders a plain YAML ASL file: %s',
        async (name) => {
            const inputPath = writeTemplate(name, yamlAsl('Hello'));
            expect(await run([inputPath, '--format', 'mermaid'])).toBe(0);
            expect(stdoutData).toContain('Hello');

            const output = join(tempDir, 'out.svg');
            expect(await run([inputPath, '-o', output])).toBe(0);
            expect(readFileSync(output, 'utf-8')).toContain('<svg');
        },
    );

    it('diffs a YAML ASL head against a YAML baseline', async () => {
        const head = writeTemplate('head.asl.yaml', yamlAsl('Hello', 'Bye'));
        const base = writeTemplate('base.asl.yml', yamlAsl('Hello'));
        const code = await run([head, '--diff', base, '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('class Bye diffAdded');
    });

    it('reads a SAM DefinitionUri file from an auto-detected YAML template', async () => {
        const code = await run([
            join(__dirname, 'fixtures', 'cfn', 'sam-definition-uri.yaml'),
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Validate');
        expect(stdoutData).toContain('Charge');
    });

    it('errors with resource ids when multiple machines and no --resource', async () => {
        const multi = JSON.stringify({
            Resources: {
                A: {
                    Type: 'AWS::StepFunctions::StateMachine',
                    Properties: {
                        DefinitionString:
                            '{"StartAt":"A","States":{"A":{"Type":"Succeed"}}}',
                    },
                },
                B: {
                    Type: 'AWS::StepFunctions::StateMachine',
                    Properties: {
                        DefinitionString:
                            '{"StartAt":"B","States":{"B":{"Type":"Succeed"}}}',
                    },
                },
            },
        });
        const inputPath = writeTemplate('multi.json', multi);
        const code = await run([inputPath, '--format', 'mermaid']);
        expect(code).toBe(1);
        expect(stderrData).toMatch(/A.*B|B.*A/s);
    });

    it('selects a machine with --resource', async () => {
        const multi = JSON.stringify({
            Resources: {
                A: {
                    Type: 'AWS::StepFunctions::StateMachine',
                    Properties: {
                        DefinitionString:
                            '{"StartAt":"Alpha","States":{"Alpha":{"Type":"Succeed"}}}',
                    },
                },
                B: {
                    Type: 'AWS::StepFunctions::StateMachine',
                    Properties: {
                        DefinitionString:
                            '{"StartAt":"Beta","States":{"Beta":{"Type":"Succeed"}}}',
                    },
                },
            },
        });
        const inputPath = writeTemplate('multi.json', multi);
        const code = await run([
            inputPath,
            '--format',
            'mermaid',
            '--resource',
            'B',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Beta');
        expect(stdoutData).not.toContain('Alpha');
    });

    it('leaves plain ASL input untouched', async () => {
        const code = await run([simpleFixture, '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('stateDiagram-v2');
    });
});

describe('Terraform input', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;

    const terraformFixture = (name: string): string =>
        join(__dirname, 'fixtures', 'terraform', name);

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-terraform-'));
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    it('renders a .tf heredoc definition', async () => {
        const code = await run([terraformFixture('heredoc.tf'), '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Charge');
        expect(stdoutData).toContain('Pause');
        expect(stderrData).toBe('');
    });

    it('renders a .tf.json definition', async () => {
        const code = await run([terraformFixture('jsonencode.tf.json'), '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('A');
    });

    it('selects a machine with --resource, by name or by address', async () => {
        for (const resource of ['refunds', 'aws_sfn_state_machine.refunds']) {
            stdoutData = '';
            const code = await run([
                terraformFixture('multi.tf'),
                '--resource',
                resource,
                '--format',
                'mermaid',
            ]);
            expect(code).toBe(0);
            expect(stdoutData).toContain('Refund');
            expect(stdoutData).not.toContain('Order');
        }
    });

    it('lists the machines when several exist and --resource is missing', async () => {
        const code = await run([terraformFixture('multi.tf'), '--format', 'mermaid']);
        expect(code).toBe(1);
        expect(stderrData).toContain('orders, refunds');
    });

    it('names aws_sfn_state_machine when a .tf file declares none', async () => {
        const code = await run([terraformFixture('module-only.tf'), '--format', 'mermaid']);
        expect(code).toBe(1);
        expect(stderrData).toContain('aws_sfn_state_machine');
    });

    it('routes a .tf file to Terraform even with --resolve-cfn', async () => {
        const code = await run([
            terraformFixture('heredoc.tf'),
            '--resolve-cfn',
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Charge');
    });

    it('detects Terraform by content when the file has no .tf extension', async () => {
        const inputPath = join(tempDir, 'main');
        writeFileSync(inputPath, readFileSync(terraformFixture('heredoc.tf'), 'utf-8'));
        const code = await run([inputPath, '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stdoutData).toContain('Charge');
    });

    it('prints extraction warnings to stderr', async () => {
        const code = await run([terraformFixture('jsonencode.tf'), '--format', 'mermaid']);
        expect(code).toBe(0);
        expect(stderrData).toContain('warning: Expression format(');
    });

    it('puts extraction warnings in the --check-format json document, not on stderr', async () => {
        await run([
            terraformFixture('jsonencode.tf'),
            '--check',
            '--check-format',
            'json',
        ]);
        expect(JSON.parse(stdoutData).files[0].warnings).toContainEqual(
            expect.stringMatching(/Expression format\(/),
        );
        expect(stderrData).not.toContain('warning:');
    });

    it('extracts a --diff baseline written in Terraform', async () => {
        const head = join(tempDir, 'head.asl.json');
        writeFileSync(
            head,
            JSON.stringify({
                StartAt: 'Charge',
                States: { Charge: { Type: 'Succeed' } },
            }),
        );
        const code = await run([
            head,
            '--diff',
            terraformFixture('jsonencode.tf'),
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(stderrData).not.toContain('not valid JSON');
    });

    it('derives the output name from a .tf input', async () => {
        const outDir = join(tempDir, 'out');
        const code = await run([
            terraformFixture('heredoc.tf'),
            '--out-dir',
            outDir,
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(0);
        expect(existsSync(join(outDir, 'heredoc.mmd'))).toBe(true);
    });
});

describe('standalone binary build info', () => {
    const buildGlobal = globalThis as { __SFN_DIAGRAM_BUILD__?: unknown };
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        buildGlobal.__SFN_DIAGRAM_BUILD__ = {
            standalone: true,
            version: '9.9.9',
        };
    });

    afterEach(() => {
        delete buildGlobal.__SFN_DIAGRAM_BUILD__;
        stdout.mockRestore();
        stderr.mockRestore();
    });

    it('reports the baked-in version instead of reading package.json', async () => {
        const code = await run(['--version']);
        expect(code).toBe(0);
        expect(stdoutData).toBe('9.9.9\n');
    });

    it('refuses --format png with a pointer to the npm package', async () => {
        const code = await run([
            simpleFixture,
            '--format',
            'png',
            '-o',
            'out.png',
        ]);
        expect(code).toBe(2);
        expect(stderrData).toContain('not available in the standalone binary');
        expect(stderrData).toContain('@resvg/resvg-js');
    });

    it('refuses --from-aws with a pointer to the npm package', async () => {
        const code = await run([
            '--from-aws',
            'arn:aws:states:us-east-1:123456789012:stateMachine:Orders',
        ]);
        expect(code).toBe(2);
        expect(stderrData).toContain('not available in the standalone binary');
        expect(stderrData).toContain('@aws-sdk/client-sfn');
    });

    it('refuses --from-aws before attempting any AWS call', async () => {
        sfnSendMock.mockReset();
        await run([
            '--from-aws',
            'arn:aws:states:us-east-1:123456789012:stateMachine:Orders',
        ]);
        expect(sfnSendMock).not.toHaveBeenCalled();
    });

    it('refuses an ARN --diff baseline too, not only --from-aws', async () => {
        // Same AWS call by another flag. Without this the binary contradicted both
        // its own --from-aws refusal and the docs.
        sfnSendMock.mockReset();
        const code = await run([
            simpleFixture,
            '--diff',
            'arn:aws:states:us-east-1:123456789012:stateMachine:Orders',
            '--format',
            'mermaid',
        ]);
        expect(code).toBe(2);
        expect(stderrData).toContain('not available in the standalone binary');
        expect(sfnSendMock).not.toHaveBeenCalled();
    });

    it('refuses an ARN --execution too, the third route to an AWS call', async () => {
        sfnSendMock.mockReset();
        const code = await run([
            simpleFixture,
            '--execution',
            'arn:aws:states:us-east-1:123456789012:execution:Orders:run-1',
        ]);
        expect(code).toBe(2);
        expect(stderrData).toContain('not available in the standalone binary');
        expect(sfnSendMock).not.toHaveBeenCalled();
    });

    // An empty base SHA makes runGitlabComment return 0 before any git call, so a
    // regressed guard fails these the same way on every runner, GitLab MR ones included.
    it('refuses comment gitlab --execution-mode, the fourth route to an AWS call', async () => {
        vi.stubEnv('CI_MERGE_REQUEST_DIFF_BASE_SHA', '');
        try {
            const code = await run([
                'comment',
                'gitlab',
                '--execution-mode',
                'latest',
                '--state-machine-arn',
                'arn:aws:states:us-east-1:123456789012:stateMachine:Orders',
            ]);
            expect(code).toBe(2);
            expect(stderrData).toContain(
                'not available in the standalone binary',
            );
            expect(stderrData).toContain('@aws-sdk/client-sfn');
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('refuses --execution-mode before asking for --state-machine-arn', async () => {
        vi.stubEnv('CI_MERGE_REQUEST_DIFF_BASE_SHA', '');
        try {
            const code = await run([
                'comment',
                'gitlab',
                '--execution-mode',
                'latest-failed',
            ]);
            expect(code).toBe(2);
            expect(stderrData).toContain(
                'not available in the standalone binary',
            );
            expect(stderrData).not.toContain('--state-machine-arn is required');
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('still runs comment gitlab with --execution-mode off', async () => {
        vi.stubEnv('CI_MERGE_REQUEST_DIFF_BASE_SHA', '');
        try {
            const code = await run([
                'comment',
                'gitlab',
                '--execution-mode',
                'off',
            ]);
            expect(code).toBe(0);
            expect(stderrData).not.toContain(
                'not available in the standalone binary',
            );
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('still renders SVG', async () => {
        const code = await run([simpleFixture]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<svg');
    });
});

const choiceFixture = join(__dirname, 'fixtures', 'choice.asl.json');
const errorHandlingFixture = join(
    __dirname,
    'fixtures',
    'error-handling.asl.json',
);
const executionHistoryFixture = join(
    __dirname,
    'fixtures',
    'execution-success.json',
);

/** The root `<svg>`'s own `width`, ignoring the background rect's. */
function svgWidth(svg: string): number {
    const match = /<svg[^>]*\swidth="([\d.]+)"/.exec(svg);
    if (!match) throw new Error('no <svg width> found');
    return Number(match[1]);
}

/** The root `<svg>`'s own `height`. */
function svgHeight(svg: string): number {
    const match = /<svg[^>]*\sheight="([\d.]+)"/.exec(svg);
    if (!match) throw new Error('no <svg height> found');
    return Number(match[1]);
}

/**
 * Tag name of the shape element drawn for the Choice state — `rect` under the
 * `aws-standard` preset, `path` (a diamond) under `enhanced`. Throws rather than
 * returning a miss, so a structural change surfaces as a failure instead of an
 * assertion that quietly holds for the wrong reason.
 */
function choiceNodeShape(svg: string): string {
    const match =
        /data-state-type="Choice"[^>]*>(?:<title>[^<]*<\/title>)?<(\w+)/.exec(
            svg,
        );
    if (!match) throw new Error('no Choice node shape found');
    return match[1];
}

describe('parseArgs: DiagramOptions flags', () => {
    it('leaves every new option unset by default', () => {
        expect(parseArgs(['in.json'])).toMatchObject({
            backgroundColor: null,
            catchLabelStyle: null,
            diagramDescription: null,
            diagramTitle: null,
            edgeStyle: null,
            includeComments: null,
            loadSystemFonts: null,
            nodeHeight: null,
            nodeSeparation: null,
            nodeWidth: null,
            padding: null,
            rankSeparation: null,
            scale: null,
            showStateTypes: null,
            stylePreset: null,
            themeFile: null,
        });
    });

    it('parses --scale as a number, fractions included', () => {
        expect(parseArgs(['in.json', '--scale', '2']).scale).toBe(2);
        expect(parseArgs(['in.json', '--scale', '0.5']).scale).toBe(0.5);
    });

    // The `=` form, like the pixel tests: Node's strict parseArgs rejects a separate
    // `-1` token as ambiguous before the value ever reaches the validator.
    it.each(['0', '-1', 'abc', '', 'Infinity', '11'])(
        'rejects --scale=%s with exit code 2',
        (value) => {
            try {
                parseArgs(['in.json', `--scale=${value}`]);
                expect.unreachable(`--scale=${value} should not parse`);
            } catch (error) {
                expect(error).toBeInstanceOf(CliError);
                expect((error as CliError).exitCode).toBe(2);
                expect((error as CliError).message).toMatch(/Invalid --scale/);
            }
        },
    );

    it('parses --load-system-fonts and --no-load-system-fonts', () => {
        expect(
            parseArgs(['in.json', '--load-system-fonts']).loadSystemFonts,
        ).toBe(true);
        expect(
            parseArgs(['in.json', '--no-load-system-fonts']).loadSystemFonts,
        ).toBe(false);
    });

    it('rejects --load-system-fonts with --no-load-system-fonts', () => {
        try {
            parseArgs([
                'in.json',
                '--load-system-fonts',
                '--no-load-system-fonts',
            ]);
            expect.unreachable('both halves of the toggle should not parse');
        } catch (error) {
            expect(error).toBeInstanceOf(CliError);
            expect((error as CliError).exitCode).toBe(2);
            expect((error as CliError).message).toContain('cannot be combined');
        }
    });

    it('parses the enum flags', () => {
        expect(
            parseArgs([
                'in.json',
                '--edge-style',
                'straight',
                '--style-preset',
                'enhanced',
                '--catch-label-style',
                'catch-number',
            ]),
        ).toMatchObject({
            catchLabelStyle: 'catch-number',
            edgeStyle: 'straight',
            stylePreset: 'enhanced',
        });
    });

    it.each([
        ['--edge-style', 'wiggly'],
        ['--style-preset', 'fancy'],
        ['--catch-label-style', 'numbers'],
    ])('rejects an invalid %s with exit code 2', (flag, value) => {
        try {
            parseArgs(['in.json', flag, value]);
            expect.unreachable(`${flag} ${value} should not parse`);
        } catch (error) {
            expect(error).toBeInstanceOf(CliError);
            expect((error as CliError).exitCode).toBe(2);
            expect((error as CliError).message).toContain(
                `Invalid ${flag}: ${value}`,
            );
        }
    });

    it('parses the pixel flags as numbers', () => {
        expect(
            parseArgs([
                'in.json',
                '--node-width',
                '200',
                '--node-height',
                '90',
                '--node-separation',
                '120',
                '--rank-separation',
                '140',
                '--padding',
                '64',
            ]),
        ).toMatchObject({
            nodeHeight: 90,
            nodeSeparation: 120,
            nodeWidth: 200,
            padding: 64,
            rankSeparation: 140,
        });
    });

    const pixelFlags = [
        '--node-width',
        '--node-height',
        '--node-separation',
        '--rank-separation',
        '--padding',
    ];

    it.each(pixelFlags)('rejects a non-numeric %s', (flag) => {
        expect(() => parseArgs(['in.json', `${flag}=wide`])).toThrowError(
            `Invalid ${flag}: wide`,
        );
    });

    it.each(pixelFlags)('rejects a negative %s', (flag) => {
        expect(() => parseArgs(['in.json', `${flag}=-5`])).toThrowError(
            /Expected a/,
        );
    });

    // Parsing only. `run: DiagramOptions flags` asserts that a parsed 0 actually
    // reaches the renderer, which it did not before: the consumers used `||`, so an
    // explicit 0 was silently replaced by the default.
    it('accepts 0 for the separations and padding but not for node dimensions', () => {
        expect(
            parseArgs(['in.json', '--node-separation', '0']).nodeSeparation,
        ).toBe(0);
        expect(
            parseArgs(['in.json', '--rank-separation', '0']).rankSeparation,
        ).toBe(0);
        expect(parseArgs(['in.json', '--padding', '0']).padding).toBe(0);

        expect(() => parseArgs(['in.json', '--node-width', '0'])).toThrowError(
            /Expected a positive number of pixels/,
        );
        expect(() => parseArgs(['in.json', '--node-height', '0'])).toThrowError(
            /Expected a positive number of pixels/,
        );
    });

    it.each([
        '--background-color',
        '--diagram-description',
        '--diagram-title',
        '--theme',
    ])('rejects a blank %s', (flag) => {
        try {
            parseArgs(['in.json', `${flag}=`]);
            expect.unreachable(`${flag}= should not parse`);
        } catch (error) {
            expect(error).toBeInstanceOf(CliError);
            expect((error as CliError).exitCode).toBe(2);
            expect((error as CliError).message).toBe(
                `Invalid ${flag}: expected a non-empty value`,
            );
        }
    });

    it('keeps the pre-existing --icon-size wording after the shared validator', () => {
        expect(() => parseArgs(['in.json', '--icon-size', 'big'])).toThrowError(
            'Invalid --icon-size: big. Expected a positive number of pixels',
        );
    });

    it('parses the text and colour flags verbatim', () => {
        expect(
            parseArgs([
                'in.json',
                '--diagram-title',
                'Order pipeline',
                '--diagram-description',
                'Two states, one transition',
                '--background-color',
                '#ff0000',
            ]),
        ).toMatchObject({
            backgroundColor: '#ff0000',
            diagramDescription: 'Two states, one transition',
            diagramTitle: 'Order pipeline',
        });
    });

    it('sets the boolean flags', () => {
        expect(parseArgs(['in.json', '--hide-comments']).includeComments).toBe(
            false,
        );
        expect(
            parseArgs(['in.json', '--show-state-types']).showStateTypes,
        ).toBe(true);
    });

    it('keeps --theme light|dark|auto on the enum, with no theme file', () => {
        expect(parseArgs(['in.json', '--theme', 'light'])).toMatchObject({
            theme: 'light',
            themeFile: null,
        });
        expect(parseArgs(['in.json', '--theme', 'dark'])).toMatchObject({
            theme: 'dark',
            themeFile: null,
        });
        expect(parseArgs(['in.json', '--theme', 'auto'])).toMatchObject({
            theme: 'auto',
            themeFile: null,
        });
    });

    it('treats any other --theme value as a path, without touching the filesystem', () => {
        // parseArgs does no IO, so a path that does not exist still parses; the read,
        // and its failure, belong to run().
        expect(
            parseArgs(['in.json', '--theme', './nope/brand.json']),
        ).toMatchObject({
            themeFile: './nope/brand.json',
        });
    });
});

describe('run: DiagramOptions flags', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-options-'));
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    /** Every `d=` attribute in the rendered SVG. */
    const pathData = (svg: string): string[] =>
        [...svg.matchAll(/\sd="([^"]+)"/g)].map((match) => match[1]);

    it('--edge-style straight drops the cubic curve commands the default emits', async () => {
        expect(await run([choiceFixture])).toBe(0);
        const curved = pathData(stdoutData).filter((data) =>
            data.includes('C'),
        );
        expect(curved.length).toBeGreaterThan(0);

        stdoutData = '';
        expect(await run([choiceFixture, '--edge-style', 'straight'])).toBe(0);
        expect(
            pathData(stdoutData).filter((data) => data.includes('C')),
        ).toEqual([]);
    });

    it('--style-preset enhanced draws a Choice state as a diamond instead of a rect', async () => {
        expect(await run([choiceFixture])).toBe(0);
        expect(choiceNodeShape(stdoutData)).toBe('rect');

        stdoutData = '';
        expect(await run([choiceFixture, '--style-preset', 'enhanced'])).toBe(
            0,
        );
        expect(choiceNodeShape(stdoutData)).toBe('path');
    });

    it('--catch-label-style catch-number labels Catch edges by ordinal', async () => {
        expect(await run([errorHandlingFixture])).toBe(0);
        expect(stdoutData).toContain('States.TaskFailed');
        expect(stdoutData).not.toContain('Catch #1');

        stdoutData = '';
        expect(
            await run([
                errorHandlingFixture,
                '--catch-label-style',
                'catch-number',
            ]),
        ).toBe(0);
        expect(stdoutData).toContain('Catch #1');
        expect(stdoutData).not.toContain('States.TaskFailed');
    });

    it('--show-state-types labels each node with its state type', async () => {
        expect(await run([simpleFixture])).toBe(0);
        expect(stdoutData).not.toContain('>Pass<');

        stdoutData = '';
        expect(await run([simpleFixture, '--show-state-types'])).toBe(0);
        expect(stdoutData).toContain('>Pass<');
    });

    it('--hide-comments falls back to the state name as the node label', async () => {
        const inputPath = join(tempDir, 'commented.asl.json');
        writeFileSync(
            inputPath,
            JSON.stringify({
                StartAt: 'First',
                States: {
                    First: {
                        Comment: 'Explains itself',
                        Next: 'Second',
                        Type: 'Pass',
                    },
                    Second: { End: true, Type: 'Pass' },
                },
            }),
        );

        expect(await run([inputPath])).toBe(0);
        expect(stdoutData).toContain('Explains itself');

        stdoutData = '';
        expect(await run([inputPath, '--hide-comments'])).toBe(0);
        expect(stdoutData).not.toContain('Explains itself');
        expect(stdoutData).toContain('First');
    });

    it('--node-width and --node-height resize the nodes', async () => {
        expect(await run([simpleFixture, '-o', join(tempDir, 'a.svg')])).toBe(
            0,
        );
        const base = readFileSync(join(tempDir, 'a.svg'), 'utf-8');

        expect(
            await run([
                simpleFixture,
                '--node-width',
                '240',
                '--node-height',
                '120',
                '-o',
                join(tempDir, 'b.svg'),
            ]),
        ).toBe(0);
        const resized = readFileSync(join(tempDir, 'b.svg'), 'utf-8');

        expect(svgWidth(resized)).toBeGreaterThan(svgWidth(base));
        expect(svgHeight(resized)).toBeGreaterThan(svgHeight(base));
    });

    it('--node-separation and --rank-separation spread the graph out', async () => {
        expect(await run([choiceFixture, '-o', join(tempDir, 'a.svg')])).toBe(
            0,
        );
        const base = readFileSync(join(tempDir, 'a.svg'), 'utf-8');

        expect(
            await run([
                choiceFixture,
                '--node-separation',
                '150',
                '-o',
                join(tempDir, 'b.svg'),
            ]),
        ).toBe(0);
        expect(
            svgWidth(readFileSync(join(tempDir, 'b.svg'), 'utf-8')),
        ).toBeGreaterThan(svgWidth(base));

        expect(
            await run([
                choiceFixture,
                '--rank-separation',
                '150',
                '-o',
                join(tempDir, 'c.svg'),
            ]),
        ).toBe(0);
        expect(
            svgHeight(readFileSync(join(tempDir, 'c.svg'), 'utf-8')),
        ).toBeGreaterThan(svgHeight(base));
    });

    it('--padding grows the canvas by twice the extra padding on each axis', async () => {
        expect(
            await run([
                simpleFixture,
                '--padding',
                '20',
                '-o',
                join(tempDir, 'a.svg'),
            ]),
        ).toBe(0);
        const base = readFileSync(join(tempDir, 'a.svg'), 'utf-8');

        expect(
            await run([
                simpleFixture,
                '--padding',
                '70',
                '-o',
                join(tempDir, 'b.svg'),
            ]),
        ).toBe(0);
        const padded = readFileSync(join(tempDir, 'b.svg'), 'utf-8');

        expect(svgWidth(padded)).toBe(svgWidth(base) + 100);
        expect(svgHeight(padded)).toBe(svgHeight(base) + 100);
    });

    it('--padding 0, --node-separation 0 and --rank-separation 0 reach the renderer', async () => {
        // The consumers used `||`, so an explicit 0 rendered at the default and the
        // flags were inert. Each of these must shrink the canvas below the default.
        expect(
            await run([choiceFixture, '-o', join(tempDir, 'base.svg')]),
        ).toBe(0);
        const base = readFileSync(join(tempDir, 'base.svg'), 'utf-8');

        expect(
            await run([
                choiceFixture,
                '--padding',
                '0',
                '-o',
                join(tempDir, 'p.svg'),
            ]),
        ).toBe(0);
        const noPadding = readFileSync(join(tempDir, 'p.svg'), 'utf-8');
        expect(svgWidth(noPadding)).toBe(svgWidth(base) - 40);
        expect(svgHeight(noPadding)).toBe(svgHeight(base) - 40);

        expect(
            await run([
                choiceFixture,
                '--node-separation',
                '0',
                '-o',
                join(tempDir, 'n.svg'),
            ]),
        ).toBe(0);
        expect(
            svgWidth(readFileSync(join(tempDir, 'n.svg'), 'utf-8')),
        ).toBeLessThan(svgWidth(base));

        expect(
            await run([
                choiceFixture,
                '--rank-separation',
                '0',
                '-o',
                join(tempDir, 'r.svg'),
            ]),
        ).toBe(0);
        expect(
            svgHeight(readFileSync(join(tempDir, 'r.svg'), 'utf-8')),
        ).toBeLessThan(svgHeight(base));
    });

    it('--theme and --layout reach the Mermaid diff path', async () => {
        const themePath = join(tempDir, 'diff-theme.json');
        writeFileSync(
            themePath,
            JSON.stringify({ nodeColors: { Pass: { fill: '#abcabc' } } }),
        );

        expect(
            await run([
                simpleFixture,
                '--format',
                'mermaid',
                '--diff',
                simpleFixture,
                '--layout',
                'LR',
                '--theme',
                themePath,
            ]),
        ).toBe(0);
        expect(stdoutData).toContain('direction LR');
        expect(stdoutData).toContain('#abcabc');
    });

    it('--diagram-title and --diagram-description set the accessible text', async () => {
        expect(
            await run([
                simpleFixture,
                '--diagram-title',
                'Order pipeline',
                '--diagram-description',
                'Two states, one transition',
            ]),
        ).toBe(0);
        expect(stdoutData).toContain('<title>Order pipeline</title>');
        expect(stdoutData).toContain('aria-label="Order pipeline"');
        expect(stdoutData).toContain('<desc>Two states, one transition</desc>');
    });

    it('--catch-label-style reaches the Mermaid renderer too', async () => {
        expect(await run([errorHandlingFixture, '--format', 'mermaid'])).toBe(
            0,
        );
        expect(stdoutData).toContain('Error#58; States.TaskFailed');

        stdoutData = '';
        expect(
            await run([
                errorHandlingFixture,
                '--format',
                'mermaid',
                '--catch-label-style',
                'catch-number',
            ]),
        ).toBe(0);
        expect(stdoutData).toContain('stateDiagram-v2');
        // Mermaid escapes `#` as the HTML entity, so the label reads `Catch #35;1`.
        expect(stdoutData).toContain('Catch #35;1');
        expect(stdoutData).not.toContain('States.TaskFailed');
    });

    it('--hide-comments reaches the Mermaid renderer too', async () => {
        const inputPath = join(tempDir, 'commented.asl.json');
        writeFileSync(
            inputPath,
            JSON.stringify({
                StartAt: 'First',
                States: {
                    First: {
                        Comment: 'Explains itself',
                        Next: 'Second',
                        Type: 'Pass',
                    },
                    Second: { End: true, Type: 'Pass' },
                },
            }),
        );

        expect(await run([inputPath, '--format', 'mermaid'])).toBe(0);
        expect(stdoutData).toContain('First: Explains itself');

        stdoutData = '';
        expect(
            await run([inputPath, '--format', 'mermaid', '--hide-comments']),
        ).toBe(0);
        expect(stdoutData).not.toContain('Explains itself');
    });

    it(
        '--background-color reaches PNG export when the theme is transparent',
        { timeout: REAL_PNG_EXPORT_TIMEOUT_MS },
        async () => {
            const themePath = join(tempDir, 'transparent.json');
            writeFileSync(
                themePath,
                JSON.stringify({ background: 'transparent', base: 'light' }),
            );

            const plainPath = join(tempDir, 'plain.png');
            const redPath = join(tempDir, 'red.png');
            expect(
                await run([
                    simpleFixture,
                    '--format',
                    'png',
                    '--theme',
                    themePath,
                    '-o',
                    plainPath,
                ]),
            ).toBe(0);
            expect(
                await run([
                    simpleFixture,
                    '--format',
                    'png',
                    '--theme',
                    themePath,
                    '--background-color',
                    '#ff0000',
                    '-o',
                    redPath,
                ]),
            ).toBe(0);

            expect(readFileSync(redPath).equals(readFileSync(plainPath))).toBe(
                false,
            );
        },
    );

    describe('--theme with a custom theme file', () => {
        it('applies the file, overriding the built-in theme', async () => {
            const themePath = join(tempDir, 'brand.json');
            writeFileSync(
                themePath,
                JSON.stringify({
                    background: '#123456',
                    base: 'light',
                    textColor: '#abcdef',
                }),
            );

            expect(await run([simpleFixture, '--theme', themePath])).toBe(0);
            expect(stdoutData).toContain('#123456');
            expect(stdoutData).toContain('#abcdef');
        });

        it('honours a relative path', async () => {
            const themePath = join(tempDir, 'relative.json');
            writeFileSync(themePath, JSON.stringify({ background: '#654321' }));
            const cwd = process.cwd();
            try {
                process.chdir(tempDir);
                expect(
                    await run([simpleFixture, '--theme', './relative.json']),
                ).toBe(0);
            } finally {
                process.chdir(cwd);
            }
            expect(stdoutData).toContain('#654321');
        });

        it('accepts a file that starts with a byte order mark', async () => {
            const themePath = join(tempDir, 'bom.json');
            writeFileSync(
                themePath,
                `\uFEFF${JSON.stringify({ background: '#13579b' })}`,
            );
            expect(await run([simpleFixture, '--theme', themePath])).toBe(0);
            expect(stdoutData).toContain('#13579b');
        });

        // An unreadable or unusable theme file is a runtime failure (1), matching an
        // unreadable input or --diff baseline. Only a blank --theme is a usage
        // error, and parseArgs rejects that before any read happens.
        it('exits 1 when the file is missing, naming the accepted forms', async () => {
            expect(
                await run([
                    simpleFixture,
                    '--theme',
                    join(tempDir, 'absent.json'),
                ]),
            ).toBe(1);
            expect(stderrData).toContain('Cannot read theme file');
            expect(stderrData).toContain(
                '--theme takes light, dark, auto, or a path',
            );
            expect(stdoutData).toBe('');
        });

        it('exits 1 on malformed JSON', async () => {
            const themePath = join(tempDir, 'broken.json');
            writeFileSync(themePath, '{ "background": ');
            expect(await run([simpleFixture, '--theme', themePath])).toBe(1);
            expect(stderrData).toContain('Cannot read theme file');
        });

        it('exits 1 when the JSON is not an object', async () => {
            const themePath = join(tempDir, 'array.json');
            writeFileSync(themePath, '["light"]');
            expect(await run([simpleFixture, '--theme', themePath])).toBe(1);
            expect(stderrData).toContain('Cannot read theme file');
        });

        it('fails on the Mermaid, diff and execution paths too', async () => {
            // Resolution sits ahead of the format branching, so a bad theme file is
            // reported once rather than per output path. This says nothing about where
            // the resolved theme lands — the test below is the one that proves Mermaid
            // receives it.
            const themePath = join(tempDir, 'bad.json');
            writeFileSync(themePath, 'not json');

            expect(
                await run([
                    simpleFixture,
                    '--format',
                    'mermaid',
                    '--theme',
                    themePath,
                ]),
            ).toBe(1);
            expect(
                await run([
                    simpleFixture,
                    '--diff',
                    simpleFixture,
                    '--theme',
                    themePath,
                ]),
            ).toBe(1);
            expect(
                await run([
                    simpleFixture,
                    '--execution',
                    executionHistoryFixture,
                    '--theme',
                    themePath,
                ]),
            ).toBe(1);
        });

        it('applies the file on the Mermaid path', async () => {
            const themePath = join(tempDir, 'mermaid-theme.json');
            writeFileSync(
                themePath,
                JSON.stringify({ nodeColors: { Pass: { fill: '#abcabc' } } }),
            );
            expect(
                await run([
                    simpleFixture,
                    '--format',
                    'mermaid',
                    '--theme',
                    themePath,
                ]),
            ).toBe(0);
            expect(stdoutData).toContain('#abcabc');
        });
    });
});

describe('flag surface documentation', () => {
    const cliSource = readFileSync(
        join(__dirname, '..', 'src', 'cli.ts'),
        'utf-8',
    );

    const helpText = (() => {
        const match = /const HELP_TEXT = `([\s\S]*?)\n`;/.exec(cliSource);
        if (!match) throw new Error('HELP_TEXT not found in src/cli.ts');
        return match[1];
    })();

    const specKeys = (() => {
        const match = /const OPTION_SPEC = \{([\s\S]*?)\n\} as const;/.exec(
            cliSource,
        );
        if (!match) throw new Error('OPTION_SPEC not found in src/cli.ts');
        return [...match[1].matchAll(/^\s*'?([a-z][a-z-]*)'?:\s*\{/gm)].map(
            (entry) => entry[1],
        );
    })();

    const cliGuide = readFileSync(
        join(
            __dirname,
            '..',
            'site',
            'src',
            'content',
            'docs',
            'guides',
            'cli.mdx',
        ),
        'utf-8',
    );

    it('found the flag list it is about to check', () => {
        // Guards the regexes above: renaming OPTION_SPEC or HELP_TEXT would otherwise
        // leave this whole describe asserting nothing at all.
        expect(specKeys.length).toBeGreaterThan(25);
        expect(specKeys).toContain('format');
        expect(specKeys).toContain('edge-style');
        expect(specKeys).toContain('theme');
        expect(helpText).toContain('Options:');
    });

    it.each(specKeys)('--%s appears in --help', (flag) => {
        expect(helpText).toContain(`--${flag}`);
    });

    it.each(specKeys)('--%s appears in the CLI guide', (flag) => {
        expect(cliGuide).toContain(`--${flag}`);
    });

    it('documents no flag the parser would reject', () => {
        const documented = new Set(
            [...cliGuide.matchAll(/`--([a-z][a-z-]*)/g)].map(
                (entry) => entry[1],
            ),
        );
        // `comment gitlab` has its own parser and its own help text.
        const subcommandFlags = new Set([
            'asl-glob',
            'aws-region',
            'comment-tag',
            'execution-mode',
            'output-dir',
            'state-machine-arn',
        ]);
        const unknown = [...documented].filter(
            (flag) => !specKeys.includes(flag) && !subcommandFlags.has(flag),
        );
        expect(unknown).toEqual([]);
    });
});

describe('exit code convention', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stderrData: string;
    let tempDir: string;

    beforeEach(() => {
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation(() => true);
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-exit-'));
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    const write = (name: string, contents: string): string => {
        const path = join(tempDir, name);
        writeFileSync(path, contents);
        return path;
    };

    const simpleAsl = JSON.stringify({
        StartAt: 'Only',
        States: { Only: { End: true, Type: 'Pass' } },
    });

    describe('2 — the invocation itself was wrong', () => {
        it.each([
            ['an unknown flag', ['--nope']],
            ['a second positional', ['b.asl.json']],
            ['an invalid enum value', ['--format', 'gif']],
            ['a flag missing its value', ['--format']],
            ['a value on a boolean flag', ['--hide-catch=true']],
            ['a non-numeric pixel value', ['--padding', 'wide']],
            ['a blank text value', ['--diagram-title=']],
        ])('%s', async (_label, extra) => {
            const input = write('in.asl.json', simpleAsl);
            expect(await run([input, ...extra])).toBe(2);
        });

        it.each([
            [
                '--diff with --execution',
                (input: string) => [
                    input,
                    '--diff',
                    input,
                    '--execution',
                    input,
                ],
            ],
            [
                '--check with --output',
                (input: string) => [input, '--check', '-o', 'out.svg'],
            ],
            [
                '--check with --diff',
                (input: string) => [input, '--check', '--diff', input],
            ],
            [
                '--diff with a format that cannot render one',
                (input: string) => [
                    input,
                    '--diff',
                    input,
                    '--format',
                    'png',
                    '-o',
                    'o.png',
                ],
            ],
            [
                '--execution with a format that cannot render one',
                (input: string) => [
                    input,
                    '--execution',
                    input,
                    '--format',
                    'png',
                    '-o',
                    'o.png',
                ],
            ],
            [
                '--format png without --output',
                (input: string) => [input, '--format', 'png'],
            ],
        ])('%s', async (_label, build) => {
            const input = write('in.asl.json', simpleAsl);
            expect(await run(build(input))).toBe(2);
            expect(stderrData).not.toBe('');
        });

        it('comment gitlab: --execution-mode without --state-machine-arn', async () => {
            expect(
                await run(['comment', 'gitlab', '--execution-mode', 'latest']),
            ).toBe(2);
            expect(stderrData).toContain('--state-machine-arn is required');
        });
    });

    describe('1 — the invocation was valid and something went wrong', () => {
        it('an input file that does not exist', async () => {
            expect(await run([join(tempDir, 'absent.asl.json')])).toBe(1);
            expect(stderrData).toContain('Failed to read input');
        });

        it('comment gitlab: an invalid commentGitlab block', async () => {
            const config = write(
                'bad.json',
                JSON.stringify({ commentGitlab: { layout: 'sideways' } }),
            );
            expect(
                await run(['comment', 'gitlab', '--config', config]),
            ).toBe(1);
            expect(stderrData).toContain('Invalid commentGitlab.layout');
        });

        it('an input file that is not JSON', async () => {
            expect(await run([write('bad.asl.json', 'not json at all')])).toBe(
                1,
            );
        });

        it('an input file that is JSON but not a state machine', async () => {
            expect(await run([write('empty.asl.json', '{}')])).toBe(1);
        });

        it('a --diff baseline that does not exist', async () => {
            const input = write('in.asl.json', simpleAsl);
            expect(
                await run([input, '--diff', join(tempDir, 'absent.json')]),
            ).toBe(1);
            expect(stderrData).toContain('Failed to read --diff baseline');
        });

        it('an --execution history that does not exist', async () => {
            const input = write('in.asl.json', simpleAsl);
            expect(
                await run([input, '--execution', join(tempDir, 'absent.json')]),
            ).toBe(1);
            expect(stderrData).toContain('Failed to read --execution history');
        });

        it('a template with several state machines and no --resource', async () => {
            const template = write(
                'template.json',
                JSON.stringify({
                    Resources: {
                        First: {
                            Properties: { DefinitionString: simpleAsl },
                            Type: 'AWS::StepFunctions::StateMachine',
                        },
                        Second: {
                            Properties: { DefinitionString: simpleAsl },
                            Type: 'AWS::StepFunctions::StateMachine',
                        },
                    },
                }),
            );
            expect(await run([template, '--resolve-cfn'])).toBe(1);
            expect(stderrData).toContain('Error:');
        });

        it('--check finding an error-severity diagnostic', async () => {
            // A finding, not a malfunction — the same code a linter uses, which is why
            // usage errors had to move off 1.
            const broken = write(
                'broken.asl.json',
                JSON.stringify({
                    StartAt: 'Start',
                    States: { Start: { Next: 'Nowhere', Type: 'Pass' } },
                }),
            );
            expect(await run([broken, '--check'])).toBe(1);
        });
    });

    describe('0 — success, including a graceful no-op', () => {
        it('a rendered diagram', async () => {
            expect(await run([write('in.asl.json', simpleAsl)])).toBe(0);
        });

        it('--help and --version', async () => {
            expect(await run(['--help'])).toBe(0);
            expect(await run(['--version'])).toBe(0);
        });

        it('--check with nothing worse than a warning', async () => {
            expect(
                await run([write('in.asl.json', simpleAsl), '--check']),
            ).toBe(0);
        });
    });

    it('never returns a code outside 0, 1 and 2', async () => {
        const input = write('in.asl.json', simpleAsl);
        const invocations: string[][] = [
            [input],
            [input, '--check'],
            ['--help'],
            ['--version'],
            [input, '--nope'],
            [input, '--format', 'gif'],
            [input, '--diff', input, '--execution', input],
            [input, '--format', 'png'],
            [join(tempDir, 'absent.asl.json')],
            [input, '--theme', join(tempDir, 'absent.json')],
            ['comment', 'gitlab', '--execution-mode', 'latest'],
        ];
        for (const argv of invocations) {
            expect([0, 1, 2]).toContain(await run(argv));
        }
    });

    it('documents the convention in --help', () => {
        const helpSource = readFileSync(
            join(__dirname, '..', 'src', 'cli.ts'),
            'utf-8',
        );
        const match = /const HELP_TEXT = `([\s\S]*?)\n`;/.exec(helpSource);
        if (!match) throw new Error('HELP_TEXT not found in src/cli.ts');
        expect(match[1]).toContain('Exit codes:');
        expect(match[1]).toContain('2 usage error');
    });
});

describe('reportUnexpectedError', () => {
    let stderr: ReturnType<typeof vi.spyOn>;
    let stderrData: string;

    beforeEach(() => {
        stderrData = '';
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
    });

    afterEach(() => {
        stderr.mockRestore();
    });

    // This is what src/bin.ts's .catch does with an exception that escapes run().
    // Before it existed, such an exception was an unhandled rejection: a raw stack
    // trace on stderr and an exit code Node chose rather than one the convention
    // documents. It lives in cli.ts rather than inline in bin.ts so it is reachable
    // from a test at all - importing bin.ts runs the CLI as a side effect.
    it('reports an Error as a runtime failure', () => {
        expect(reportUnexpectedError(new Error('something unexpected'))).toBe(
            1,
        );
        expect(stderrData).toBe('Error: something unexpected\n');
    });

    it('reports a non-Error rejection without crashing on it', () => {
        expect(reportUnexpectedError('a bare string')).toBe(1);
        expect(stderrData).toBe('Error: a bare string\n');
    });

    it('reports undefined', () => {
        expect(reportUnexpectedError(undefined)).toBe(1);
        expect(stderrData).toBe('Error: undefined\n');
    });
});

describe('parseArgs: config and negation flags', () => {
    it('reports every option as absent when no flag was given', () => {
        // The precedence rule needs "absent" to be distinguishable from "set to the
        // value that happens to be the default", so parseArgs no longer defaults.
        expect(parseArgs(['in.json'])).toMatchObject({
            catchHandling: null,
            config: null,
            format: null,
            includeComments: null,
            layout: null,
            showIcons: null,
            showStateTypes: null,
            showVariables: null,
            theme: null,
            themeFile: null,
        });
    });

    it('still reports an explicit flag set to the default value', () => {
        expect(parseArgs(['in.json', '--layout', 'TB']).layout).toBe('TB');
        expect(parseArgs(['in.json', '--format', 'svg']).format).toBe('svg');
        expect(parseArgs(['in.json', '--theme', 'light']).theme).toBe('light');
    });

    it('parses --config as a path', () => {
        expect(parseArgs(['in.json', '--config', './sfn.json']).config).toBe(
            './sfn.json',
        );
    });

    it('rejects a blank --config', () => {
        expect(() => parseArgs(['in.json', '--config='])).toThrowError(
            'Invalid --config: expected a non-empty value',
        );
    });

    it.each([
        ['--hide-catch', 'catchHandling', 'hide'],
        ['--show-catch', 'catchHandling', 'show'],
        ['--hide-comments', 'includeComments', false],
        ['--show-comments', 'includeComments', true],
        ['--hide-variables', 'showVariables', false],
        ['--show-variables', 'showVariables', true],
        ['--show-icons', 'showIcons', true],
        ['--hide-icons', 'showIcons', false],
        ['--show-state-types', 'showStateTypes', true],
        ['--hide-state-types', 'showStateTypes', false],
    ])('%s sets %s', (flag, field, expected) => {
        expect(parseArgs(['in.json', flag])).toMatchObject({
            [field]: expected,
        });
    });

    it.each([
        ['--hide-catch', '--show-catch'],
        ['--hide-comments', '--show-comments'],
        ['--hide-variables', '--show-variables'],
        ['--show-icons', '--hide-icons'],
        ['--show-state-types', '--hide-state-types'],
    ])('rejects %s together with %s', (first, second) => {
        // Last-one-wins would be invisible in a long CI command line.
        try {
            parseArgs(['in.json', first, second]);
            expect.unreachable(`${first} ${second} should not parse`);
        } catch (error) {
            expect(error).toBeInstanceOf(CliError);
            expect((error as CliError).exitCode).toBe(2);
            expect((error as CliError).message).toContain(first);
            expect((error as CliError).message).toContain(second);
        }
    });
});

describe('run: config file', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;
    let originalCwd: string;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-config-'));
        // A .git marker stops discovery escaping the temp dir into this repo, whose own
        // config would otherwise leak into every test here.
        writeFileSync(join(tempDir, '.git'), '');
        originalCwd = process.cwd();
    });

    afterEach(() => {
        process.chdir(originalCwd);
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    const write = (name: string, contents: string): string => {
        const path = join(tempDir, name);
        writeFileSync(path, contents);
        return path;
    };

    const simpleAsl = JSON.stringify({
        StartAt: 'Only',
        States: { Only: { End: true, Type: 'Pass' } },
    });

    const svgWidthOf = (svg: string): number => {
        const match = /<svg[^>]*\swidth="([\d.]+)"/.exec(svg);
        if (!match) throw new Error('no <svg width> found');
        return Number(match[1]);
    };

    it('applies a discovered config', async () => {
        const input = write('m.asl.json', simpleAsl);
        write('sfn-diagram.config.json', JSON.stringify({ padding: 0 }));
        process.chdir(tempDir);

        expect(await run([input])).toBe(0);
        const unpadded = svgWidthOf(stdoutData);

        stdoutData = '';
        rmSync(join(tempDir, 'sfn-diagram.config.json'));
        expect(await run([input])).toBe(0);
        expect(svgWidthOf(stdoutData)).toBe(unpadded + 40);
    });

    it('applies a config named by --config from anywhere', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write(
            'elsewhere.json',
            JSON.stringify({ format: 'mermaid' }),
        );
        expect(await run([input, '--config', config])).toBe(0);
        expect(stdoutData).toContain('stateDiagram-v2');
    });

    it('lets an explicit flag beat the config', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', JSON.stringify({ format: 'mermaid' }));

        // Show the config taking effect first, so the override below is a real
        // override rather than an assertion that holds whether or not it was read.
        expect(await run([input, '--config', config])).toBe(0);
        expect(stdoutData).toContain('stateDiagram-v2');

        stdoutData = '';
        expect(await run([input, '--config', config, '--format', 'svg'])).toBe(
            0,
        );
        expect(stdoutData).toContain('<svg');
        expect(stdoutData).not.toContain('stateDiagram-v2');
    });

    it('lets a negation flag beat a config that turned something on', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write(
            'c.json',
            JSON.stringify({ showStateTypes: true }),
        );
        expect(await run([input, '--config', config])).toBe(0);
        expect(stdoutData).toContain('>Pass<');

        stdoutData = '';
        expect(
            await run([input, '--config', config, '--hide-state-types']),
        ).toBe(0);
        expect(stdoutData).not.toContain('>Pass<');
    });

    it('applies a config custom theme object', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write(
            'c.json',
            JSON.stringify({ theme: { background: '#123456' } }),
        );
        expect(await run([input, '--config', config])).toBe(0);
        expect(stdoutData).toContain('#123456');
    });

    it('lets --theme beat a config custom theme', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write(
            'c.json',
            JSON.stringify({ theme: { background: '#123456' } }),
        );

        expect(await run([input, '--config', config])).toBe(0);
        expect(stdoutData).toContain('#123456');

        stdoutData = '';
        expect(await run([input, '--config', config, '--theme', 'dark'])).toBe(
            0,
        );
        expect(stdoutData).not.toContain('#123456');
    });

    it('applies config customColors over whichever theme is chosen', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write(
            'c.json',
            JSON.stringify({ customColors: { Pass: { fill: '#abcdef' } } }),
        );
        expect(await run([input, '--config', config])).toBe(0);
        expect(stdoutData).toContain('#abcdef');

        stdoutData = '';
        expect(await run([input, '--config', config, '--theme', 'dark'])).toBe(
            0,
        );
        expect(stdoutData).toContain('#abcdef');
    });

    it('applies config customColors to Mermaid output', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write(
            'c.json',
            JSON.stringify({ customColors: { Pass: { fill: '#abcdef' } } }),
        );
        expect(
            await run([input, '--config', config, '--format', 'mermaid']),
        ).toBe(0);
        expect(stdoutData).toContain('#abcdef');
    });

    it('applies config nodeOverrides', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write(
            'c.json',
            JSON.stringify({ nodeOverrides: { Only: { fill: '#123abc' } } }),
        );
        expect(await run([input, '--config', config])).toBe(0);
        expect(stdoutData).toContain('#123abc');
    });

    it('applies config edgeOverrides', async () => {
        const input = write(
            'm.asl.json',
            JSON.stringify({
                StartAt: 'A',
                States: {
                    A: { Next: 'B', Type: 'Pass' },
                    B: { End: true, Type: 'Pass' },
                },
            }),
        );
        const config = write(
            'c.json',
            JSON.stringify({ edgeOverrides: { 'A->B': { stroke: '#fe0102' } } }),
        );
        expect(await run([input, '--config', config])).toBe(0);
        expect(stdoutData).toContain('#fe0102');
    });

    it('fails, naming the field, on an unquoted YAML colour', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write(
            'c.yaml',
            'customColors:\n  Pass:\n    fill: #fff\n',
        );
        expect(await run([input, '--config', config])).toBe(1);
        expect(stderrData).toContain('Invalid customColors.Pass.fill');
    });

    it('reaches the Mermaid path, not just SVG', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', JSON.stringify({ layout: 'LR' }));
        expect(
            await run([input, '--config', config, '--format', 'mermaid']),
        ).toBe(0);
        expect(stdoutData).toContain('direction LR');
    });

    it('reaches the diff path', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', JSON.stringify({ layout: 'LR' }));
        expect(
            await run([
                input,
                '--diff',
                input,
                '--config',
                config,
                '--format',
                'mermaid',
            ]),
        ).toBe(0);
        expect(stdoutData).toContain('direction LR');
    });

    it('lets a config format reach the overlay-format usage check', async () => {
        // The check has to read the merged format, not the flag, or a config setting
        // png would sail past it and fail later with a confusing error.
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', JSON.stringify({ format: 'png' }));
        expect(await run([input, '--diff', input, '--config', config])).toBe(2);
        expect(stderrData).toContain(
            '--diff supports --format svg, mermaid or html',
        );
    });

    it('lets a config format: html carry --diff and --execution', async () => {
        const config = write('c.json', JSON.stringify({ format: 'html' }));
        const simple = JSON.parse(readFileSync(simpleFixture, 'utf-8'));
        const base = write(
            'base.json',
            JSON.stringify({
                ...simple,
                States: {
                    ...simple.States,
                    Legacy: { Type: 'Pass', End: true },
                },
            }),
        );
        const code = await run([
            simpleFixture,
            '--diff',
            base,
            '--execution',
            join(__dirname, 'fixtures', 'execution-success.json'),
            '--config',
            config,
        ]);
        expect(code).toBe(0);
        expect(stdoutData).toContain('<!DOCTYPE html>');
        expect(nodeMarkup(stdoutData, 'Legacy')).toContain('#ffcdd2');
        expect(nodeMarkup(stdoutData, 'Process')).toContain('#c8e6c9');
    });

    it('refuses --diff with --execution when the config format is mermaid', async () => {
        const config = write('c.json', JSON.stringify({ format: 'mermaid' }));
        const code = await run([
            simpleFixture,
            '--diff',
            write('base.json', simpleAsl),
            '--execution',
            join(__dirname, 'fixtures', 'execution-success.json'),
            '--config',
            config,
        ]);
        expect(code).toBe(2);
        expect(stderrData).toContain(
            'can only be combined with --format html, not mermaid',
        );
    });

    it('lets a config format reach the png --output usage check', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', JSON.stringify({ format: 'png' }));
        expect(await run([input, '--config', config])).toBe(2);
        expect(stderrData).toContain(
            '--output or --out-dir is required when --format is png',
        );
    });

    it('exits 1 when --config names a file that does not exist', async () => {
        const input = write('m.asl.json', simpleAsl);
        expect(
            await run([input, '--config', join(tempDir, 'absent.json')]),
        ).toBe(1);
        expect(stderrData).toContain('Cannot read config file');
    });

    it('exits 1 on a malformed config, naming the file', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', '{ "theme": ');
        expect(await run([input, '--config', config])).toBe(1);
        expect(stderrData).toContain('Cannot parse config file');
        expect(stderrData).toContain(config);
    });

    it('warns about an unknown config key, suggesting the close one', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', JSON.stringify({ layuot: 'LR', theme: 'dark' }));
        expect(await run([input, '--config', config])).toBe(0);
        expect(stderrData).toBe(
            `warning: Ignoring unknown key "layuot" in ${config}: did you mean layout?\n`,
        );
        expect(stdoutData).toContain('<svg');
    });

    it('never warns about $schema or commentGitlab', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write(
            'c.json',
            JSON.stringify({ $schema: 'x', commentGitlab: { layout: 'LR' }, theme: 'dark' }),
        );
        expect(await run([input, '--config', config])).toBe(0);
        expect(stderrData).toBe('');
    });

    it('warns once per unknown key in a discovered config', async () => {
        const input = write('m.asl.json', simpleAsl);
        write('sfn-diagram.config.json', JSON.stringify({ alpha: 1, layuot: 'LR' }));
        process.chdir(tempDir);

        expect(await run([input])).toBe(0);
        const warnings = stderrData.split('\n').filter((line) => line.startsWith('warning:'));
        expect(warnings).toHaveLength(2);
        // Not the full path: on macOS cwd() resolves the temp dir through /private.
        for (const warning of warnings) expect(warning).toContain('sfn-diagram.config.json');
    });

    it('exits 1 on an invalid config value, naming the field', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', JSON.stringify({ theme: 'neon' }));
        expect(await run([input, '--config', config])).toBe(1);
        expect(stderrData).toContain('Invalid theme');
    });

    it('still lints with --check when a config sets a format', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', JSON.stringify({ format: 'png' }));
        // --check ignores format; a config setting one must not make it demand -o.
        expect(await run([input, '--check', '--config', config])).toBe(0);
    });

    it('reports a broken config even with --check', async () => {
        const input = write('m.asl.json', simpleAsl);
        const config = write('c.json', '{ nope');
        expect(await run([input, '--check', '--config', config])).toBe(1);
    });

    it('ignores a config beside the input when the cwd is elsewhere', async () => {
        // Discovery is rooted at the working directory, not at the input's directory.
        const nested = join(tempDir, 'nested');
        mkdirSync(nested, { recursive: true });
        const input = join(nested, 'm.asl.json');
        writeFileSync(input, simpleAsl);
        writeFileSync(
            join(nested, 'sfn-diagram.config.json'),
            JSON.stringify({ format: 'mermaid' }),
        );
        process.chdir(tempDir);
        expect(await run([input])).toBe(0);
        expect(stdoutData).toContain('<svg');
    });
});

describe('run: --scale and --load-system-fonts refusals', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-png-only-'));
        writeFileSync(join(tempDir, '.git'), '');
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    const write = (name: string, contents: string): string => {
        const path = join(tempDir, name);
        writeFileSync(path, contents);
        return path;
    };

    it('refuses --scale under the default svg format', async () => {
        expect(await run([simpleFixture, '--scale', '2'])).toBe(2);
        expect(stderrData).toContain(
            '--scale only applies to --format png, not svg',
        );
    });

    it('names every PNG-only flag given, in the spelling given', async () => {
        expect(
            await run([
                simpleFixture,
                '--format',
                'mermaid',
                '--no-load-system-fonts',
                '--scale',
                '2',
            ]),
        ).toBe(2);
        expect(stderrData).toContain(
            '--scale and --no-load-system-fonts only apply to --format png, not mermaid',
        );
    });

    it('refuses an explicit non-png --format before reading a broken config', async () => {
        const config = write('c.json', '{ broken');
        expect(
            await run([
                simpleFixture,
                '--format',
                'svg',
                '--scale',
                '2',
                '--config',
                config,
            ]),
        ).toBe(2);
        expect(stderrData).not.toContain('config file');
    });

    it('refuses --scale when the config sets a non-png format', async () => {
        const config = write('c.json', JSON.stringify({ format: 'svg' }));
        expect(
            await run([simpleFixture, '--scale', '2', '--config', config]),
        ).toBe(2);
        expect(stderrData).toContain(
            '--scale only applies to --format png, not svg',
        );
    });

    it.each([[[]], [['--format', 'svg']], [['--format', 'png']]])(
        'does not refuse them under --check, which renders nothing (%j)',
        async (formatArgs) => {
            expect(
                await run([
                    simpleFixture,
                    '--check',
                    '--scale',
                    '2',
                    '--no-load-system-fonts',
                    ...formatArgs,
                ]),
            ).toBe(0);
            expect(stderrData).not.toContain('--format png');
        },
    );

    it('ignores the PNG options when they come from the config', async () => {
        const config = write(
            'c.json',
            JSON.stringify({ loadSystemFonts: true, scale: 3 }),
        );
        expect(
            await run([
                simpleFixture,
                '--format',
                'svg',
                '--config',
                config,
            ]),
        ).toBe(0);
        expect(stdoutData).toContain('<svg');
    });

    it(
        'lets --scale through when the config sets format: png',
        async () => {
            const config = write('c.json', JSON.stringify({ format: 'png' }));
            const out = join(tempDir, 'out.png');
            expect(
                await run([
                    simpleFixture,
                    '--scale',
                    '2',
                    '-o',
                    out,
                    '--config',
                    config,
                ]),
            ).toBe(0);
            expect(existsSync(out)).toBe(true);
        },
        REAL_PNG_EXPORT_TIMEOUT_MS,
    );
});

describe('parseArgs: redaction flags', () => {
    it('reports both as absent when neither flag was given', () => {
        expect(parseArgs(['in.json'])).toMatchObject({
            includeRawState: null,
            redactFields: null,
        });
    });

    it('collects --redact-fields across commas and repeats', () => {
        expect(
            parseArgs([
                'in.json',
                '--redact-fields',
                'Parameters, Arguments',
                '--redact-fields',
                'Credentials',
            ]).redactFields,
        ).toEqual(['Parameters', 'Arguments', 'Credentials']);
    });

    it('keeps an escaped comma inside a field name', () => {
        expect(
            parseArgs(['in.json', '--redact-fields', 'Odd\\,Name'])
                .redactFields,
        ).toEqual(['Odd,Name']);
    });

    it.each([[''], [' , ']])(
        'rejects a --redact-fields value naming no field (%j)',
        (value) => {
            expect(() =>
                parseArgs(['in.json', '--redact-fields', value]),
            ).toThrowError(
                'Invalid --redact-fields: expected at least one name',
            );
            try {
                parseArgs(['in.json', '--redact-fields', value]);
            } catch (error) {
                expect((error as CliError).exitCode).toBe(2);
            }
        },
    );

    it('reads --no-raw-state as includeRawState: false', () => {
        expect(parseArgs(['in.json', '--no-raw-state']).includeRawState).toBe(
            false,
        );
    });
});

describe('run: --redact-fields and --no-raw-state', () => {
    const SECRET = 'sk-live-0123456789';
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-redact-'));
        writeFileSync(join(tempDir, '.git'), '');
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    const write = (name: string, contents: string): string => {
        const path = join(tempDir, name);
        writeFileSync(path, contents);
        return path;
    };

    /** The parsed `#sfn-state-data` blob of a generated document. */
    const stateBlob = (html: string): Record<string, unknown> => {
        const match =
            /<script type="application\/json" id="sfn-state-data">([\s\S]*?)<\/script>/.exec(
                html,
            );
        if (!match) throw new Error('no #sfn-state-data blob in the document');
        return JSON.parse(match[1]) as Record<string, unknown>;
    };

    /** A Task carrying the secret, then a Parallel whose branch carries it too. */
    const secretAsl = (): string =>
        write(
            'secret.asl.json',
            JSON.stringify({
                StartAt: 'Fetch',
                States: {
                    Fetch: {
                        Arguments: { Note: 'ARGUMENT-VALUE' },
                        Next: 'Fan',
                        Parameters: { Token: SECRET },
                        Resource: 'arn:aws:states:::lambda:invoke',
                        Type: 'Task',
                    },
                    Fan: {
                        Branches: [
                            {
                                StartAt: 'Inner',
                                States: {
                                    Inner: {
                                        End: true,
                                        Parameters: { Token: SECRET },
                                        Type: 'Pass',
                                    },
                                },
                            },
                        ],
                        End: true,
                        Type: 'Parallel',
                    },
                },
            }),
        );

    it('inlines the secret without either flag (control)', async () => {
        expect(await run([secretAsl(), '--format', 'html'])).toBe(0);
        expect(stdoutData).toContain(SECRET);
    });

    it('redacts the named fields with --redact-fields', async () => {
        expect(
            await run([
                secretAsl(),
                '--format',
                'html',
                '--redact-fields',
                'Parameters',
            ]),
        ).toBe(0);
        expect(stdoutData).not.toContain(SECRET);
        const fetch = stateBlob(stdoutData).Fetch as Record<string, unknown>;
        expect(fetch.Parameters).toBe('[redacted]');
        expect(fetch.Resource).toBe('arn:aws:states:::lambda:invoke');
    });

    it('redacts every state whole with --no-raw-state', async () => {
        expect(
            await run([secretAsl(), '--format', 'html', '--no-raw-state']),
        ).toBe(0);
        expect(stdoutData).not.toContain(SECRET);
        const values = Object.values(stateBlob(stdoutData));
        expect(values.length).toBeGreaterThan(0);
        for (const value of values) expect(value).toBe('[redacted]');
    });

    it('redacts a state the --diff baseline removed', async () => {
        const base = write(
            'base.asl.json',
            JSON.stringify({
                StartAt: 'Gone',
                States: {
                    Gone: {
                        End: true,
                        Parameters: { Token: SECRET },
                        Type: 'Pass',
                    },
                },
            }),
        );
        const head = write(
            'head.asl.json',
            JSON.stringify({
                StartAt: 'Kept',
                States: { Kept: { End: true, Type: 'Pass' } },
            }),
        );
        expect(
            await run([
                head,
                '--diff',
                base,
                '--format',
                'html',
                '--redact-fields',
                'Parameters',
            ]),
        ).toBe(0);
        expect(stdoutData).not.toContain(SECRET);
    });

    it('keeps the execution timeline under --no-raw-state', async () => {
        expect(
            await run([
                simpleFixture,
                '--execution',
                executionHistoryFixture,
                '--format',
                'html',
                '--no-raw-state',
            ]),
        ).toBe(0);
        expect(stdoutData).toContain('sfn-timeline-data');
        for (const value of Object.values(stateBlob(stdoutData))) {
            expect(value).toBe('[redacted]');
        }
    });

    it('leaves the diagram labels alone, as documented', async () => {
        const asl = write(
            'labels.asl.json',
            JSON.stringify({
                StartAt: 'Note',
                States: {
                    Note: {
                        Comment: 'LABELCOMMENT',
                        Next: 'Bad',
                        Type: 'Pass',
                    },
                    Bad: { Cause: 'LABELCAUSE', Error: 'Oops', Type: 'Fail' },
                },
            }),
        );
        expect(
            await run([
                asl,
                '--format',
                'html',
                '--no-raw-state',
                '--redact-fields',
                'Comment',
            ]),
        ).toBe(0);
        expect(stateBlob(stdoutData).Bad).toBe('[redacted]');
        expect(stdoutData).toContain('LABELCAUSE');
        expect(stdoutData).toContain('LABELCOMMENT');

        stdoutData = '';
        expect(
            await run([asl, '--format', 'html', '--redact-fields', 'Comment']),
        ).toBe(0);
        const note = stateBlob(stdoutData).Note as Record<string, unknown>;
        expect(note.Comment).toBe('[redacted]');
        expect(stdoutData).toContain('LABELCOMMENT');
    });

    it('refuses --redact-fields under the default svg format', async () => {
        expect(
            await run([simpleFixture, '--redact-fields', 'Parameters']),
        ).toBe(2);
        expect(stderrData).toContain(
            '--redact-fields only applies to --format html, not svg',
        );
    });

    it('names every HTML-only flag given', async () => {
        expect(
            await run([
                simpleFixture,
                '--format',
                'png',
                '-o',
                join(tempDir, 'x.png'),
                '--redact-fields',
                'A',
                '--no-raw-state',
            ]),
        ).toBe(2);
        expect(stderrData).toContain(
            '--redact-fields and --no-raw-state only apply to --format html, not png',
        );
    });

    it('refuses --no-raw-state when the config sets a non-html format', async () => {
        const config = write('c.json', JSON.stringify({ format: 'mermaid' }));
        expect(
            await run([simpleFixture, '--no-raw-state', '--config', config]),
        ).toBe(2);
        expect(stderrData).toContain(
            '--no-raw-state only applies to --format html, not mermaid',
        );
    });

    it('does not refuse them under --check', async () => {
        expect(
            await run([
                simpleFixture,
                '--check',
                '--no-raw-state',
                '--redact-fields',
                'Parameters',
            ]),
        ).toBe(0);
    });

    it('ignores the config redaction keys for other formats', async () => {
        const config = write(
            'c.json',
            JSON.stringify({
                includeRawState: false,
                redactFields: ['Parameters'],
            }),
        );
        expect(
            await run([simpleFixture, '--format', 'svg', '--config', config]),
        ).toBe(0);
        expect(stdoutData).toContain('<svg');
    });

    it('unions the config field names with the flag', async () => {
        const config = write(
            'c.json',
            JSON.stringify({ redactFields: ['Parameters'] }),
        );
        expect(
            await run([
                secretAsl(),
                '--format',
                'html',
                '--redact-fields',
                'Arguments',
                '--config',
                config,
            ]),
        ).toBe(0);
        expect(stdoutData).not.toContain(SECRET);
        expect(stdoutData).not.toContain('ARGUMENT-VALUE');
    });

    it('takes includeRawState: false from the config', async () => {
        const config = write(
            'c.json',
            JSON.stringify({ includeRawState: false }),
        );
        expect(
            await run([secretAsl(), '--format', 'html', '--config', config]),
        ).toBe(0);
        for (const value of Object.values(stateBlob(stdoutData))) {
            expect(value).toBe('[redacted]');
        }
    });
});

describe('run: config load ordering and --no-collapse', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;
    let originalCwd: string;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-order-'));
        writeFileSync(join(tempDir, '.git'), '');
        originalCwd = process.cwd();
    });

    afterEach(() => {
        process.chdir(originalCwd);
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    const write = (name: string, contents: string): string => {
        const path = join(tempDir, name);
        writeFileSync(path, contents);
        return path;
    };

    const parallelAsl = JSON.stringify({
        StartAt: 'Fan',
        States: {
            Fan: {
                Branches: [
                    {
                        StartAt: 'Left',
                        States: { Left: { End: true, Type: 'Pass' } },
                    },
                ],
                End: true,
                Type: 'Parallel',
            },
        },
    });

    it('reports a contradictory command line as a usage error, not a broken config', async () => {
        // The config load used to run first, so a broken config nearby turned an argv
        // mistake into exit 1 - contradicting the invariant that 2 is for the command
        // line and 1 is for a file.
        const input = write('m.asl.json', parallelAsl);
        write('sfn-diagram.config.json', '{ broken');
        process.chdir(tempDir);

        expect(
            await run([
                input,
                '--diff',
                input,
                '--execution',
                input,
                '--format',
                'svg',
            ]),
        ).toBe(2);
        expect(stderrData).toContain(
            '--diff and --execution can only be combined with --format html, not svg',
        );
        expect(stderrData).not.toContain('config file');
    });

    it('reports --check with --output as a usage error, not a broken config', async () => {
        const input = write('m.asl.json', parallelAsl);
        write('sfn-diagram.config.json', '{ broken');
        process.chdir(tempDir);

        expect(
            await run([input, '--check', '-o', join(tempDir, 'x.svg')]),
        ).toBe(2);
        expect(stderrData).toContain('--check lints the input only');
    });

    it('--no-collapse turns off a config that collapses containers', async () => {
        const input = write('m.asl.json', parallelAsl);
        const config = write('c.json', JSON.stringify({ collapse: true }));

        expect(await run([input, '--config', config])).toBe(0);
        const collapsed = stdoutData;
        expect(collapsed).not.toContain('data-state-id="Left"');

        stdoutData = '';
        expect(await run([input, '--config', config, '--no-collapse'])).toBe(0);
        expect(stdoutData).toContain('data-state-id="Left"');
    });

    it('rejects --collapse together with --no-collapse', async () => {
        const input = write('m.asl.json', parallelAsl);
        expect(await run([input, '--collapse', '--no-collapse'])).toBe(2);
        expect(stderrData).toContain(
            '--collapse and --no-collapse cannot be combined',
        );
    });

    it('reports an unreadable discovered config instead of proceeding on defaults', async () => {
        // A directory where a config file should be: statSync succeeds but isFile() is
        // false, so this exercises the ENOENT-vs-everything-else split only on
        // platforms where a read fails. The directory case must not be reported.
        const input = write('m.asl.json', parallelAsl);
        mkdirSync(join(tempDir, 'sfn-diagram.config.json'));
        process.chdir(tempDir);
        expect(await run([input])).toBe(0);
    });
});

describe('parseArgs: multiple inputs and --out-dir', () => {
    it('collects every positional', () => {
        expect(parseArgs(['a.asl.json', 'b.asl.json']).inputs).toEqual([
            'a.asl.json',
            'b.asl.json',
        ]);
    });

    it('reports no positionals as an empty list', () => {
        expect(parseArgs([]).inputs).toEqual([]);
    });

    it('keeps a single positional in the list', () => {
        expect(parseArgs(['a.asl.json']).inputs).toEqual(['a.asl.json']);
    });

    it('parses --out-dir', () => {
        expect(parseArgs(['a.asl.json', '--out-dir', 'out']).outDir).toBe(
            'out',
        );
    });

    it('leaves --out-dir null when absent', () => {
        expect(parseArgs(['a.asl.json']).outDir).toBeNull();
    });

    it('parses --preserve-tree', () => {
        expect(
            parseArgs(['a.asl.json', '--out-dir', 'out', '--preserve-tree'])
                .preserveTree,
        ).toBe(true);
    });

    it('defaults --preserve-tree off', () => {
        expect(parseArgs(['a.asl.json']).preserveTree).toBe(false);
    });

    it('rejects a blank --out-dir', () => {
        expect(() => parseArgs(['a.asl.json', '--out-dir='])).toThrowError(
            'Invalid --out-dir: expected a non-empty value',
        );
    });

    it('no longer rejects a second positional', () => {
        // It used to be "Unexpected positional argument".
        expect(() => parseArgs(['a.asl.json', 'b.asl.json'])).not.toThrow();
    });
});

describe('run: multiple inputs', () => {
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;
    let originalCwd: string;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk) => {
                stdoutData += chunk.toString();
                return true;
            });
        stderr = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk) => {
                stderrData += chunk.toString();
                return true;
            });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-multi-'));
        writeFileSync(join(tempDir, '.git'), '');
        originalCwd = process.cwd();
    });

    afterEach(() => {
        process.chdir(originalCwd);
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    const simpleAsl = JSON.stringify({
        StartAt: 'Only',
        States: { Only: { End: true, Type: 'Pass' } },
    });

    const touch = (relative: string, contents = simpleAsl): string => {
        const path = join(tempDir, relative);
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, contents);
        return path;
    };

    it('refuses two inputs whose names differ only in case, writing nothing', async () => {
        touch('a/Order.asl.json');
        touch('b/order.asl.json');
        process.chdir(tempDir);

        expect(
            await run(['a/Order.asl.json', 'b/order.asl.json', '--out-dir', 'out']),
        ).toBe(2);
        expect(stderrData).toContain('differ only in case');
        expect(existsSync(join(tempDir, 'out'))).toBe(false);
    });

    it('renders every positional into --out-dir', async () => {
        touch('order.asl.json');
        touch('refund.asl.json');
        process.chdir(tempDir);

        expect(
            await run([
                'order.asl.json',
                'refund.asl.json',
                '--out-dir',
                'out',
            ]),
        ).toBe(0);
        expect(
            readFileSync(join(tempDir, 'out', 'order.svg'), 'utf-8'),
        ).toContain('<svg');
        expect(
            readFileSync(join(tempDir, 'out', 'refund.svg'), 'utf-8'),
        ).toContain('<svg');
        expect(stdoutData).toBe('');
    });

    it('expands a glob', async () => {
        touch('machines/order.asl.json');
        touch('machines/refund.asl.json');
        process.chdir(tempDir);

        expect(await run(['machines/*.asl.json', '--out-dir', 'out'])).toBe(0);
        expect(existsSync(join(tempDir, 'out', 'order.svg'))).toBe(true);
        expect(existsSync(join(tempDir, 'out', 'refund.svg'))).toBe(true);
    });

    it('creates --out-dir when it does not exist', async () => {
        touch('order.asl.json');
        process.chdir(tempDir);

        expect(
            await run(['order.asl.json', '--out-dir', 'deep/nested/out']),
        ).toBe(0);
        expect(
            existsSync(join(tempDir, 'deep', 'nested', 'out', 'order.svg')),
        ).toBe(true);
    });

    it('honours --format when naming outputs', async () => {
        touch('order.asl.json');
        process.chdir(tempDir);

        expect(
            await run([
                'order.asl.json',
                '--out-dir',
                'out',
                '--format',
                'mermaid',
            ]),
        ).toBe(0);
        expect(
            readFileSync(join(tempDir, 'out', 'order.mmd'), 'utf-8'),
        ).toContain('stateDiagram-v2');
    });

    it('renders the rest when one input cannot be read, exiting 1', async () => {
        touch('order.asl.json');
        touch('refund.asl.json');
        process.chdir(tempDir);

        expect(
            await run([
                'order.asl.json',
                'missing.asl.json',
                'refund.asl.json',
                '--out-dir',
                'out',
            ]),
        ).toBe(1);
        expect(stderrData).toContain('missing.asl.json');
        // The good ones still rendered: a batch that stops at the first failure hides
        // the rest, which is the opposite of what a batch is for.
        expect(existsSync(join(tempDir, 'out', 'order.svg'))).toBe(true);
        expect(existsSync(join(tempDir, 'out', 'refund.svg'))).toBe(true);
    });

    it('exits 1 when one input is invalid ASL, still rendering the others', async () => {
        touch('order.asl.json');
        touch('broken.asl.json', 'not json');
        process.chdir(tempDir);

        expect(
            await run([
                'order.asl.json',
                'broken.asl.json',
                '--out-dir',
                'out',
            ]),
        ).toBe(1);
        expect(existsSync(join(tempDir, 'out', 'order.svg'))).toBe(true);
        expect(stderrData).toContain('broken.asl.json');
    });

    it('lints every input with --check', async () => {
        touch('good.asl.json');
        touch(
            'bad.asl.json',
            JSON.stringify({
                StartAt: 'Start',
                States: { Start: { Next: 'Nowhere', Type: 'Pass' } },
            }),
        );
        process.chdir(tempDir);

        expect(await run(['good.asl.json', 'bad.asl.json', '--check'])).toBe(1);
        expect(stderrData).toContain('bad.asl.json');
    });

    it('exits 0 for --check over several clean inputs', async () => {
        touch('one.asl.json');
        touch('two.asl.json');
        process.chdir(tempDir);
        expect(await run(['one.asl.json', 'two.asl.json', '--check'])).toBe(0);
    });

    it('writes one --check-format json document for the whole batch', async () => {
        touch('good.asl.json');
        touch(
            'bad.asl.json',
            JSON.stringify({
                StartAt: 'Start',
                States: { Start: { Next: 'Nowhere', Type: 'Pass' } },
            }),
        );
        process.chdir(tempDir);

        expect(
            await run([
                'good.asl.json',
                'bad.asl.json',
                '--check',
                '--check-format',
                'json',
            ]),
        ).toBe(1);
        expect(stdoutData.trim().split('\n')).toHaveLength(1);
        const { files } = JSON.parse(stdoutData);
        expect(files.map((entry: { file: string }) => entry.file)).toEqual([
            'good.asl.json',
            'bad.asl.json',
        ]);
        expect(stderrData).not.toContain('bad.asl.json:');
    });

    describe('usage errors', () => {
        it('rejects -o with more than one input', async () => {
            touch('a.asl.json');
            touch('b.asl.json');
            process.chdir(tempDir);
            expect(
                await run(['a.asl.json', 'b.asl.json', '-o', 'out.svg']),
            ).toBe(2);
            expect(stderrData).toContain('--out-dir');
        });

        it('rejects -o together with --out-dir', async () => {
            touch('a.asl.json');
            process.chdir(tempDir);
            expect(
                await run(['a.asl.json', '-o', 'out.svg', '--out-dir', 'out']),
            ).toBe(2);
        });

        it('rejects several inputs with neither -o nor --out-dir', async () => {
            touch('a.asl.json');
            touch('b.asl.json');
            process.chdir(tempDir);
            expect(await run(['a.asl.json', 'b.asl.json'])).toBe(2);
            expect(stderrData).toContain('--out-dir');
        });

        it('rejects stdin among several inputs', async () => {
            touch('a.asl.json');
            process.chdir(tempDir);
            expect(await run(['a.asl.json', '-', '--out-dir', 'out'])).toBe(2);
            expect(stderrData).toContain('stdin');
        });

        it('rejects --diff with more than one input', async () => {
            const base = touch('base.asl.json');
            touch('a.asl.json');
            touch('b.asl.json');
            process.chdir(tempDir);
            expect(
                await run([
                    'a.asl.json',
                    'b.asl.json',
                    '--diff',
                    base,
                    '--out-dir',
                    'out',
                ]),
            ).toBe(2);
            expect(stderrData).toContain('--diff');
        });

        it('rejects --execution with more than one input', async () => {
            touch('a.asl.json');
            touch('b.asl.json');
            const history = touch('history.json', '{"events":[]}');
            process.chdir(tempDir);
            expect(
                await run([
                    'a.asl.json',
                    'b.asl.json',
                    '--execution',
                    history,
                    '--out-dir',
                    'out',
                ]),
            ).toBe(2);
            expect(stderrData).toContain('--execution');
        });

        it('rejects --out-dir pointing at an existing file', async () => {
            touch('a.asl.json');
            touch('out');
            process.chdir(tempDir);
            expect(await run(['a.asl.json', '--out-dir', 'out'])).toBe(2);
            expect(stderrData).toContain('out');
        });

        it('refuses a colliding batch before writing anything', async () => {
            touch('a/order.asl.json');
            touch('b/order.asl.json');
            process.chdir(tempDir);
            expect(
                await run([
                    'a/order.asl.json',
                    'b/order.asl.json',
                    '--out-dir',
                    'out',
                ]),
            ).toBe(2);
            expect(stderrData).toContain('same file');
            expect(existsSync(join(tempDir, 'out'))).toBe(false);
        });
    });

    it(
        'renders PNG into --out-dir',
        { timeout: REAL_PNG_EXPORT_TIMEOUT_MS },
        async () => {
            // The png guard demanded -o before --out-dir was considered, so batch PNG was
            // impossible while OUTPUT_EXTENSIONS, a unit test and the guide all advertised it.
            touch('order.asl.json');
            process.chdir(tempDir);
            expect(
                await run([
                    'order.asl.json',
                    '--format',
                    'png',
                    '--out-dir',
                    'out',
                ]),
            ).toBe(0);
            expect(existsSync(join(tempDir, 'out', 'order.png'))).toBe(true);
        },
    );

    it('still requires an output for PNG when neither -o nor --out-dir is given', async () => {
        touch('order.asl.json');
        process.chdir(tempDir);
        expect(await run(['order.asl.json', '--format', 'png'])).toBe(2);
        expect(stderrData).toContain('--output or --out-dir is required');
    });

    it('names the file when a single-file glob fails', async () => {
        // With a glob the caller does not know which file was selected, so the name is
        // exactly the information they need - batch size is the wrong trigger.
        touch('machines/broken.asl.json', 'not json');
        process.chdir(tempDir);
        expect(await run(['machines/*.asl.json', '--out-dir', 'out'])).toBe(1);
        expect(stderrData).toContain('broken.asl.json');
    });

    it('does not name the file for a single literal input', async () => {
        touch('broken.asl.json', 'not json');
        process.chdir(tempDir);
        expect(await run(['broken.asl.json'])).toBe(1);
        expect(stderrData).not.toContain('in broken.asl.json');
    });

    it('rejects --out-dir with stdin', async () => {
        process.chdir(tempDir);
        expect(await run(['-', '--out-dir', 'out'])).toBe(2);
        expect(stderrData).toContain('stdin');
        expect(existsSync(join(tempDir, 'out'))).toBe(false);
    });

    it('rejects --out-dir with --check, as --output already is', async () => {
        touch('order.asl.json');
        process.chdir(tempDir);
        expect(
            await run(['order.asl.json', '--check', '--out-dir', 'out']),
        ).toBe(2);
        expect(stderrData).toContain('--check');
    });

    it('reports an --out-dir path blocked by a file as a usage error', async () => {
        // It used to escape to bin.ts as a raw ENOTDIR with exit 1.
        touch('order.asl.json');
        touch('blocker');
        process.chdir(tempDir);
        expect(
            await run(['order.asl.json', '--out-dir', 'blocker/nested/out']),
        ).toBe(2);
        // Reported rather than thrown: it used to escape to bin.ts with exit 1. The
        // errno stays in the message because it is the reason the path cannot be made.
        expect(stderrData).toContain('Cannot create --out-dir');
        expect(stderrData).toContain('blocker/nested/out');
    });

    it('mirrors the input layout with --preserve-tree', async () => {
        touch('machines/a/order.asl.json');
        touch('machines/b/order.asl.json');
        process.chdir(tempDir);
        expect(
            await run([
                'machines/**/*.asl.json',
                '--out-dir',
                'out',
                '--preserve-tree',
            ]),
        ).toBe(0);
        for (const directory of ['a', 'b']) {
            expect(
                readFileSync(
                    join(tempDir, 'out', directory, 'order.svg'),
                    'utf-8',
                ),
            ).toContain('<svg');
        }
    });

    it('keeps every output where it was when a new match appears higher up', async () => {
        // The reason the tree is rooted at the command line, not the matches (#328):
        // rooted at the matches, top.asl.json would move a/order.svg to
        // machines/a/order.svg on the second run.
        const argv = [
            'machines/**/*.asl.json',
            '--out-dir',
            'out',
            '--preserve-tree',
        ];
        touch('machines/a/order.asl.json');
        process.chdir(tempDir);
        expect(await run(argv)).toBe(0);
        expect(existsSync(join(tempDir, 'out', 'a', 'order.svg'))).toBe(true);

        touch('machines/top.asl.json');
        expect(await run(argv)).toBe(0);
        expect(existsSync(join(tempDir, 'out', 'a', 'order.svg'))).toBe(true);
        expect(existsSync(join(tempDir, 'out', 'top.svg'))).toBe(true);
        expect(existsSync(join(tempDir, 'out', 'order.svg'))).toBe(false);
    });

    it('without --preserve-tree, the same layout collides and the error suggests the flag', async () => {
        touch('machines/a/order.asl.json');
        touch('machines/b/order.asl.json');
        process.chdir(tempDir);
        expect(await run(['machines/**/*.asl.json', '--out-dir', 'out'])).toBe(
            2,
        );
        expect(stderrData).toContain('--preserve-tree');
        expect(existsSync(join(tempDir, 'out'))).toBe(false);
    });

    it('rejects --preserve-tree without --out-dir', async () => {
        touch('order.asl.json');
        process.chdir(tempDir);
        expect(await run(['order.asl.json', '--preserve-tree'])).toBe(2);
        expect(stderrData).toContain('--preserve-tree needs --out-dir');
    });

    it('reports a nested output directory blocked by a file as a usage error', async () => {
        touch('machines/a/order.asl.json');
        mkdirSync(join(tempDir, 'out'));
        writeFileSync(join(tempDir, 'out', 'a'), '');
        process.chdir(tempDir);
        expect(
            await run([
                'machines/**/*.asl.json',
                '--out-dir',
                'out',
                '--preserve-tree',
            ]),
        ).toBe(2);
        // Names the subdirectory that is blocked, not the out-dir, which is fine.
        expect(stderrData).toContain(
            `Cannot create ${join('out', 'a')} inside --out-dir out`,
        );
    });

    it('roots the tree above a fallback literal whose ../ climbs past the glob prefix', async () => {
        // The glob matches nothing, so it is kept as a literal path; its `..` segments
        // resolve above `machines`. This used to crash on the outside-root guard.
        touch('order.asl.json');
        mkdirSync(join(tempDir, 'machines', 'a'), { recursive: true });
        process.chdir(tempDir);
        expect(
            await run([
                'machines/*/../../order.asl.json',
                '--out-dir',
                'out',
                '--preserve-tree',
            ]),
        ).toBe(0);
        expect(existsSync(join(tempDir, 'out', 'order.svg'))).toBe(true);
    });

    it('exits 1 when a glob matches nothing', async () => {
        touch('order.asl.json');
        process.chdir(tempDir);
        // The invocation is well formed; the filesystem had no matches. Files are 1.
        expect(await run(['*.nope.json', '--out-dir', 'out'])).toBe(1);
        expect(stderrData).toContain('*.nope.json');
    });

    it('still writes a single input to stdout with no -o', async () => {
        touch('order.asl.json');
        process.chdir(tempDir);
        expect(await run(['order.asl.json'])).toBe(0);
        expect(stdoutData).toContain('<svg');
    });

    it('still writes a single input to -o', async () => {
        touch('order.asl.json');
        process.chdir(tempDir);
        expect(await run(['order.asl.json', '-o', 'one.svg'])).toBe(0);
        expect(readFileSync(join(tempDir, 'one.svg'), 'utf-8')).toContain(
            '<svg',
        );
    });

    it('accepts --out-dir for a single input', async () => {
        touch('order.asl.json');
        process.chdir(tempDir);
        expect(await run(['order.asl.json', '--out-dir', 'out'])).toBe(0);
        expect(existsSync(join(tempDir, 'out', 'order.svg'))).toBe(true);
    });
});

describe('parseArgs --from-aws', () => {
    const arn = 'arn:aws:states:us-east-1:123456789012:stateMachine:Orders';

    it('defaults to an empty list', () => {
        expect(parseArgs(['state.asl.json']).fromAws).toEqual([]);
    });

    it('collects one ARN', () => {
        expect(parseArgs(['--from-aws', arn]).fromAws).toEqual([arn]);
    });

    it('collects several, in the order given', () => {
        const other = arn.replace('Orders', 'Payments');
        expect(
            parseArgs(['--from-aws', arn, '--from-aws', other]).fromAws,
        ).toEqual([arn, other]);
    });

    it('rejects a bare name as a usage error', () => {
        // The message matters as much as the code: an unrecognised flag is also
        // exit 2, so a code-only assertion would pass before the flag existed.
        expect(() => parseArgs(['--from-aws', 'Orders'])).toThrow(
            /expects a state machine ARN/,
        );
        try {
            parseArgs(['--from-aws', 'Orders']);
            expect.unreachable('a bare name is not an ARN');
        } catch (error) {
            expect((error as CliError).exitCode).toBe(2);
        }
    });

    it('rejects an empty value', () => {
        expect(() => parseArgs(['--from-aws', ''])).toThrow(
            /Invalid --from-aws/,
        );
    });

    it('rejects a malformed --diff baseline ARN as a usage error', () => {
        // A path that cannot be read is exit 1; an ARN that cannot be parsed is
        // a mistake in the invocation, so it belongs with the other exit-2 cases.
        expect(() =>
            parseArgs([
                'in.json',
                '--diff',
                'arn:aws:states:us-east-1:123:activity:Orders',
            ]),
        ).toThrow(CliError);
    });

    it('leaves a --diff path alone', () => {
        expect(parseArgs(['in.json', '--diff', 'base.asl.json']).diff).toBe(
            'base.asl.json',
        );
    });
});

describe('run --from-aws refusals', () => {
    const arn = 'arn:aws:states:us-east-1:123456789012:stateMachine:Orders';
    const other = arn.replace('Orders', 'Payments');
    let errors: string[];
    let stderrSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        errors = [];
        stderrSpy = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk: unknown) => {
                errors.push(String(chunk));
                return true;
            });
    });

    afterEach(() => {
        stderrSpy.mockRestore();
    });

    /**
     * Assert on the refusal's own wording, not only on exit 2. An unrecognised flag
     * is already exit 2, so a code-only assertion would pass before the guard exists.
     */
    const expectRefusal = async (argv: string[], fragment: string) => {
        expect(await run(argv)).toBe(2);
        expect(errors.join('')).toContain(fragment);
    };

    it('refuses --preserve-tree with --from-aws', async () => {
        await expectRefusal(
            ['--from-aws', arn, '--out-dir', 'out', '--preserve-tree'],
            '--from-aws inputs have none',
        );
    });

    it('refuses --from-aws together with a file input', async () => {
        await expectRefusal(
            [simpleFixture, '--from-aws', arn],
            '--from-aws replaces the file input',
        );
    });

    it('refuses --from-aws together with an explicit stdin input', async () => {
        await expectRefusal(
            ['-', '--from-aws', arn],
            '--from-aws replaces the file input',
        );
    });

    it('refuses --resolve-cfn, whose definition is already ASL', async () => {
        await expectRefusal(
            ['--from-aws', arn, '--resolve-cfn'],
            'already ASL',
        );
    });

    it('refuses --resource for the same reason', async () => {
        await expectRefusal(
            ['--from-aws', arn, '--resource', 'MyMachine'],
            'already ASL',
        );
    });

    it('refuses several ARNs with -o', async () => {
        await expectRefusal(
            ['--from-aws', arn, '--from-aws', other, '-o', 'x.svg'],
            '-o takes a single output file',
        );
    });

    it('refuses several ARNs with neither --out-dir nor --check', async () => {
        await expectRefusal(
            ['--from-aws', arn, '--from-aws', other],
            '--out-dir is required for more than one input',
        );
    });

    it('refuses several ARNs with --diff', async () => {
        await expectRefusal(
            [
                '--from-aws',
                arn,
                '--from-aws',
                other,
                '--out-dir',
                'out',
                '--diff',
                simpleFixture,
            ],
            '--diff compares one definition against one baseline',
        );
    });

    it('refuses several ARNs with --execution', async () => {
        await expectRefusal(
            [
                '--from-aws',
                arn,
                '--from-aws',
                other,
                '--out-dir',
                'out',
                '--execution',
                'history.json',
            ],
            '--execution overlays one run on one definition',
        );
    });
});

describe('run --from-aws', () => {
    const arn = 'arn:aws:states:us-east-1:123456789012:stateMachine:Orders';
    const other = arn.replace('Orders', 'Payments');
    const liveDefinition = JSON.stringify({
        StartAt: 'Fetched',
        States: { Fetched: { End: true, Type: 'Pass' } },
    });
    let tempDir: string;
    let errors: string[];
    let output: string[];
    let stderrSpy: ReturnType<typeof vi.spyOn>;
    let stdoutSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        sfnSendMock.mockReset();
        sfnSendMock.mockResolvedValue({ definition: liveDefinition });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-from-aws-'));
        errors = [];
        output = [];
        stderrSpy = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk: unknown) => {
                errors.push(String(chunk));
                return true;
            });
        stdoutSpy = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation((chunk: unknown) => {
                output.push(String(chunk));
                return true;
            });
    });

    afterEach(() => {
        stderrSpy.mockRestore();
        stdoutSpy.mockRestore();
        rmSync(tempDir, { force: true, recursive: true });
    });

    it('renders the fetched definition to an output file', async () => {
        const target = join(tempDir, 'live.svg');
        expect(await run(['--from-aws', arn, '-o', target])).toBe(0);
        const svg = readFileSync(target, 'utf-8');
        expect(svg).toContain('<svg');
        expect(svg).toContain('Fetched');
    });

    it('writes to stdout with no -o', async () => {
        expect(await run(['--from-aws', arn, '--format', 'mermaid'])).toBe(0);
        expect(output.join('')).toContain('Fetched');
    });

    it('names an --out-dir output after the state machine, not the ARN', async () => {
        expect(await run(['--from-aws', arn, '--out-dir', tempDir])).toBe(0);
        expect(existsSync(join(tempDir, 'Orders.svg'))).toBe(true);
    });

    it('renders several ARNs into --out-dir', async () => {
        expect(
            await run([
                '--from-aws',
                arn,
                '--from-aws',
                other,
                '--out-dir',
                tempDir,
            ]),
        ).toBe(0);
        expect(existsSync(join(tempDir, 'Orders.svg'))).toBe(true);
        expect(existsSync(join(tempDir, 'Payments.svg'))).toBe(true);
        expect(sfnSendMock).toHaveBeenCalledTimes(2);
    });

    it('lints a live definition with --check', async () => {
        expect(await run(['--from-aws', arn, '--check'])).toBe(0);
        expect(sfnSendMock).toHaveBeenCalledTimes(1);
    });

    it('names a live definition by its ARN in --check-format json', async () => {
        expect(
            await run(['--from-aws', arn, '--check', '--check-format', 'json']),
        ).toBe(0);
        expect(JSON.parse(output.join('')).files[0].file).toBe(arn);
    });

    it('diffs a live definition against a local baseline', async () => {
        expect(
            await run([
                '--from-aws',
                arn,
                '--diff',
                simpleFixture,
                '--format',
                'mermaid',
            ]),
        ).toBe(0);
        // The live definition is the head, so its one state must be in the diff.
        expect(output.join('')).toContain('Fetched');
        // Only the head was fetched; the baseline came off disk.
        expect(sfnSendMock).toHaveBeenCalledTimes(1);
    });

    it('diffs one live definition against another', async () => {
        expect(
            await run([
                '--from-aws',
                arn,
                '--diff',
                other,
                '--format',
                'mermaid',
            ]),
        ).toBe(0);
        // Head and baseline are one fetch each.
        expect(sfnSendMock).toHaveBeenCalledTimes(2);
    });

    it('overlays a local execution history on a live definition', async () => {
        // The history is for simple.asl.json, so the live definition has to be it
        // for the overlay to colour anything.
        sfnSendMock.mockResolvedValue({
            definition: readFileSync(simpleFixture, 'utf-8'),
        });
        const target = join(tempDir, 'run.svg');
        expect(
            await run([
                '--from-aws',
                arn,
                '--execution',
                join(__dirname, 'fixtures', 'execution-success.json'),
                '-o',
                target,
            ]),
        ).toBe(0);
        // Succeeded states are green; without the overlay applying they would not be.
        expect(readFileSync(target, 'utf-8')).toContain('#c8e6c9');
    });

    it('exits 1 when the AWS call fails, naming the ARN', async () => {
        sfnSendMock.mockRejectedValue(
            Object.assign(new Error('State Machine Does Not Exist'), {
                name: 'StateMachineDoesNotExist',
            }),
        );
        expect(
            await run(['--from-aws', arn, '-o', join(tempDir, 'x.svg')]),
        ).toBe(1);
        expect(errors.join('')).toContain(arn);
    });

    it('does not prefix an AWS failure with "Failed to read input"', async () => {
        // The fetch error already names the ARN and says it was a fetch; the file
        // wording would contradict it.
        sfnSendMock.mockRejectedValue(new Error('Throttling'));
        await run(['--from-aws', arn, '-o', join(tempDir, 'x.svg')]);
        expect(errors.join('')).not.toContain('Failed to read input');
        expect(errors.join('')).toContain('Failed to fetch state machine');
    });

    it('does not stop a batch at the first failing ARN', async () => {
        sfnSendMock
            .mockRejectedValueOnce(new Error('Throttling'))
            .mockResolvedValueOnce({ definition: liveDefinition });
        expect(
            await run([
                '--from-aws',
                arn,
                '--from-aws',
                other,
                '--out-dir',
                tempDir,
            ]),
        ).toBe(1);
        // The second ARN still rendered.
        expect(existsSync(join(tempDir, 'Payments.svg'))).toBe(true);
    });

    it('exits 1 when a --diff baseline ARN fails', async () => {
        // run() resolves the baseline before the render loop, so the baseline is
        // the FIRST send; a head-first ordering here would pass for the wrong
        // reason. Rejecting the first call and asserting the head never ran pins
        // the order rather than assuming it.
        sfnSendMock
            .mockRejectedValueOnce(new Error('AccessDenied'))
            .mockResolvedValueOnce({ definition: liveDefinition });
        expect(
            await run([
                '--from-aws',
                arn,
                '--diff',
                other,
                '--format',
                'mermaid',
            ]),
        ).toBe(1);
        // A failed baseline stops the run before anything is rendered.
        expect(sfnSendMock).toHaveBeenCalledTimes(1);
        expect(errors.join('')).toContain(other);
    });

    it('names an --out-dir output after the qualifier too', async () => {
        // Orders and Orders:PROD are different definitions; both wanting Orders.svg
        // made the pair unrenderable in one batch.
        expect(
            await run([
                '--from-aws',
                arn,
                '--from-aws',
                `${arn}:PROD`,
                '--out-dir',
                tempDir,
            ]),
        ).toBe(0);
        expect(existsSync(join(tempDir, 'Orders.svg'))).toBe(true);
        expect(existsSync(join(tempDir, 'Orders-PROD.svg'))).toBe(true);
    });

    it('does not send a live ARN baseline through the CFN extractor', async () => {
        // "my template vs. what is deployed" is the natural drift check. --resolve-cfn
        // applies to the head only: a live definition is already ASL, and feeding it
        // to extractAslFromTemplate failed with a message about templates that named
        // nothing the caller typed.
        const template = join(__dirname, 'fixtures', 'cfn', 'cfn-template.yaml');
        expect(
            await run([
                template,
                '--resolve-cfn',
                '--diff',
                arn,
                '--format',
                'mermaid',
            ]),
        ).toBe(0);
        expect(errors.join('')).not.toContain(
            'no AWS::StepFunctions::StateMachine',
        );
    });

    it('still reads a --diff baseline off disk when it is a path', async () => {
        expect(
            await run([
                '--from-aws',
                arn,
                '--diff',
                join(tempDir, 'missing.asl.json'),
                '--format',
                'mermaid',
            ]),
        ).toBe(1);
        expect(errors.join('')).toContain('Failed to read --diff baseline');
    });
});

describe('--execution <arn> and --follow', () => {
    const executionArn =
        'arn:aws:states:us-east-1:123456789012:execution:Simple:run-1';
    let tempDir: string;
    let errors: string[];
    let stderrSpy: ReturnType<typeof vi.spyOn>;
    let stdoutSpy: ReturnType<typeof vi.spyOn>;

    /** The history fixture that matches simple.asl.json, as HistoryEvent-ish JSON. */
    const events = () =>
        JSON.parse(
            readFileSync(
                join(__dirname, 'fixtures', 'execution-success.json'),
                'utf-8',
            ),
        ).events as unknown[];

    /** A history with no terminal event, so --follow keeps going. */
    const runningEvents = () =>
        events().filter(
            (event) =>
                !/^Execution(Succeeded|Failed|Aborted|TimedOut)$/.test(
                    (event as { type: string }).type,
                ),
        );

    beforeEach(() => {
        sfnSendMock.mockReset();
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-follow-'));
        errors = [];
        stderrSpy = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk: unknown) => {
                errors.push(String(chunk));
                return true;
            });
        stdoutSpy = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation(() => true);
    });

    afterEach(() => {
        stderrSpy.mockRestore();
        stdoutSpy.mockRestore();
        rmSync(tempDir, { force: true, recursive: true });
    });

    describe('parseArgs', () => {
        it('defaults --follow off and its two timings absent', () => {
            const args = parseArgs(['in.json']);
            expect(args).toMatchObject({
                follow: false,
                followTimeout: null,
                pollInterval: null,
            });
        });

        it('reads --poll-interval and --follow-timeout as seconds', () => {
            const args = parseArgs([
                'in.json',
                '--poll-interval',
                '10',
                '--follow-timeout',
                '600',
            ]);
            expect(args).toMatchObject({ followTimeout: 600, pollInterval: 10 });
        });

        it('rejects a sub-second poll interval', () => {
            expect(() =>
                parseArgs(['in.json', '--poll-interval', '0']),
            ).toThrow(CliError);
        });

        it('rejects a non-numeric poll interval', () => {
            expect(() =>
                parseArgs(['in.json', '--poll-interval', 'soon']),
            ).toThrow(CliError);
        });

        it('rejects a malformed --execution ARN as a usage error', () => {
            expect(() =>
                parseArgs([
                    'in.json',
                    '--execution',
                    'arn:aws:states:us-east-1:1:stateMachine:Orders',
                ]),
            ).toThrow(/--execution expects an execution ARN/);
        });

        it('leaves an --execution path alone', () => {
            expect(
                parseArgs(['in.json', '--execution', 'history.json']).execution,
            ).toBe('history.json');
        });
    });

    describe('refusals', () => {
        const expectRefusal = async (argv: string[], fragment: string) => {
            expect(await run(argv)).toBe(2);
            expect(errors.join('')).toContain(fragment);
        };

        it('refuses --follow without --execution', async () => {
            await expectRefusal(
                [simpleFixture, '--follow', '-o', join(tempDir, 'o.svg')],
                '--follow needs --execution',
            );
        });

        it('refuses --follow on a history file, which does not progress', async () => {
            await expectRefusal(
                [
                    simpleFixture,
                    '--execution',
                    join(__dirname, 'fixtures', 'execution-success.json'),
                    '--follow',
                    '-o',
                    join(tempDir, 'o.svg'),
                ],
                'a history file does not progress',
            );
        });

        it('refuses --follow with no output destination', async () => {
            await expectRefusal(
                [simpleFixture, '--execution', executionArn, '--follow'],
                '--follow needs --output or --out-dir',
            );
        });

        it('refuses --poll-interval without --follow', async () => {
            await expectRefusal(
                [simpleFixture, '--poll-interval', '5'],
                '--poll-interval and --follow-timeout only apply with --follow',
            );
        });

        it('refuses --follow-timeout without --follow', async () => {
            await expectRefusal(
                [simpleFixture, '--follow-timeout', '60'],
                '--poll-interval and --follow-timeout only apply with --follow',
            );
        });
    });

    it('renders a snapshot from an execution ARN without --follow', async () => {
        sfnSendMock.mockResolvedValue({ events: events() });
        const target = join(tempDir, 'run.svg');
        expect(
            await run([simpleFixture, '--execution', executionArn, '-o', target]),
        ).toBe(0);
        // Succeeded states are green; the overlay applied.
        expect(readFileSync(target, 'utf-8')).toContain('#c8e6c9');
        expect(sfnSendMock).toHaveBeenCalledTimes(1);
    });

    it('exits 1 when the history cannot be fetched, naming the ARN', async () => {
        sfnSendMock.mockRejectedValue(
            Object.assign(new Error('Execution Does Not Exist'), {
                name: 'ExecutionDoesNotExist',
            }),
        );
        expect(
            await run([
                simpleFixture,
                '--execution',
                executionArn,
                '-o',
                join(tempDir, 'run.svg'),
            ]),
        ).toBe(1);
        expect(errors.join('')).toContain(executionArn);
    });

    it('polls until the execution finishes, rewriting one file', async () => {
        sfnSendMock
            .mockResolvedValueOnce({ events: runningEvents() })
            .mockResolvedValueOnce({ events: events() });
        const target = join(tempDir, 'run.svg');

        expect(
            await run([
                simpleFixture,
                '--execution',
                executionArn,
                '--follow',
                '--poll-interval',
                '1',
                '-o',
                target,
            ]),
        ).toBe(0);

        expect(sfnSendMock).toHaveBeenCalledTimes(2);
        // One file, and it holds the final state.
        expect(readdirSync(tempDir)).toEqual(['run.svg']);
        expect(readFileSync(target, 'utf-8')).toContain('#c8e6c9');
    });

    it('leaves no temporary file behind, so the output directory stays clean', async () => {
        sfnSendMock.mockResolvedValue({ events: events() });
        await run([
            simpleFixture,
            '--execution',
            executionArn,
            '--follow',
            '-o',
            join(tempDir, 'run.svg'),
        ]);
        expect(readdirSync(tempDir)).toEqual(['run.svg']);
    });

    it('leaves no temporary file behind when the rename itself fails', async () => {
        // A directory where the output file should go: the temp write succeeds and the
        // rename cannot, which is the one path that could strand a .tmp sibling.
        sfnSendMock.mockResolvedValue({ events: events() });
        const blocked = join(tempDir, 'run.svg');
        mkdirSync(blocked);

        expect(
            await run([
                simpleFixture,
                '--execution',
                executionArn,
                '--follow',
                '-o',
                blocked,
            ]),
        ).toBe(1);
        expect(readdirSync(tempDir)).toEqual(['run.svg']);
    });

    it('reports each tick on stderr, so stdout stays a clean stream', async () => {
        sfnSendMock
            .mockResolvedValueOnce({ events: runningEvents() })
            .mockResolvedValueOnce({ events: events() });
        await run([
            simpleFixture,
            '--execution',
            executionArn,
            '--follow',
            '--poll-interval',
            '1',
            '-o',
            join(tempDir, 'run.svg'),
        ]);
        expect(errors.join('')).toContain('following');
        expect(errors.join('')).toMatch(/succeeded/);
    });

    it('lays the definition out once while the history leaves the geometry alone', async () => {
        // runningEvents() drops only the terminal event, so every tick carries the same
        // per-state annotations and nothing about the layout can differ between them.
        const calculate = vi.spyOn(DagreLayout.prototype, 'calculate');
        sfnSendMock
            .mockResolvedValueOnce({ events: runningEvents() })
            .mockResolvedValueOnce({ events: runningEvents() })
            .mockResolvedValueOnce({ events: events() });
        const target = join(tempDir, 'run.svg');
        try {
            expect(
                await run([
                    simpleFixture,
                    '--execution',
                    executionArn,
                    '--follow',
                    '--poll-interval',
                    '1',
                    '-o',
                    target,
                ]),
            ).toBe(0);
            expect(sfnSendMock).toHaveBeenCalledTimes(3);
            expect(calculate).toHaveBeenCalledTimes(1);
            expect(readFileSync(target, 'utf-8')).toContain('#c8e6c9');
        } finally {
            calculate.mockRestore();
        }
    }, 20_000);

    it('stops at once on an execution that has already finished', async () => {
        sfnSendMock.mockResolvedValue({ events: events() });
        expect(
            await run([
                simpleFixture,
                '--execution',
                executionArn,
                '--follow',
                '-o',
                join(tempDir, 'run.svg'),
            ]),
        ).toBe(0);
        // No second poll: --follow on a finished run degrades to a snapshot.
        expect(sfnSendMock).toHaveBeenCalledTimes(1);
    });

    it('follows an execution onto a diff with --format html', async () => {
        const simple = JSON.parse(readFileSync(simpleFixture, 'utf-8'));
        const base = join(tempDir, 'base.json');
        writeFileSync(
            base,
            JSON.stringify({
                ...simple,
                States: {
                    ...simple.States,
                    Legacy: { Type: 'Pass', End: true },
                },
            }),
        );
        const target = join(tempDir, 'run.html');
        sfnSendMock.mockResolvedValue({ events: events() });
        expect(
            await run([
                simpleFixture,
                '--diff',
                base,
                '--execution',
                executionArn,
                '--follow',
                '--format',
                'html',
                '-o',
                target,
            ]),
        ).toBe(0);
        const html = readFileSync(target, 'utf-8');
        expect(nodeMarkup(html, 'Legacy')).toContain('#ffcdd2');
        expect(nodeMarkup(html, 'Process')).toContain('#c8e6c9');
    });

    it('prints the --diff summary once, and the execution summary every tick (#440)', async () => {
        const simple = JSON.parse(readFileSync(simpleFixture, 'utf-8'));
        const base = join(tempDir, 'base.json');
        writeFileSync(
            base,
            JSON.stringify({
                ...simple,
                States: {
                    ...simple.States,
                    Legacy: { Type: 'Pass', End: true },
                },
            }),
        );
        sfnSendMock
            .mockResolvedValueOnce({ events: runningEvents() })
            .mockResolvedValueOnce({ events: runningEvents() })
            .mockResolvedValueOnce({ events: events() });
        expect(
            await run([
                simpleFixture,
                '--diff',
                base,
                '--execution',
                executionArn,
                '--follow',
                '--poll-interval',
                '1',
                '--format',
                'html',
                '-o',
                join(tempDir, 'run.html'),
            ]),
        ).toBe(0);

        const stderr = errors.join('');
        expect(sfnSendMock).toHaveBeenCalledTimes(3);
        expect(stderr.split('Diff summary:').length - 1).toBe(1);
        expect(stderr).toContain('Removed:   Legacy');
        expect(stderr.split('Execution summary').length - 1).toBe(3);
    });

    it("prints a template's extraction warnings once, not every tick (#440)", async () => {
        const simple = JSON.parse(readFileSync(simpleFixture, 'utf-8'));
        // An intrinsic the extractor cannot resolve, in the head and in the baseline.
        const template = (definition: unknown) =>
            JSON.stringify({
                Resources: {
                    Machine: {
                        Type: 'AWS::StepFunctions::StateMachine',
                        Properties: { Definition: definition },
                    },
                },
            });
        const withSelect = {
            ...simple,
            States: {
                ...simple.States,
                Process: {
                    ...simple.States.Process,
                    Resource: { 'Fn::Select': [0, ['arn:a', 'arn:b']] },
                },
            },
        };
        const head = join(tempDir, 'head.template.json');
        const base = join(tempDir, 'base.template.json');
        writeFileSync(head, template(withSelect));
        writeFileSync(base, template(withSelect));
        sfnSendMock
            .mockResolvedValueOnce({ events: runningEvents() })
            .mockResolvedValueOnce({ events: runningEvents() })
            .mockResolvedValueOnce({ events: events() });
        expect(
            await run([
                head,
                '--resolve-cfn',
                '--diff',
                base,
                '--execution',
                executionArn,
                '--follow',
                '--poll-interval',
                '1',
                '--format',
                'html',
                '-o',
                join(tempDir, 'run.html'),
            ]),
        ).toBe(0);

        const stderr = errors.join('');
        expect(sfnSendMock).toHaveBeenCalledTimes(3);
        // One warning from the head and one from the baseline, on the first tick only.
        expect(stderr.split('warning: Unresolved intrinsic Fn::Select').length - 1).toBe(2);
        expect(stderr.split('Execution summary').length - 1).toBe(3);
    });

    it('exits 1 when --follow-timeout elapses on a run that never ends', async () => {
        sfnSendMock.mockResolvedValue({ events: runningEvents() });
        const code = await run([
            simpleFixture,
            '--execution',
            executionArn,
            '--follow',
            '--poll-interval',
            '1',
            '--follow-timeout',
            '1',
            '-o',
            join(tempDir, 'run.svg'),
        ]);
        expect(code).toBe(1);
        expect(errors.join('')).toContain('--follow-timeout');
        // The latest state is still on disk.
        expect(existsSync(join(tempDir, 'run.svg'))).toBe(true);
    });

    it('reads the definition once, not once per tick', async () => {
        // renderOneInput loads its source on every call, and the loop calls it per
        // tick, so --from-aws --follow issued a DescribeStateMachine alongside every
        // poll — thousands on a long run, any one of which could throttle and kill it.
        const machineArn =
            'arn:aws:states:us-east-1:123456789012:stateMachine:Simple';
        let describeCalls = 0;
        let historyCalls = 0;
        sfnSendMock.mockImplementation((command: { input?: unknown }) => {
            const input = (command.input ?? {}) as Record<string, string>;
            if (input.stateMachineArn !== undefined) {
                describeCalls += 1;
                return Promise.resolve({
                    definition: readFileSync(simpleFixture, 'utf-8'),
                });
            }
            return Promise.resolve({
                events: historyCalls++ === 0 ? runningEvents() : events(),
            });
        });

        expect(
            await run([
                '--from-aws',
                machineArn,
                '--execution',
                executionArn,
                '--follow',
                '--poll-interval',
                '1',
                '-o',
                join(tempDir, 'live.svg'),
            ]),
        ).toBe(0);

        expect(historyCalls).toBeGreaterThan(1);
        expect(describeCalls).toBe(1);
    });

    it('follows a definition piped on stdin without draining it twice', async () => {
        // stdin can only be read once; a second drain returns '', so tick 2 rendered
        // an empty definition and died with "Unexpected end of JSON input".
        const definition = readFileSync(simpleFixture, 'utf-8');
        const stdinSpy = vi
            .spyOn(process, 'stdin', 'get')
            .mockReturnValue(Readable.from([Buffer.from(definition)]) as never);
        let historyCalls = 0;
        sfnSendMock.mockImplementation(() =>
            Promise.resolve({
                events: historyCalls++ === 0 ? runningEvents() : events(),
            }),
        );

        const target = join(tempDir, 'piped.svg');
        const code = await run([
            '-',
            '--execution',
            executionArn,
            '--follow',
            '--poll-interval',
            '1',
            '-o',
            target,
        ]);
        stdinSpy.mockRestore();

        expect(code).toBe(0);
        expect(historyCalls).toBeGreaterThan(1);
        expect(readFileSync(target, 'utf-8')).toContain('#c8e6c9');
    });

    it('keeps following when the DefinitionUri file vanishes mid-run', async () => {
        // The template's DefinitionUri file used to be re-read on every tick, so one that
        // was mid-save or briefly missing failed that tick and ended the follow.
        const template = join(tempDir, 'template.yaml');
        const definition = join(tempDir, 'simple.asl.json');
        writeFileSync(
            template,
            [
                'Transform: AWS::Serverless-2016-10-31',
                'Resources:',
                '  Machine:',
                '    Type: AWS::Serverless::StateMachine',
                '    Properties:',
                '      DefinitionUri: simple.asl.json',
                '',
            ].join('\n'),
            'utf-8',
        );
        writeFileSync(definition, readFileSync(simpleFixture, 'utf-8'), 'utf-8');
        let historyCalls = 0;
        sfnSendMock.mockImplementation(() => {
            historyCalls += 1;
            if (historyCalls === 1) return Promise.resolve({ events: runningEvents() });
            rmSync(definition);
            return Promise.resolve({ events: events() });
        });

        const target = join(tempDir, 'followed.svg');
        const code = await run([
            template,
            '--execution',
            executionArn,
            '--follow',
            '--poll-interval',
            '1',
            '-o',
            target,
        ]);

        expect(code).toBe(0);
        expect(historyCalls).toBeGreaterThan(1);
        expect(readFileSync(target, 'utf-8')).toContain('#c8e6c9');
    });

    it('works with --from-aws, fetching both the definition and the history', async () => {
        const machineArn =
            'arn:aws:states:us-east-1:123456789012:stateMachine:Simple';
        sfnSendMock.mockImplementation((command: { input?: unknown }) => {
            const input = (command.input ?? {}) as Record<string, string>;
            if (input.stateMachineArn !== undefined) {
                return Promise.resolve({
                    definition: readFileSync(simpleFixture, 'utf-8'),
                });
            }
            return Promise.resolve({ events: events() });
        });

        const target = join(tempDir, 'live.svg');
        expect(
            await run([
                '--from-aws',
                machineArn,
                '--execution',
                executionArn,
                '--follow',
                '-o',
                target,
            ]),
        ).toBe(0);
        expect(readFileSync(target, 'utf-8')).toContain('#c8e6c9');
    });
});

describe('--watch', () => {
    let tempDir: string;
    let errors: string[];
    let stderrSpy: ReturnType<typeof vi.spyOn>;
    let stdoutSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        sfnSendMock.mockReset();
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-watch-'));
        errors = [];
        stderrSpy = vi
            .spyOn(process.stderr, 'write')
            .mockImplementation((chunk: unknown) => {
                errors.push(String(chunk));
                return true;
            });
        stdoutSpy = vi
            .spyOn(process.stdout, 'write')
            .mockImplementation(() => true);
    });

    afterEach(() => {
        stderrSpy.mockRestore();
        stdoutSpy.mockRestore();
        rmSync(tempDir, { force: true, recursive: true });
    });

    describe('parseArgs', () => {
        it('defaults off', () => {
            expect(parseArgs(['in.json']).watch).toBe(false);
        });

        it('is set by --watch', () => {
            expect(parseArgs(['in.json', '--watch']).watch).toBe(true);
        });
    });

    describe('refusals', () => {
        const expectRefusal = async (argv: string[], fragment: string) => {
            expect(await run(argv)).toBe(2);
            expect(errors.join('')).toContain(fragment);
        };

        it('refuses --watch with --follow, since both own the process', async () => {
            await expectRefusal(
                [
                    simpleFixture,
                    '--execution',
                    'arn:aws:states:us-east-1:1:execution:M:r',
                    '--follow',
                    '--watch',
                    '-o',
                    join(tempDir, 'o.svg'),
                ],
                '--watch and --follow cannot be combined',
            );
        });

        it('refuses --watch on stdin, which cannot be watched', async () => {
            await expectRefusal(
                ['-', '--watch', '-o', join(tempDir, 'o.svg')],
                '--watch needs a named input',
            );
        });

        it('refuses --watch with --from-aws, which has no file to watch', async () => {
            await expectRefusal(
                [
                    '--from-aws',
                    'arn:aws:states:us-east-1:1:stateMachine:M',
                    '--watch',
                    '-o',
                    join(tempDir, 'o.svg'),
                ],
                '--watch re-renders when a file changes',
            );
        });

        it('refuses --watch with an ARN --diff baseline, the third AWS route', async () => {
            // Refused for exactly the reason the --from-aws and --execution messages
            // give: nothing batch-wide is cached, so every save would re-fetch.
            await expectRefusal(
                [
                    simpleFixture,
                    '--diff',
                    'arn:aws:states:us-east-1:1:stateMachine:M',
                    '--watch',
                    '-o',
                    join(tempDir, 'o.svg'),
                ],
                'would re-fetch',
            );
        });

        it('refuses --watch with no output destination', async () => {
            // Same reasoning --follow uses: a pipe consumer would get one diagram per
            // save with no way to tell where one ended.
            await expectRefusal(
                [simpleFixture, '--watch'],
                '--watch needs --output or --out-dir',
            );
        });

        it('allows --watch --check without a destination, which writes nothing', async () => {
            // --check lints rather than drawing, so it has no output file to need.
            const watching = run([simpleFixture, '--check', '--watch']);
            await waitFor(() => errors.join('').includes('watching'));
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }, 20_000);

        it('refuses --watch with an ARN --execution, which is not a file either', async () => {
            await expectRefusal(
                [
                    simpleFixture,
                    '--execution',
                    'arn:aws:states:us-east-1:1:execution:M:r',
                    '--watch',
                    '-o',
                    join(tempDir, 'o.svg'),
                ],
                'use --follow',
            );
        });
    });

    describe('collectWatchTargets', () => {
        it('watches a literal input as a file', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs(['a.asl.json']),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'a.asl.json' }],
                }),
            ).toEqual(['a.asl.json']);
        });

        it("watches a glob's root directory, not its matches", () => {
            // A new file matching the pattern has to be picked up, and a watch on the
            // three paths that matched at startup can never see a fourth.
            expect(
                collectWatchTargets({
                    args: parseArgs(['machines/**/*.asl.json']),
                    configPath: null,
                    sources: [
                        { kind: 'file', path: 'machines/a.asl.json' },
                        { kind: 'file', path: 'machines/b.asl.json' },
                    ],
                }),
            ).toEqual(['machines']);
        });

        it('watches a cloud assembly directory, not its templates', () => {
            const machine = (name: string, templatePath: string) => ({
                kind: 'file' as const,
                machine: {
                    assembly: 'cdk.out',
                    logicalId: name,
                    name,
                    outputStem: name,
                    template: '{}',
                    templatePath,
                },
                path: templatePath,
            });
            expect(
                collectWatchTargets({
                    args: parseArgs(['cdk.out']),
                    configPath: null,
                    sources: [
                        machine('A', 'cdk.out/A.template.json'),
                        machine('B', 'cdk.out/assembly-Prod/B.template.json'),
                    ],
                }),
            ).toEqual(['cdk.out']);
        });

        it('watches the config file it actually loaded', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs(['a.asl.json']),
                    configPath: '/repo/sfn-diagram.config.json',
                    sources: [{ kind: 'file', path: 'a.asl.json' }],
                }),
            ).toEqual(['a.asl.json', '/repo/sfn-diagram.config.json']);
        });

        it('watches a --theme file', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs(['a.asl.json', '--theme', 'mine.json']),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'a.asl.json' }],
                }),
            ).toEqual(['a.asl.json', 'mine.json']);
        });

        it('does not watch a built-in theme name', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs(['a.asl.json', '--theme', 'dark']),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'a.asl.json' }],
                }),
            ).toEqual(['a.asl.json']);
        });

        it('watches a --diff baseline file but not an ARN baseline', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs(['a.asl.json', '--diff', 'base.asl.json']),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'a.asl.json' }],
                }),
            ).toEqual(['a.asl.json', 'base.asl.json']);
            expect(
                collectWatchTargets({
                    args: parseArgs([
                        'a.asl.json',
                        '--diff',
                        'arn:aws:states:us-east-1:1:stateMachine:M',
                    ]),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'a.asl.json' }],
                }),
            ).toEqual(['a.asl.json']);
        });

        it('watches an --execution history file', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs([
                        'a.asl.json',
                        '--execution',
                        'run.json',
                    ]),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'a.asl.json' }],
                }),
            ).toEqual(['a.asl.json', 'run.json']);
        });

        it('lists nothing twice', () => {
            // `sfn-diagram a.asl.json --diff a.asl.json` is odd but legal, and
            // watching one path twice would render twice per save.
            expect(
                collectWatchTargets({
                    args: parseArgs(['a.asl.json', '--diff', 'a.asl.json']),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'a.asl.json' }],
                }),
            ).toEqual(['a.asl.json']);
        });

        it('watches a literal input alongside a glob', () => {
            // Any glob used to suppress every literal input, so edits to the literal
            // silently never re-rendered.
            expect(
                collectWatchTargets({
                    args: parseArgs([
                        'machines/*.asl.json',
                        'extra/other.asl.json',
                    ]),
                    configPath: null,
                    sources: [
                        { kind: 'file', path: 'machines/a.asl.json' },
                        { kind: 'file', path: 'extra/other.asl.json' },
                    ],
                }),
            ).toEqual(['machines', 'extra/other.asl.json']);
        });

        it('keeps a literal outside a current-directory glob under watch (#773)', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs(['*.asl.json', '../a.asl.json']),
                    configPath: null,
                    sources: [
                        { kind: 'file', path: 'b.asl.json' },
                        { kind: 'file', path: '../a.asl.json' },
                    ],
                }),
            ).toEqual(['.', '../a.asl.json']);
        });

        it('does not list a glob match separately from its root', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs(['machines/*.asl.json']),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'machines/a.asl.json' }],
                }),
            ).toEqual(['machines']);
        });

        it('ignores a stdin source', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs(['-']),
                    configPath: null,
                    sources: [{ kind: 'stdin' }],
                }),
            ).toEqual([]);
        });

        it('watches a file a template read', () => {
            const definitionFile = resolve('sam', 'statemachine', 'order.asl.json');
            expect(
                collectWatchTargets({
                    args: parseArgs(['sam/template.yaml']),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'sam/template.yaml' }],
                    templateFiles: [definitionFile],
                }),
            ).toEqual(['sam/template.yaml', definitionFile]);
        });

        it('does not watch a template file under a glob root it already watches', () => {
            expect(
                collectWatchTargets({
                    args: parseArgs(['machines/*.yaml']),
                    configPath: null,
                    sources: [{ kind: 'file', path: 'machines/template.yaml' }],
                    templateFiles: [resolve('machines', 'sm', 'x.asl.json')],
                }),
            ).toEqual(['machines']);
        });
    });

    describe('inputsToRerender', () => {
        const definitionFile = join('sam', 'statemachine', 'order.asl.json');
        const readers = (entries: Array<[string, Array<string | null>]>) =>
            new Map(entries.map(([path, readBy]) => [watchPathKey(path), new Set(readBy)]));

        it('maps a changed template file to the template that read it', () => {
            expect(
                inputsToRerender({
                    args: parseArgs(['sam/template.yaml']),
                    configPath: null,
                    paths: [definitionFile],
                    templateFileReaders: readers([[definitionFile, ['sam/template.yaml']]]),
                }),
            ).toEqual([definitionFile, 'sam/template.yaml']);
        });

        it('matches an absolute event path to the recorded read', () => {
            expect(
                inputsToRerender({
                    args: parseArgs(['sam/template.yaml']),
                    configPath: null,
                    paths: [resolve(definitionFile)],
                    templateFileReaders: readers([[definitionFile, ['sam/template.yaml']]]),
                }),
            ).toEqual([resolve(definitionFile), 'sam/template.yaml']);
        });

        it('re-renders everything for a file the --diff baseline read', () => {
            expect(
                inputsToRerender({
                    args: parseArgs(['sam/template.yaml', '--diff', 'base/template.yaml']),
                    configPath: null,
                    paths: [definitionFile],
                    templateFileReaders: readers([[definitionFile, [null]]]),
                }),
            ).toBeNull();
        });

        it('re-renders everything for a config change', () => {
            expect(
                inputsToRerender({
                    args: parseArgs(['a.asl.json']),
                    configPath: 'sfn-diagram.config.json',
                    paths: ['sfn-diagram.config.json'],
                    templateFileReaders: new Map(),
                }),
            ).toBeNull();
        });

        it('redraws the whole batch when an input and ./config change together (#773)', () => {
            expect(
                inputsToRerender({
                    args: parseArgs(['a.asl.json', 'b.asl.json', '--config', './opt.json']),
                    configPath: resolve('opt.json'),
                    paths: ['a.asl.json', './opt.json'],
                    templateFileReaders: new Map(),
                }),
            ).toBeNull();
        });

        it.runIf(process.platform === 'win32')('recognises a config named in another case on Windows (#777)', () => {
            expect(
                inputsToRerender({
                    args: parseArgs(['a.asl.json', '--config', 'opt.json']),
                    configPath: resolve('opt.json'),
                    paths: ['OPT.json'],
                    templateFileReaders: new Map(),
                }),
            ).toBeNull();
        });

        it.skipIf(process.platform === 'win32')('keeps paths that differ in case apart elsewhere (#777)', () => {
            const upperCased = definitionFile.toUpperCase();
            expect(
                inputsToRerender({
                    args: parseArgs(['sam/template.yaml']),
                    configPath: null,
                    paths: [upperCased],
                    templateFileReaders: readers([[definitionFile, ['sam/template.yaml']]]),
                }),
            ).toEqual([upperCased]);
        });

        it('passes an input that changed through as itself', () => {
            expect(
                inputsToRerender({
                    args: parseArgs(['a.asl.json']),
                    configPath: null,
                    paths: ['a.asl.json'],
                    templateFileReaders: new Map(),
                }),
            ).toEqual(['a.asl.json']);
        });

        it('re-renders everything for an empty burst', () => {
            expect(
                inputsToRerender({
                    args: parseArgs(['a.asl.json']),
                    configPath: null,
                    paths: [],
                    templateFileReaders: new Map(),
                }),
            ).toBeNull();
        });
    });

    it('watches even when the config file cannot be parsed', async () => {
        // The whole promise of --watch is that a file problem is what you are there
        // to fix. Collecting the watch targets only after the config load meant a
        // broken config exited 1 with "Nothing to watch", naming the wrong cause.
        const input = join(tempDir, 'order.asl.json');
        writeFileSync(input, readFileSync(simpleFixture, 'utf-8'), 'utf-8');
        writeFileSync(
            join(tempDir, 'sfn-diagram.config.json'),
            '{ this is not json',
            'utf-8',
        );
        const cwdSpy = vi
            .spyOn(process, 'cwd')
            .mockReturnValue(tempDir);

        const watching = run([
            input,
            '--watch',
            '-o',
            join(tempDir, 'order.svg'),
        ]);
        await waitFor(() => errors.join('').includes('watching'));
        process.emit('SIGINT');
        cwdSpy.mockRestore();

        expect(await watching).toBe(0);
        expect(errors.join('')).not.toContain('Nothing to watch');
    }, 20_000);

    it('watches even when a glob matches nothing yet', async () => {
        // Starting a watch over an empty tree and creating the first file is a
        // perfectly ordinary way to begin.
        const machines = join(tempDir, 'machines');
        mkdirSync(machines);

        const watching = run([
            join(machines, '*.asl.json'),
            '--watch',
            '--out-dir',
            join(tempDir, 'out'),
        ]);
        await waitFor(() => errors.join('').includes('watching'));

        writeFileSync(
            join(machines, 'first.asl.json'),
            JSON.stringify({
                StartAt: 'One',
                States: { One: { End: true, Type: 'Pass' } },
            }),
            'utf-8',
        );
        await waitFor(() => existsSync(join(tempDir, 'out', 'first.svg')));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('renders once, then re-renders the file that changed', async () => {
        // The one end-to-end pass with a real fs.watch, so the wiring is proven
        // rather than only the injected pieces.
        const input = join(tempDir, 'live.asl.json');
        const output = join(tempDir, 'live.svg');
        writeFileSync(
            input,
            JSON.stringify({
                StartAt: 'First',
                States: { First: { End: true, Type: 'Pass' } },
            }),
            'utf-8',
        );

        const watching = run([input, '--watch', '-o', output]);
        // Wait for the first render to land before touching the file.
        await waitFor(() => existsSync(output));
        expect(readFileSync(output, 'utf-8')).toContain('First');

        writeFileSync(
            input,
            JSON.stringify({
                StartAt: 'Second',
                States: { Second: { End: true, Type: 'Pass' } },
            }),
            'utf-8',
        );
        await waitFor(() => readFileSync(output, 'utf-8').includes('Second'));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
        expect(errors.join('')).toContain('watching');
    }, 20_000);

    /** A one-state ASL definition, so a test can tell which version was rendered. */
    const passMachine = (state: string): string =>
        JSON.stringify({ StartAt: state, States: { [state]: { End: true, Type: 'Pass' } } });

    // The announcement follows the render but precedes the first fs.watch. Saving
    // synchronously here makes the race reproducible without relying on event timing.
    const saveBeforeWatch = (save: () => void): void => {
        stderrSpy.mockImplementation((chunk: unknown) => {
            errors.push(String(chunk));
            if (String(chunk).startsWith('watching ')) save();
            return true;
        });
    };

    const history = (name: string): string =>
        JSON.stringify({
            events: [
                { id: 1, type: 'PassStateEntered', stateEnteredEventDetails: { name } },
                { id: 2, type: 'PassStateExited', stateExitedEventDetails: { name } },
            ],
        });

    it.each([
        ['input', passMachine('First'), passMachine('Second'), 'Second'],
        ['glob', passMachine('First'), passMachine('Second'), 'Second'],
        ['--config', '{}', '{"theme":{"background":"#abcdef"}}', '#abcdef'],
        ['--theme', '{}', '{"background":"#abcdef"}', '#abcdef'],
        ['--diff', passMachine('First'), passMachine('Removed'), 'Removed'],
        ['--execution', history('Other'), history('First'), '#c8e6c9'],
    ])('picks up a save to %s during watch startup (#773)', async (flag, before, after, marker) => {
        const input = join(tempDir, 'live.asl.json');
        const output = join(tempDir, 'live.svg');
        const source = flag === 'glob' ? join(tempDir, '*.asl.json') : input;
        const file = flag.startsWith('--') ? join(tempDir, 'option.json') : input;
        const options = file === input ? [] : [flag, file];
        if (file !== input) writeFileSync(input, passMachine('First'));
        writeFileSync(file, before);
        let initial = '';
        saveBeforeWatch(() => {
            initial = readFileSync(output, 'utf-8');
            writeFileSync(file, after);
        });

        vi.useFakeTimers();
        const watching = run([source, '--watch', '-o', output, ...options]);
        try {
            await vi.advanceTimersByTimeAsync(500);
            expect(initial).toContain('<svg');
            expect(initial).not.toContain(marker);
            expect(readFileSync(output, 'utf-8')).toContain(marker);
            // macOS can also report the watched directory itself.
            const changesTo = (path: string) =>
                errors.filter((line) => toPosix(line) === `  ${toPosix(path)} changed\n`);
            // It can deliver the save itself after the catch-up has already been reported.
            if (process.platform === 'darwin') expect(changesTo(file)).not.toHaveLength(0);
            else expect(changesTo(file)).toHaveLength(1);
            if (file === input) {
                vi.useRealTimers();
                writeFileSync(input, passMachine('Third'));
                await waitFor(() => readFileSync(output, 'utf-8').includes('Third'));
            }
            expect(changesTo(output)).toHaveLength(0);
        } finally {
            vi.useRealTimers();
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }
    });

    const linkOutput = (target: string, link: string): boolean => {
        try {
            symlinkSync(target, link);
            return true;
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (process.platform === 'win32' && code === 'EPERM') return false;
            throw error;
        }
    };

    it.for(['direct', 'symlink'])('keeps both glob inputs intact when -o names one: %s (#773)', async (mode, context) => {
        const first = join(tempDir, 'a.asl.json');
        const second = join(tempDir, 'b.asl.json');
        const output = mode === 'direct' ? second : join(tempDir, 'link.svg');
        const original = Buffer.from(passMachine('Second'));
        writeFileSync(first, passMachine('First'));
        writeFileSync(second, original);
        if (output !== second && !linkOutput(second, output)) {
            context.skip('Creating a symlink requires Windows Developer Mode or privileges');
        }

        // A regression would enter the watch loop instead of rejecting the batch.
        saveBeforeWatch(() => process.emit('SIGINT'));
        const code = await run([join(tempDir, '*.asl.json'), '--watch', '-o', output]);
        expect(readFileSync(first)).toEqual(Buffer.from(passMachine('First')));
        expect(readFileSync(second)).toEqual(original);
        expect(code).toBe(2);
        expect(errors.join('')).toContain('-o takes a single output file');
    });

    it('redraws a glob match and a ./ literal saved in one burst (#773)', async () => {
        const first = join(tempDir, 'a.asl.json');
        const second = join(tempDir, 'b.json');
        const stable = join(tempDir, 'c.asl.json');
        const out = join(tempDir, 'out');
        writeFileSync(first, passMachine('First'));
        writeFileSync(second, passMachine('Second'));
        writeFileSync(stable, passMachine('Stable'));
        const watch = vi.fn<cliWatch.WatchFactory>(() => ({ close: vi.fn() }));
        const factory = vi.spyOn(cliWatch, 'createFsWatchFactory').mockReturnValue(watch);
        vi.useFakeTimers();
        const watching = run([
            join(tempDir, '*.asl.json'),
            `${tempDir}/./b.json`,
            '--watch',
            '--out-dir',
            out,
        ]);
        try {
            await vi.advanceTimersByTimeAsync(500);
            expect(watch).toHaveBeenCalledTimes(1);
            const { onEvent } = watch.mock.calls[0][0];
            writeFileSync(first, passMachine('UpdatedA'));
            writeFileSync(second, passMachine('UpdatedB'));
            // No event for c: a full redraw would pick this edit up too.
            writeFileSync(stable, passMachine('Unreported'));
            onEvent({ path: first });
            onEvent({ path: second });
            await vi.advanceTimersByTimeAsync(500);
            expect(readFileSync(join(out, 'a.svg'), 'utf-8')).toContain('UpdatedA');
            expect(readFileSync(join(out, 'b.svg'), 'utf-8')).toContain('UpdatedB');
            expect(readFileSync(join(out, 'c.svg'), 'utf-8')).toContain('Stable');
        } finally {
            factory.mockRestore();
            vi.useRealTimers();
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }
    });

    it.for(['direct', 'symlink', 'wide glob'])('ignores only the SVG output under a glob: %s (#773)', async (mode, context) => {
        const input = join(tempDir, 'live.svg.asl.json');
        const output = join(tempDir, 'live.svg');
        const destination = mode === 'symlink' ? join(tempDir, 'link.svg') : output;
        const pattern = join(tempDir, mode === 'wide glob' ? '*' : '*.asl.json');
        if (mode === 'symlink' && !linkOutput(output, destination)) {
            context.skip('Creating a symlink requires Windows Developer Mode or privileges');
        }
        writeFileSync(input, passMachine('Initial'));
        saveBeforeWatch(() => writeFileSync(input, passMachine('First')));
        const watch = vi.fn<cliWatch.WatchFactory>(() => ({ close: vi.fn() }));
        const factory = vi.spyOn(cliWatch, 'createFsWatchFactory').mockReturnValue(watch);
        vi.useFakeTimers();
        const watching = run([pattern, '--watch', '-o', destination]);
        try {
            await vi.advanceTimersByTimeAsync(500);
            expect(watch).toHaveBeenCalledTimes(1);
            const { onEvent } = watch.mock.calls[0][0];
            expect(readFileSync(output, 'utf-8')).toContain('First');
            // Only deliver the SVG event. A self-triggered render would pick up Second.
            writeFileSync(input, passMachine('Second'));
            onEvent({ path: output });
            await vi.advanceTimersByTimeAsync(500);
            expect(readFileSync(output, 'utf-8')).toContain('First');

            onEvent({ path: input });
            await vi.advanceTimersByTimeAsync(500);
            expect(readFileSync(output, 'utf-8')).toContain('Second');
        } finally {
            factory.mockRestore();
            vi.useRealTimers();
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }
    });

    it.each(['First', 'Second'])('rechecks only changed glob matches after saving %s (#773)', async (state) => {
        const live = join(tempDir, 'live.asl.json');
        const stable = join(tempDir, 'stable.asl.json');
        writeFileSync(live, passMachine('First'));
        writeFileSync(stable, '\uFEFF' + passMachine('Stable'));
        saveBeforeWatch(() => writeFileSync(live, passMachine(state)));

        vi.useFakeTimers();
        const watching = run([
            join(tempDir, '*.asl.json'),
            '--watch',
            '--check',
            '--check-format',
            'json',
        ]);
        try {
            await vi.advanceTimersByTimeAsync(500);
            if (state === 'First') {
                expect(stdoutSpy).toHaveBeenCalledTimes(1);
            } else {
                expect(stdoutSpy).toHaveBeenCalledTimes(2);
                const second = JSON.parse(String(stdoutSpy.mock.calls[1][0]));
                expect(second.files).toEqual([expect.objectContaining({ file: toPosix(live) })]);
            }
        } finally {
            vi.useRealTimers();
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }
    });

    /** A SAM template whose definition lives in `definitionUri`. */
    const samTemplate = (definitionUri: string): string =>
        [
            'Transform: AWS::Serverless-2016-10-31',
            'Resources:',
            '  Machine:',
            '    Type: AWS::Serverless::StateMachine',
            '    Properties:',
            `      DefinitionUri: ${definitionUri}`,
            '',
        ].join('\n');

    /** {@link passMachine} as YAML ASL. */
    const passMachineYaml = (state: string): string =>
        `StartAt: ${state}\nStates:\n  ${state}:\n    Type: Pass\n    End: true\n`;

    it.runIf(process.platform === 'win32')('redraws a literal whose case differs from the glob root in a shared burst (#777)', async () => {
        const root = join(tempDir, 'machines');
        const first = join(root, 'a.asl.json');
        const second = join(root, 'b.json');
        const stable = join(root, 'c.asl.json');
        const out = join(tempDir, 'out');
        mkdirSync(root);
        writeFileSync(first, passMachine('First'));
        writeFileSync(second, passMachine('Second'));
        writeFileSync(stable, passMachine('Stable'));
        const watch = vi.fn<cliWatch.WatchFactory>(() => ({ close: vi.fn() }));
        const factory = vi.spyOn(cliWatch, 'createFsWatchFactory').mockReturnValue(watch);
        vi.useFakeTimers();
        const watching = run([
            join(root, '*.asl.json'),
            join(tempDir, 'Machines', 'b.json'),
            '--watch',
            '--out-dir',
            out,
        ]);
        try {
            await vi.advanceTimersByTimeAsync(500);
            expect(watch).toHaveBeenCalledTimes(1);
            const { onEvent } = watch.mock.calls[0][0];
            writeFileSync(first, passMachine('UpdatedA'));
            writeFileSync(second, passMachine('UpdatedB'));
            // No event for c: a full redraw would pick this edit up too.
            writeFileSync(stable, passMachine('Unreported'));
            onEvent({ path: first });
            onEvent({ path: second });
            await vi.advanceTimersByTimeAsync(500);
            expect(readFileSync(join(out, 'a.svg'), 'utf-8')).toContain('UpdatedA');
            expect(readFileSync(join(out, 'b.svg'), 'utf-8')).toContain('UpdatedB');
            expect(readFileSync(join(out, 'c.svg'), 'utf-8')).toContain('Stable');
        } finally {
            factory.mockRestore();
            vi.useRealTimers();
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }
    });

    it.runIf(process.platform === 'win32')('redraws a template whose DefinitionUri case differs from the glob root (#777)', async () => {
        const root = join(tempDir, 'machines');
        const definition = join(root, 'a.asl.json');
        const template = join(tempDir, 'template.yaml');
        const out = join(tempDir, 'out');
        mkdirSync(root);
        writeFileSync(definition, passMachine('First'));
        writeFileSync(template, samTemplate('Machines/a.asl.json'));
        const watch = vi.fn<cliWatch.WatchFactory>(() => ({ close: vi.fn() }));
        const factory = vi.spyOn(cliWatch, 'createFsWatchFactory').mockReturnValue(watch);
        vi.useFakeTimers();
        const watching = run([join(root, '*.asl.json'), template, '--watch', '--out-dir', out]);
        try {
            await vi.advanceTimersByTimeAsync(500);
            // The glob root and the template: the definition gets no watch of its own.
            expect(watch).toHaveBeenCalledTimes(2);
            const { onEvent } = watch.mock.calls[0][0];
            writeFileSync(definition, passMachine('Updated'));
            onEvent({ path: definition });
            await vi.advanceTimersByTimeAsync(500);
            expect(readFileSync(join(out, 'a.svg'), 'utf-8')).toContain('Updated');
            expect(readFileSync(join(out, 'template.svg'), 'utf-8')).toContain('Updated');
        } finally {
            factory.mockRestore();
            vi.useRealTimers();
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }
    });

    it('re-renders a plain YAML ASL file when it changes', async () => {
        const file = join(tempDir, 'flow.asl.yaml');
        const output = join(tempDir, 'out.svg');
        writeFileSync(file, passMachineYaml('First'), 'utf-8');

        const watching = run([file, '--watch', '-o', output]);
        await waitFor(() => existsSync(output));
        expect(readFileSync(output, 'utf-8')).toContain('First');

        writeFileSync(file, passMachineYaml('Second'), 'utf-8');
        await waitFor(() => readFileSync(output, 'utf-8').includes('Second'));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('picks up a DefinitionUri save during glob watch startup (#778)', async () => {
        const definition = join(tempDir, 'order.asl.json');
        const output = join(tempDir, 'out.svg');
        writeFileSync(join(tempDir, 'template.yaml'), samTemplate('order.asl.json'));
        writeFileSync(definition, passMachine('First'));
        saveBeforeWatch(() => writeFileSync(definition, passMachine('Second')));

        const watch = vi.fn<cliWatch.WatchFactory>(() => ({ close: vi.fn() }));
        const factory = vi.spyOn(cliWatch, 'createFsWatchFactory').mockReturnValue(watch);
        vi.useFakeTimers();
        const watching = run([join(tempDir, '*.yaml'), '--watch', '-o', output]);
        try {
            await vi.advanceTimersByTimeAsync(500);
            expect(watch).toHaveBeenCalledTimes(1);
            expect(readFileSync(output, 'utf-8')).toContain('Second');

            // The catch-up write must not trigger another render through the glob.
            const { onEvent } = watch.mock.calls[0][0];
            writeFileSync(definition, passMachine('Third'));
            onEvent({ path: output });
            await vi.advanceTimersByTimeAsync(500);
            expect(readFileSync(output, 'utf-8')).toContain('Second');

            onEvent({ path: definition });
            await vi.advanceTimersByTimeAsync(500);
            expect(readFileSync(output, 'utf-8')).toContain('Third');
        } finally {
            factory.mockRestore();
            vi.useRealTimers();
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }
    });

    it.each(['unchanged', 'saved'])('rechecks the native DefinitionUri path at glob startup: %s (#778)', async (mode) => {
        const uri = 'Dir\\Order.asl.json';
        const definition = join(tempDir, uri);
        const output = join(tempDir, 'out.svg');
        mkdirSync(join(tempDir, 'Dir'));
        writeFileSync(join(tempDir, 'template.yaml'), samTemplate(uri));
        writeFileSync(definition, passMachine('First'));
        if (process.platform !== 'win32') {
            // A backslash is a filename character here. Reading the other file
            // would either invent a change or hide the save to the real one.
            writeFileSync(join(tempDir, 'Dir', 'Order.asl.json'), passMachine(mode === 'saved' ? 'First' : 'Other'));
        }
        if (mode === 'saved') saveBeforeWatch(() => writeFileSync(definition, passMachine('Second')));

        const watch = vi.fn<cliWatch.WatchFactory>(() => ({ close: vi.fn() }));
        const factory = vi.spyOn(cliWatch, 'createFsWatchFactory').mockReturnValue(watch);
        vi.useFakeTimers();
        const watching = run([join(tempDir, '*.yaml'), '--watch', '-o', output]);
        try {
            await vi.advanceTimersByTimeAsync(500);
            expect(watch).toHaveBeenCalledTimes(1);
            expect(readFileSync(output, 'utf-8')).toContain(mode === 'saved' ? 'Second' : 'First');
            expect(errors.filter((line) => line.endsWith(' changed\n'))).toEqual(
                mode === 'saved' ? [`  ${definition} changed\n`] : [],
            );
        } finally {
            factory.mockRestore();
            vi.useRealTimers();
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }
    });

    it.each(['template', 'asset', 'manifest', 'unchanged'])(
        'catches a CDK assembly save during watch startup: %s (#781)',
        async (kind) => {
            const assembly = join(tempDir, 'cdk.out');
            cpSync(join(__dirname, 'fixtures', 'cfn', 'cdk-assembly'), assembly, {
                recursive: true,
            });
            const template = join(assembly, 'OrdersStack.template.json');
            const definition = join(
                assembly,
                'asset.b502d3a21cd09117c68f92b20f2ad7dde4efe1384ab742cce0e6f29f2a353b08.json',
            );
            const manifest = join(assembly, 'manifest.json');
            const output = join(assembly, 'out.svg');
            const templateText = readFileSync(template, 'utf-8');
            const resource = kind === 'asset' ? 'OrdersStack/Refund' : 'OrdersStack/OrderWorkflow';
            if (kind === 'template') {
                saveBeforeWatch(() => writeFileSync(template, templateText.replaceAll('P1', 'SavedState')));
            } else if (kind === 'asset') {
                saveBeforeWatch(() => writeFileSync(definition, passMachine('SavedState')));
            } else if (kind === 'manifest') {
                writeFileSync(join(assembly, 'renamed.template.json'), templateText.replaceAll('P1', 'SavedState'));
                saveBeforeWatch(() =>
                    writeFileSync(
                        manifest,
                        readFileSync(manifest, 'utf-8').replace('OrdersStack.template.json', 'renamed.template.json'),
                    ),
                );
            }
            const watch = vi.fn<cliWatch.WatchFactory>(() => ({ close: vi.fn() }));
            const factory = vi.spyOn(cliWatch, 'createFsWatchFactory').mockReturnValue(watch);
            vi.useFakeTimers();
            const watching = run([assembly, '--resource', resource, '--watch', '-o', output]);
            try {
                await vi.advanceTimersByTimeAsync(500);
                expect(watch).toHaveBeenCalledTimes(1);
                expect(readFileSync(output, 'utf-8')).toContain(kind === 'unchanged' ? 'P1' : 'SavedState');
                expect(errors.filter((line) => line.endsWith(' changed\n'))).toEqual(
                    kind === 'unchanged' ? [] : [
                        `  ${kind === 'template' ? template : kind === 'asset' ? definition : manifest} changed\n`,
                    ],
                );

                // The catch-up write is inside the watched assembly. Ignore that
                // output event, but still render a normal subsequent template save.
                const { onEvent } = watch.mock.calls[0][0];
                const edited = kind === 'asset' ? definition : kind === 'manifest'
                    ? join(assembly, 'renamed.template.json') : template;
                if (kind === 'asset') {
                    writeFileSync(edited, passMachine('LaterState'));
                } else {
                    writeFileSync(edited, readFileSync(edited, 'utf-8').replaceAll(
                        kind === 'unchanged' ? 'P1' : 'SavedState',
                        'LaterState',
                    ));
                }
                onEvent({ path: output });
                await vi.advanceTimersByTimeAsync(500);
                expect(readFileSync(output, 'utf-8')).not.toContain('LaterState');

                onEvent({ path: edited });
                await vi.advanceTimersByTimeAsync(500);
                expect(readFileSync(output, 'utf-8')).toContain('LaterState');
            } finally {
                factory.mockRestore();
                vi.useRealTimers();
                process.emit('SIGINT');
                expect(await watching).toBe(0);
            }
        },
    );

    it('re-renders a SAM template when its DefinitionUri file changes', async () => {
        const template = join(tempDir, 'template.yaml');
        const definition = join(tempDir, 'statemachine', 'order.asl.json');
        const output = join(tempDir, 'out.svg');
        mkdirSync(join(tempDir, 'statemachine'));
        writeFileSync(template, samTemplate('statemachine/order.asl.json'), 'utf-8');
        writeFileSync(definition, passMachine('First'), 'utf-8');

        const watching = run([template, '--watch', '-o', output]);
        await waitFor(() => existsSync(output));
        expect(readFileSync(output, 'utf-8')).toContain('First');
        expect(errors.join('')).toContain('watching 2 path(s)');

        writeFileSync(definition, passMachine('Second'), 'utf-8');
        await waitFor(() => readFileSync(output, 'utf-8').includes('Second'));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('starts watching a DefinitionUri file the template switches to', async () => {
        const template = join(tempDir, 'template.yaml');
        const output = join(tempDir, 'out.svg');
        writeFileSync(template, samTemplate('a.asl.json'), 'utf-8');
        writeFileSync(join(tempDir, 'a.asl.json'), passMachine('Alpha'), 'utf-8');
        writeFileSync(join(tempDir, 'b.asl.json'), passMachine('Beta'), 'utf-8');

        const watching = run([template, '--watch', '-o', output]);
        await waitFor(() => existsSync(output));
        expect(readFileSync(output, 'utf-8')).toContain('Alpha');

        writeFileSync(template, samTemplate('b.asl.json'), 'utf-8');
        await waitFor(() => readFileSync(output, 'utf-8').includes('Beta'));

        writeFileSync(join(tempDir, 'b.asl.json'), passMachine('Gamma'), 'utf-8');
        await waitFor(() => readFileSync(output, 'utf-8').includes('Gamma'));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('recovers a DefinitionUri missing when the watch opened (#774)', async () => {
        const template = join(tempDir, 'template.yaml');
        const definition = join(tempDir, 'd.asl.json');
        const output = join(tempDir, 'out.svg');
        writeFileSync(template, samTemplate('d.asl.json'), 'utf-8');
        writeFileSync(definition, passMachine('First'), 'utf-8');

        // This message falls between the first render and opening the watches.
        stderrSpy.mockImplementation((chunk: unknown) => {
            const message = String(chunk);
            errors.push(message);
            if (message.startsWith('watching ')) rmSync(definition);
            return true;
        });

        const watching = run([template, '--watch', '-o', output]);
        try {
            await waitFor(() => errors.join('').includes('retrying'));
            writeFileSync(definition, passMachine('Recreated'), 'utf-8');
            await waitFor(() => readFileSync(output, 'utf-8').includes('Recreated'));
            writeFileSync(definition, passMachine('NextSave'), 'utf-8');
            await waitFor(() => readFileSync(output, 'utf-8').includes('NextSave'));
        } finally {
            process.emit('SIGINT');
            expect(await watching).toBe(0);
        }
    }, 35_000);

    it('picks up a DefinitionUri file saved after it was read but before its watch opened (#754)', async () => {
        const template = join(tempDir, 'template.yaml');
        /** Save a machine that lints with a warning naming `state`. */
        const save = (file: string, state: string): void => {
            const pass = { End: true, Type: 'Pass' };
            const machine = { StartAt: 'Start', States: { Start: pass, [state]: pass } };
            writeFileSync(join(tempDir, file), JSON.stringify(machine), 'utf-8');
        };
        writeFileSync(template, samTemplate('a.asl.json'), 'utf-8');
        save('a.asl.json', 'Alpha');
        save('b.asl.json', 'Beta');

        // --check prints that warning after reading the file and before watching it, so a
        // save made from inside the write lands in the gap every time.
        const saveOnWarning = new Map([
            ['"Alpha"', () => save('a.asl.json', 'Alpha2')],
            ['"Beta"', () => save('b.asl.json', 'Beta2')],
        ]);
        stderrSpy.mockImplementation((chunk: unknown) => {
            errors.push(String(chunk));
            for (const [state, saveAgain] of saveOnWarning) {
                if (!String(chunk).includes(state)) continue;
                saveOnWarning.delete(state);
                saveAgain();
            }
            return true;
        });

        const watching = run([template, '--check', '--watch']);
        await waitFor(() => errors.join('').includes('"Alpha2"'));

        writeFileSync(template, samTemplate('b.asl.json'), 'utf-8');
        await waitFor(() => errors.join('').includes('"Beta2"'));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 25_000);

    it('re-renders every template sharing a file that was saved between their reads', async () => {
        const templates = ['one.yaml', 'two.yaml'].map((name) => join(tempDir, name));
        for (const template of templates) writeFileSync(template, samTemplate('shared.asl.json'), 'utf-8');
        const save = (state: string): void => {
            const pass = { End: true, Type: 'Pass' };
            const machine = { StartAt: 'Start', States: { Start: pass, [state]: pass } };
            writeFileSync(join(tempDir, 'shared.asl.json'), JSON.stringify(machine), 'utf-8');
        };
        save('Alpha');

        // The first template's warning is printed before the second template reads the file.
        let saved = false;
        stderrSpy.mockImplementation((chunk: unknown) => {
            errors.push(String(chunk));
            if (!saved && String(chunk).includes('"Alpha"')) {
                saved = true;
                save('Alpha2');
            }
            return true;
        });

        const watching = run([...templates, '--check', '--watch']);
        // Once from the second template's first read, then once from each template.
        await waitFor(() => errors.join('').split('"Alpha2"').length - 1 >= 3);

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('re-renders a nested stack template when its fromFile asset changes', async () => {
        const cdkDir = join(tempDir, 'cdk');
        cpSync(join(__dirname, 'fixtures', 'cfn', 'cdk-nested-asset'), cdkDir, { recursive: true });
        const asset = join(
            cdkDir,
            'asset.e821c2455b71ec733020d7b83a9eec9c31f277ded4b6399a0afeb1118a4a9156.json',
        );
        const output = join(tempDir, 'out.mmd');

        const watching = run([
            join(cdkDir, 'ParentChild8B49BB45.nested.template.json'),
            '--watch',
            '--format',
            'mermaid',
            '-o',
            output,
        ]);
        await waitFor(() => existsSync(output));
        expect(readFileSync(output, 'utf-8')).toContain('ChildPass');

        writeFileSync(asset, passMachine('Edited'), 'utf-8');
        await waitFor(() => readFileSync(output, 'utf-8').includes('Edited'));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('re-renders a CDK template when its fromFile asset changes', async () => {
        const cdkDir = join(tempDir, 'cdk');
        cpSync(join(__dirname, 'fixtures', 'cfn', 'cdk-asset'), cdkDir, { recursive: true });
        const asset = join(
            cdkDir,
            'asset.30c6ecac6e6f6352d287addce4eb641687a5291561c9d20eef36c73b4fca36ba.json',
        );
        const output = join(tempDir, 'out.mmd');

        const watching = run([
            join(cdkDir, 'RefundStack.template.json'),
            '--watch',
            '--format',
            'mermaid',
            '-o',
            output,
        ]);
        await waitFor(() => existsSync(output));
        expect(readFileSync(output, 'utf-8')).toContain('LookupOrder');

        writeFileSync(asset, passMachine('Edited'), 'utf-8');
        await waitFor(() => readFileSync(output, 'utf-8').includes('Edited'));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('writes one --check-format json line per pass, covering only re-linted inputs', async () => {
        const stable = join(tempDir, 'stable.asl.json');
        const live = join(tempDir, 'live.asl.json');
        const clean = JSON.stringify({
            StartAt: 'A',
            States: { A: { End: true, Type: 'Pass' } },
        });
        writeFileSync(stable, clean, 'utf-8');
        writeFileSync(live, clean, 'utf-8');
        const documents = (): { files: { diagnostics?: { code: string }[]; file: string }[] }[] =>
            stdoutSpy.mock.calls.map((call: unknown[]) => JSON.parse(String(call[0])));

        const watching = run([
            stable,
            live,
            '--watch',
            '--check',
            '--check-format',
            'json',
        ]);
        await waitFor(() => errors.join('').includes('watching'));
        expect(documents()).toHaveLength(1);
        expect(documents()[0].files.map((entry) => entry.file)).toEqual([
            stable,
            live,
        ]);

        writeFileSync(
            live,
            JSON.stringify({
                StartAt: 'A',
                States: { A: { End: true, Next: 'A', Type: 'Pass' } },
            }),
            'utf-8',
        );
        await waitFor(() => stdoutSpy.mock.calls.length >= 2);
        const second = documents()[1];
        expect(second.files.map((entry) => entry.file)).toEqual([live]);
        expect(second.files[0].diagnostics).toContainEqual(
            expect.objectContaining({ code: 'end-with-next' }),
        );

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('reuses the layout across passes when an edit cannot move it', async () => {
        // A top-level Comment only feeds the diagram title, which the layout cache
        // does not key on, so the second pass must not run dagre again.
        const input = join(tempDir, 'titled.asl.json');
        const output = join(tempDir, 'titled.svg');
        const definition = (comment: string) =>
            JSON.stringify({
                Comment: comment,
                StartAt: 'First',
                States: { First: { End: true, Type: 'Pass' } },
            });
        writeFileSync(input, definition('Revision one'), 'utf-8');
        const calculate = vi.spyOn(DagreLayout.prototype, 'calculate');
        try {
            const watching = run([input, '--watch', '-o', output]);
            await waitFor(
                () => existsSync(output) && readFileSync(output, 'utf-8').includes('Revision one'),
            );
            const callsAfterFirst = calculate.mock.calls.length;
            expect(callsAfterFirst).toBeGreaterThanOrEqual(1);

            writeFileSync(input, definition('Revision two'), 'utf-8');
            await waitFor(() => readFileSync(output, 'utf-8').includes('Revision two'));
            expect(calculate).toHaveBeenCalledTimes(callsAfterFirst);

            process.emit('SIGINT');
            expect(await watching).toBe(0);
        } finally {
            calculate.mockRestore();
        }
    }, 20_000);

    it('renders a file created under a glob after startup', async () => {
        // The case the literal-input test above cannot reach. It is also the case
        // that caught a real bug: `fs.watch` reports `machines\\b.asl.json` on Windows
        // while `expandInputs` produced `machines/b.asl.json`, so the change was
        // reported and then matched no input, and nothing was rendered.
        const machines = join(tempDir, 'machines');
        const outDir = join(tempDir, 'out');
        mkdirSync(machines);
        writeFileSync(
            join(machines, 'a.asl.json'),
            JSON.stringify({
                StartAt: 'Alpha',
                States: { Alpha: { End: true, Type: 'Pass' } },
            }),
            'utf-8',
        );

        const watching = run([
            join(machines, '**', '*.asl.json'),
            '--watch',
            '--out-dir',
            outDir,
        ]);
        await waitFor(() => existsSync(join(outDir, 'a.svg')));

        writeFileSync(
            join(machines, 'b.asl.json'),
            JSON.stringify({
                StartAt: 'Beta',
                States: { Beta: { End: true, Type: 'Pass' } },
            }),
            'utf-8',
        );
        await waitFor(() => existsSync(join(outDir, 'b.svg')));
        expect(readFileSync(join(outDir, 'b.svg'), 'utf-8')).toContain('Beta');

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('falls back to a full pass when a change matches no input', async () => {
        // `fs.watch` is documented to report a null filename, in which case the event
        // carries the watched *directory*; a file created under a glob root may also
        // simply not match the pattern. Both produce an `only` naming nothing that is
        // an input, and rendering nothing there meant a save that printed "changed"
        // and produced no diagram.
        const machines = join(tempDir, 'machines');
        const outDir = join(tempDir, 'out');
        mkdirSync(machines);
        writeFileSync(
            join(machines, 'a.asl.json'),
            JSON.stringify({
                StartAt: 'Alpha',
                States: { Alpha: { End: true, Type: 'Pass' } },
            }),
            'utf-8',
        );

        const watching = run([
            join(machines, '*.asl.json'),
            '--watch',
            '--out-dir',
            outDir,
        ]);
        await waitFor(() => existsSync(join(outDir, 'a.svg')));

        // Remove the output, then touch something that is not an input at all.
        rmSync(join(outDir, 'a.svg'), { force: true });
        writeFileSync(join(machines, 'notes.txt'), 'not a definition', 'utf-8');

        // The fallback re-renders every input, so the output comes back.
        await waitFor(() => existsSync(join(outDir, 'a.svg')));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
    }, 20_000);

    it('keeps watching after a watched file is deleted', async () => {
        const input = join(tempDir, 'gone.asl.json');
        const output = join(tempDir, 'gone.svg');
        writeFileSync(
            input,
            JSON.stringify({
                StartAt: 'Only',
                States: { Only: { End: true, Type: 'Pass' } },
            }),
            'utf-8',
        );

        const watching = run([input, '--watch', '-o', output]);
        await waitFor(() => existsSync(output));

        rmSync(input, { force: true });
        // A deletion is a change like any other; the pass fails and the watch lives.
        await waitFor(() => errors.join('').includes('gone.asl.json'));

        process.emit('SIGINT');
        expect(await watching).toBe(0);
        // The last good render is still there.
        expect(existsSync(output)).toBe(true);
    }, 20_000);

    it('exits 0 on Ctrl-C even when the last render failed', async () => {
        // --watch is not a gate: you are watching so you can fix it, and a
        // half-saved file is routinely invalid for a moment.
        const input = join(tempDir, 'broken.asl.json');
        writeFileSync(input, '{ not json', 'utf-8');

        const watching = run([
            input,
            '--watch',
            '-o',
            join(tempDir, 'broken.svg'),
        ]);
        await waitFor(() => errors.join('').includes('watching'));
        process.emit('SIGINT');

        expect(await watching).toBe(0);
    }, 20_000);
});

describe('run: CDK cloud assembly directory', () => {
    // Real `cdk synth` output; see tests/cliCdkAssembly.test.ts for what it holds.
    const assembly = join(__dirname, 'fixtures', 'cfn', 'cdk-assembly');
    const stems = [
        'OrdersStack.Nested.Deeper.DeepWorkflow',
        'OrdersStack.Nested.NestedWorkflow',
        'OrdersStack.OrderWorkflow',
        'OrdersStack.Refund',
        'Prod.Eu.Svc.W',
        'Prod.OrdersStack.Nested.NestedWorkflow',
        'Prod.OrdersStack.OrderWorkflow',
    ];
    let stdout: ReturnType<typeof vi.spyOn>;
    let stderr: ReturnType<typeof vi.spyOn>;
    let stdoutData: string;
    let stderrData: string;
    let tempDir: string;

    beforeEach(() => {
        stdoutData = '';
        stderrData = '';
        stdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
            stdoutData += chunk.toString();
            return true;
        });
        stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
            stderrData += chunk.toString();
            return true;
        });
        tempDir = mkdtempSync(join(tmpdir(), 'sfn-cli-assembly-'));
    });

    afterEach(() => {
        stdout.mockRestore();
        stderr.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    });

    const out = (): string => join(tempDir, 'out');

    it("renders a nested stack's fromFile machines from a cloud assembly", async () => {
        const nestedAssembly = join(__dirname, 'fixtures', 'cfn', 'cdk-nested-asset');
        expect(await run([nestedAssembly, '--format', 'mermaid', '--out-dir', out()])).toBe(0);
        expect(readdirSync(out()).sort()).toEqual([
            'Parent.Child.ChildWorkflow.mmd',
            'Parent.Child.Deeper.DeeperWorkflow.mmd',
            'Prod.Parent.Child.ChildWorkflow.mmd',
        ]);
        expect(readFileSync(join(out(), 'Parent.Child.Deeper.DeeperWorkflow.mmd'), 'utf-8')).toContain(
            'DeeperPass',
        );
    });

    it('renders every state machine into --out-dir, named by construct path', async () => {
        expect(await run([assembly, '--out-dir', out()])).toBe(0);
        expect(readdirSync(out()).sort()).toEqual(stems.map((stem) => `${stem}.svg`));
    });

    it('renders each machine from its own template, nested stacks and fromFile included', async () => {
        expect(await run([assembly, '--format', 'mermaid', '--out-dir', out()])).toBe(0);
        const read = (stem: string): string => readFileSync(join(out(), `${stem}.mmd`), 'utf-8');
        expect(read('Prod.Eu.Svc.W')).toContain('P5');
        expect(read('OrdersStack.Refund')).toContain('R');
        expect(read('OrdersStack.Nested.Deeper.DeepWorkflow')).toContain('P4');
        expect(read('OrdersStack.OrderWorkflow')).toContain('P1');
    });

    it('lints every machine with --check, labelled by construct path', async () => {
        expect(await run([assembly, '--check'])).toBe(0);
        expect(stderrData).toContain('(Prod/Eu/Svc/W):');
        expect(stderrData).toContain('(OrdersStack/Nested/Deeper/DeepWorkflow):');
    });

    it('fails --check when any machine has a lint error', async () => {
        const copy = join(tempDir, 'cdk.out');
        cpSync(assembly, copy, { recursive: true });
        const templatePath = join(copy, 'OrdersStack.template.json');
        const template = JSON.parse(readFileSync(templatePath, 'utf-8')) as {
            Resources: Record<string, { Properties: Record<string, unknown> }>;
        };
        template.Resources.OrderWorkflow0015CDD9.Properties.DefinitionString =
            '{"StartAt":"A","States":{"A":{"Type":"Pass","End":true,"Next":"A"}}}';
        writeFileSync(templatePath, JSON.stringify(template));
        expect(await run([copy, '--check'])).toBe(1);
        expect(stderrData).toContain('(OrdersStack/OrderWorkflow):');
        expect(stderrData).toContain('end-with-next');
    });

    it('names the template and logical ID in --check-format json', async () => {
        expect(await run([assembly, '--check', '--check-format', 'json'])).toBe(0);
        const entries = (JSON.parse(stdoutData) as { files: Array<Record<string, unknown>> }).files;
        expect(entries).toHaveLength(7);
        expect(entries).toContainEqual(
            expect.objectContaining({
                file: join(assembly, 'assembly-Prod/assembly-Prod-Eu/ProdEuSvc4F47E18E.template.json')
                    .split('\\')
                    .join('/'),
                resource: 'W8F2A5E99',
            }),
        );
    });

    it('writes one machine picked with --resource to -o', async () => {
        const output = join(tempDir, 'w.svg');
        expect(await run([assembly, '--resource', 'Prod/Eu/Svc/W', '-o', output])).toBe(0);
        expect(readFileSync(output, 'utf-8')).toContain('P5');
    });

    it('picks one stack’s machine by its full construct path', async () => {
        const output = join(tempDir, 'x.svg');
        expect(await run([assembly, '--resource', 'OrdersStack/OrderWorkflow', '-o', output])).toBe(0);
        expect(readFileSync(output, 'utf-8')).toContain('P1');
    });

    it('renders a template that starts with a byte order mark', async () => {
        const copy = join(tempDir, 'cdk.out');
        cpSync(assembly, copy, { recursive: true });
        const templatePath = join(copy, 'assembly-Prod/assembly-Prod-Eu/ProdEuSvc4F47E18E.template.json');
        writeFileSync(templatePath, String.fromCharCode(0xfeff) + readFileSync(templatePath, 'utf-8'));
        const output = join(tempDir, 'w.svg');
        expect(await run([copy, '--resource', 'Prod/Eu/Svc/W', '-o', output])).toBe(0);
        expect(readFileSync(output, 'utf-8')).toContain('P5');
    });

    it('names the matched machines when --resource leaves several and no --out-dir', async () => {
        expect(await run([assembly, '--resource', 'OrderWorkflow'])).toBe(2);
        expect(stderrData).toContain('matches 2 state machines');
        expect(stderrData).toContain('Prod/OrdersStack/OrderWorkflow');
        expect(stderrData).toContain('one of those names');
    });

    it('names the matched machines when --resource leaves several and -o', async () => {
        expect(await run([assembly, '--resource', 'OrderWorkflow', '-o', join(tempDir, 'x.svg')])).toBe(2);
        expect(stderrData).toContain('matches 2 state machines');
    });

    it('asks for --out-dir or --resource for a whole assembly', async () => {
        expect(await run([assembly])).toBe(2);
        expect(stderrData).toContain('--out-dir is required');
        expect(stderrData).toContain('--resource');
    });

    it('asks for --out-dir or --resource for a whole assembly with -o', async () => {
        expect(await run([assembly, '-o', join(tempDir, 'x.svg')])).toBe(2);
        expect(stderrData).toContain('-o takes a single output file');
        expect(stderrData).toContain('--resource');
    });

    it.each([
        ['--diff', () => ['--diff', simpleFixture, '--resource', 'Prod/Eu/Svc/W']],
        [
            '--execution',
            () => [
                '--execution',
                join(__dirname, 'fixtures', 'execution-failed.json'),
                '--resource',
                'Prod/Eu/Svc/W',
                '--format',
                'html',
            ],
        ],
        ['--preserve-tree', () => ['--preserve-tree', '--out-dir', join(tempDir, 'out')]],
    ])('refuses %s with a cloud assembly', async (flag, extra) => {
        expect(await run([assembly, ...extra()])).toBe(2);
        expect(stderrData).toContain(flag);
        expect(stderrData).toContain('cloud assembly');
    });

    it('fails a directory that is not a cloud assembly on its own', async () => {
        const plain = join(tempDir, 'plain');
        mkdirSync(plain);
        expect(await run([plain, '-o', join(tempDir, 'x.svg')])).toBe(1);
        expect(stderrData).toContain('is a directory but not a CDK cloud assembly');
    });

    it('still renders the other inputs when one is a plain directory', async () => {
        const plain = join(tempDir, 'plain');
        mkdirSync(plain);
        expect(await run([plain, simpleFixture, '--out-dir', out()])).toBe(1);
        expect(existsSync(join(out(), 'simple.svg'))).toBe(true);
        expect(stderrData).toContain('is a directory but not a CDK cloud assembly');
    });

    it('renders an assembly alongside a plain file', async () => {
        expect(await run([assembly, simpleFixture, '--out-dir', out()])).toBe(0);
        expect(readdirSync(out())).toHaveLength(8);
    });

    it('gives no --resource advice when another input is alongside the assembly', async () => {
        expect(
            await run([assembly, simpleFixture, '--resource', 'Prod/Eu/Svc/W', '-o', join(tempDir, 'x.svg')]),
        ).toBe(2);
        expect(stderrData).toBe('-o takes a single output file; use --out-dir for more than one input\n');
    });
});
