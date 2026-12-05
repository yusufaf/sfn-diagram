import * as core from '@actions/core'
import * as github from '@actions/github'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AslFileSection, ExecutionOverlaySection } from 'sfn-diagram/ci'
import type { AslDefinition } from 'sfn-diagram'
import {
    buildBoundedCommentBody,
    formatStateList,
    isAslDefinition,
    matchesPatterns,
    parseAsl,
    run,
} from './run.js'

vi.mock('@actions/core', () => ({
    getInput: vi.fn(),
    info: vi.fn(),
    setFailed: vi.fn(),
    setOutput: vi.fn(),
    warning: vi.fn(),
}))

vi.mock('@actions/github', () => ({
    getOctokit: vi.fn(),
    context: {
        payload: {} as Record<string, unknown>,
        repo: { owner: 'acme', repo: 'workflows' },
    },
}))

const { fetchExecutionForOverlayMock } = vi.hoisted(() => ({
    fetchExecutionForOverlayMock: vi.fn(),
}))

vi.mock('./sfn.js', () => ({
    fetchExecutionForOverlay: fetchExecutionForOverlayMock,
}))

const MARKER = '<!-- sfn-diagram-action:sfn-diagram-preview-->'
const BASE_SHA = 'base-sha'
const HEAD_SHA = 'head-sha'
const PR_NUMBER = 42

const beforeAsl: AslDefinition = {
    StartAt: 'ValidateOrder',
    States: {
        ValidateOrder: { Type: 'Pass', Next: 'CheckStock' },
        CheckStock: {
            Type: 'Choice',
            Choices: [{ Variable: '$.inStock', BooleanEquals: true, Next: 'ChargePayment' }],
            Default: 'CancelOrder',
        },
        ChargePayment: { Type: 'Task', Resource: 'arn:aws:lambda:::function:charge-v1', Next: 'ShipOrder' },
        ShipOrder: { Type: 'Task', Resource: 'arn:aws:lambda:::function:ship', Next: 'OrderComplete' },
        CancelOrder: { Type: 'Fail', Error: 'OutOfStock' },
        OrderComplete: { Type: 'Succeed' },
    },
}

// FraudCheck added, ChargePayment + CheckStock modified, CancelOrder removed.
const afterAsl: AslDefinition = {
    StartAt: 'ValidateOrder',
    States: {
        ValidateOrder: { Type: 'Pass', Next: 'CheckStock' },
        CheckStock: {
            Type: 'Choice',
            Choices: [{ Variable: '$.inStock', BooleanEquals: true, Next: 'ChargePayment' }],
            Default: 'OrderComplete',
        },
        ChargePayment: { Type: 'Task', Resource: 'arn:aws:lambda:::function:charge-v2', Next: 'FraudCheck' },
        FraudCheck: { Type: 'Task', Resource: 'arn:aws:lambda:::function:fraud', Next: 'ShipOrder' },
        ShipOrder: { Type: 'Task', Resource: 'arn:aws:lambda:::function:ship', Next: 'OrderComplete' },
        OrderComplete: { Type: 'Succeed' },
    },
}

const withCatchAsl: AslDefinition = {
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
}

const parallelAsl: AslDefinition = {
    StartAt: 'Groups',
    States: {
        Groups: {
            Type: 'Parallel',
            End: true,
            Branches: [
                { StartAt: 'BranchA', States: { BranchA: { Type: 'Succeed' } } },
                { StartAt: 'BranchB', States: { BranchB: { Type: 'Succeed' } } },
            ],
        },
    },
}

const twoParallelAsl: AslDefinition = {
    StartAt: 'GroupA',
    States: {
        GroupA: {
            Type: 'Parallel',
            Next: 'GroupB',
            Branches: [{ StartAt: 'BranchA', States: { BranchA: { Type: 'Succeed' } } }],
        },
        GroupB: {
            Type: 'Parallel',
            End: true,
            Branches: [{ StartAt: 'BranchB', States: { BranchB: { Type: 'Succeed' } } }],
        },
    },
}

/** A single Pass-chain ASL definition whose Mermaid diagram grows with `stateCount`. */
function makeLargeAsl(stateCount: number): AslDefinition {
    const stateNames = Array.from({ length: stateCount }, (_, index) => `StateNumber${index}`)
    const states: AslDefinition['States'] = {}
    stateNames.forEach((name, index) => {
        const next = stateNames[index + 1]
        states[name] = next ? { Type: 'Pass', Next: next } : { Type: 'Succeed' }
    })
    return { StartAt: stateNames[0], States: states }
}

/** A definition is served as JSON; a string is served verbatim, such as YAML text. */
const encode = (asl: AslDefinition | string): string =>
    Buffer.from(typeof asl === 'string' ? asl : JSON.stringify(asl)).toString('base64')

const fileResponse = (asl: AslDefinition | string) => ({
    data: { type: 'file', content: encode(asl) },
})

interface OctokitStubParams {
    /** ASL served for each git ref, keyed by sha. Missing sha → 404 (returns null). */
    contentByRef?: Record<string, AslDefinition>
    /** Existing PR comments returned by listComments. */
    existingComments?: { body: string; id: number }[]
    /** ASL served for one path at one ref, keyed `${sha}:${path}`. Checked before contentByRef. */
    contentByRefAndPath?: Record<string, AslDefinition | string>
    /** Files returned by pulls.listFiles. */
    files?: { filename: string; previous_filename?: string; status: string }[]
}

/** Page size the action requests; the stub slices its fixtures to match. */
const STUB_PAGE_SIZE = 100

interface PageParams {
    page?: number
    per_page?: number
}

/** Serves a fixture array one page at a time, the way the REST API does. */
function servePage<T>(items: T[], { page = 1, per_page = STUB_PAGE_SIZE }: PageParams) {
    const start = (page - 1) * per_page
    return { data: items.slice(start, start + per_page) }
}

function makeOctokit(params: OctokitStubParams = {}) {
    const { contentByRef = {}, contentByRefAndPath, existingComments = [], files = [] } = params
    return {
        rest: {
            issues: {
                createComment: vi.fn().mockResolvedValue({
                    data: { html_url: 'https://github.com/acme/workflows/pull/42#issuecomment-1', id: 1 },
                }),
                listComments: vi
                    .fn()
                    .mockImplementation(async (pageParams: PageParams) =>
                        servePage(existingComments, pageParams),
                    ),
                updateComment: vi.fn().mockResolvedValue({
                    data: { html_url: 'https://github.com/acme/workflows/pull/42#issuecomment-999', id: 999 },
                }),
            },
            pulls: {
                listFiles: vi
                    .fn()
                    .mockImplementation(async (pageParams: PageParams) => servePage(files, pageParams)),
            },
            repos: {
                getContent: vi.fn().mockImplementation(async ({ path, ref }: { path: string; ref: string }) => {
                    const asl = contentByRefAndPath?.[`${ref}:${path}`] ?? contentByRef[ref]
                    if (!asl) throw new Error('404 not found')
                    return fileResponse(asl)
                }),
            },
        },
    }
}

type OctokitStub = ReturnType<typeof makeOctokit>

function useOctokit(stub: OctokitStub): void {
    vi.mocked(github.getOctokit).mockReturnValue(stub as unknown as ReturnType<typeof github.getOctokit>)
}

function setPullRequest(): void {
    github.context.payload = {
        pull_request: {
            base: { sha: BASE_SHA },
            head: { sha: HEAD_SHA },
            number: PR_NUMBER,
        },
    }
}

const createdBody = (stub: OctokitStub): string =>
    stub.rest.issues.createComment.mock.calls[0][0].body as string

/** Last value set for a given `core.setOutput` key (later writes win, matching the runner). */
const outputValue = (name: string): string | undefined =>
    vi.mocked(core.setOutput).mock.calls.filter(([key]) => key === name).at(-1)?.[1] as string | undefined

beforeEach(() => {
    vi.clearAllMocks()
    github.context.payload = {}
    vi.mocked(core.getInput).mockImplementation((name: string) =>
        name === 'github-token' ? 'test-token' : '',
    )
})

/** Wraps the default `core.getInput` stub, overriding just the named inputs. */
function withInputs(overrides: Record<string, string>): void {
    vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name in overrides) return overrides[name]
        if (name === 'github-token') return 'test-token'
        return ''
    })
}

describe('matchesPatterns', () => {
    const patterns = ['**/*.asl.json', '**/*.asl']

    it('matches nested ASL files', () => {
        expect(matchesPatterns('workflows/order.asl.json', patterns)).toBe(true)
        expect(matchesPatterns('deep/nested/state.asl', patterns)).toBe(true)
    })

    it('matches a top-level ASL file via matchBase', () => {
        expect(matchesPatterns('order.asl.json', patterns)).toBe(true)
    })

    it('rejects non-ASL files', () => {
        expect(matchesPatterns('README.md', patterns)).toBe(false)
        expect(matchesPatterns('src/order.ts', patterns)).toBe(false)
    })
})

describe('parseAsl / isAslDefinition', () => {
    it('parses a valid ASL definition', () => {
        const parsed = parseAsl(JSON.stringify(beforeAsl))
        expect(parsed?.StartAt).toBe('ValidateOrder')
    })

    it('returns null for invalid JSON', () => {
        expect(parseAsl('{ not json')).toBeNull()
    })

    it('returns null for JSON that is not an ASL definition', () => {
        expect(parseAsl('{"foo":"bar"}')).toBeNull()
        expect(parseAsl('[1,2,3]')).toBeNull()
    })

    it('recognises the ASL shape', () => {
        expect(isAslDefinition({ StartAt: 'A', States: {} })).toBe(true)
        expect(isAslDefinition({ StartAt: 'A' })).toBe(false)
        expect(isAslDefinition({ StartAt: 5, States: {} })).toBe(false)
        expect(isAslDefinition(null)).toBe(false)
    })
})

describe('formatStateList', () => {
    it('wraps each name in backticks and comma-joins', () => {
        expect(formatStateList(['A', 'B'])).toBe('`A`, `B`')
    })

    it('returns an empty string for no names', () => {
        expect(formatStateList([])).toBe('')
    })
})

describe('run', () => {
    it('skips when the event is not a pull request', async () => {
        await run()
        expect(core.info).toHaveBeenCalledWith('Not a pull_request event — skipping')
        expect(github.getOctokit).not.toHaveBeenCalled()
    })

    it('skips when no changed files match the ASL globs', async () => {
        setPullRequest()
        const stub = makeOctokit({ files: [{ filename: 'src/app.ts', status: 'modified' }] })
        useOctokit(stub)

        await run()

        expect(core.info).toHaveBeenCalledWith('No ASL files changed in this PR')
        expect(stub.rest.issues.createComment).not.toHaveBeenCalled()
    })

    it('ignores unchanged ASL files', async () => {
        setPullRequest()
        const stub = makeOctokit({
            files: [{ filename: 'flows/order.asl.json', status: 'unchanged' }],
        })
        useOctokit(stub)

        await run()

        expect(core.info).toHaveBeenCalledWith('No ASL files changed in this PR')
        expect(stub.rest.issues.createComment).not.toHaveBeenCalled()
    })

    it('renders a plain diagram for an added file', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/new.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(stub.rest.issues.createComment).toHaveBeenCalledTimes(1)
        const body = createdBody(stub)
        expect(body).toContain(MARKER)
        expect(body).toContain('✨ **New file**')
        expect(body).toContain('```mermaid')
        // A plain (non-diff) diagram is collapsed, not `<details open>`.
        expect(body).toContain('<details>')
        expect(body).not.toContain('diffAdded')
    })

    it('renders the before-diagram for a deleted file', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRef: { [BASE_SHA]: beforeAsl },
            files: [{ filename: 'flows/gone.asl.json', status: 'removed' }],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        expect(body).toContain('⚠️ **File deleted**')
        expect(body).toContain('Before diagram')
        expect(body).toContain('```mermaid')
    })

    it('diffs a renamed and edited file against its old path (#392)', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRefAndPath: {
                [`${BASE_SHA}:flows/old.asl.json`]: beforeAsl,
                [`${HEAD_SHA}:flows/new.asl.json`]: afterAsl,
            },
            files: [
                { filename: 'flows/new.asl.json', previous_filename: 'flows/old.asl.json', status: 'renamed' },
            ],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        expect(body).not.toContain('**New file**')
        expect(body).toContain('➕ Added')
        expect(body).toContain('class FraudCheck diffAdded')
        expect(body).toContain('class CancelOrder diffRemoved')
    })

    it('reports no state changes for a pure rename (#392)', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRefAndPath: {
                [`${BASE_SHA}:flows/old.asl.json`]: beforeAsl,
                [`${HEAD_SHA}:flows/new.asl.json`]: beforeAsl,
            },
            files: [
                { filename: 'flows/new.asl.json', previous_filename: 'flows/old.asl.json', status: 'renamed' },
            ],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        expect(body).not.toContain('**New file**')
        expect(body).toContain('### `flows/old.asl.json` → `flows/new.asl.json`')
        expect(body).toContain('✅ No changes')
        expect(body).not.toContain('diffAdded')
    })

    it('says where a file renamed out of the globs went (#522)', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRefAndPath: {
                [`${BASE_SHA}:flows/order.asl.json`]: beforeAsl,
                [`${HEAD_SHA}:flows/order.json`]: beforeAsl,
            },
            files: [{ filename: 'flows/order.json', previous_filename: 'flows/order.asl.json', status: 'renamed' }],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        expect(body).toContain('### `flows/order.asl.json` → `flows/order.json`')
        expect(body).toContain('Renamed to a path the ASL globs do not match')
        expect(body).not.toContain('File deleted')
        expect(body).toContain('Before diagram')
        expect(JSON.parse(outputValue('changed-files') ?? '[]')).toEqual(['flows/order.asl.json'])
    })

    it('diffs a modified .asl.yaml file matched by the default globs', async () => {
        setPullRequest()
        const yamlAsl = (next: string) =>
            ['StartAt: A', 'States:', `  A: { Type: Pass, Next: ${next} }`, `  ${next}: { Type: Succeed }`].join('\n')
        const stub = makeOctokit({
            contentByRefAndPath: {
                [`${BASE_SHA}:flows/order.asl.yaml`]: yamlAsl('B'),
                [`${HEAD_SHA}:flows/order.asl.yaml`]: yamlAsl('C'),
            },
            files: [{ filename: 'flows/order.asl.yaml', status: 'modified' }],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        expect(body).toContain('➕ Added | `C`')
        expect(body).toContain('❌ Removed | `B`')
    })

    it('reads each side of a .asl.yaml to .asl.json rename with its own parser', async () => {
        setPullRequest()
        const yaml = ['StartAt: A', 'States:', '  A: { Type: Pass, Next: B }', '  B: { Type: Succeed }'].join('\n')
        const json = { StartAt: 'A', States: { A: { Type: 'Pass', Next: 'C' }, C: { Type: 'Succeed' } } }
        const stub = makeOctokit({
            contentByRefAndPath: {
                [`${BASE_SHA}:flows/order.asl.yaml`]: yaml,
                [`${HEAD_SHA}:flows/order.asl.json`]: json as AslDefinition,
            },
            files: [
                { filename: 'flows/order.asl.json', previous_filename: 'flows/order.asl.yaml', status: 'renamed' },
            ],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        expect(body).not.toContain('**New file**')
        expect(body).toContain('➕ Added | `C`')
        expect(body).toContain('❌ Removed | `B`')
    })

    it('reads the base of a modified file at its own path', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRefAndPath: {
                [`${BASE_SHA}:flows/order.asl.json`]: beforeAsl,
                [`${HEAD_SHA}:flows/order.asl.json`]: afterAsl,
            },
            files: [{ filename: 'flows/order.asl.json', status: 'modified' }],
        })
        useOctokit(stub)

        await run()

        expect(createdBody(stub)).toContain('class FraudCheck diffAdded')
    })

    it('reports a copied file as new, not as a diff against its source', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRefAndPath: {
                [`${BASE_SHA}:flows/order.asl.json`]: afterAsl,
                [`${HEAD_SHA}:flows/copy.asl.json`]: afterAsl,
            },
            files: [{ filename: 'flows/copy.asl.json', previous_filename: 'flows/order.asl.json', status: 'copied' }],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        expect(body).toContain('✨ **New file**')
        expect(body).not.toContain('No changes')
    })

    it('highlights added, modified, and removed states for a changed file', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRef: { [BASE_SHA]: beforeAsl, [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/order.asl.json', status: 'modified' }],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        // Change-summary table
        expect(body).toContain('➕ Added')
        expect(body).toContain('`FraudCheck`')
        expect(body).toContain('✏️ Modified')
        expect(body).toContain('`ChargePayment`')
        expect(body).toContain('❌ Removed')
        expect(body).toContain('`CancelOrder`')
        // Highlighted Mermaid diagram, expanded by default
        expect(body).toContain('<details open>')
        expect(body).toContain('classDef diffAdded')
        expect(body).toContain('class FraudCheck diffAdded')
        expect(body).toContain('class CancelOrder diffRemoved')
    })

    it('reports on an ASL file that falls past the first page of changed files', async () => {
        // GitHub's default page size for pulls.listFiles is 30; a PR touching more
        // files than that silently lost anything after page 1.
        setPullRequest()
        const padding = Array.from({ length: 120 }, (_, index) => ({
            filename: `src/unrelated-${index}.ts`,
            status: 'modified',
        }))
        const stub = makeOctokit({
            contentByRef: { [BASE_SHA]: beforeAsl, [HEAD_SHA]: afterAsl },
            files: [...padding, { filename: 'flows/order.asl.json', status: 'modified' }],
        })
        useOctokit(stub)

        await run()

        expect(stub.rest.pulls.listFiles).toHaveBeenCalledTimes(2)
        expect(stub.rest.issues.createComment).toHaveBeenCalledTimes(1)
        expect(createdBody(stub)).toContain('flows/order.asl.json')
    })

    it('updates the marker comment even when it falls past the first page', async () => {
        // A marker comment's created_at is set once and never bumped by an update,
        // so on a busy PR it ages off page 1 - and the action posted a duplicate.
        setPullRequest()
        const chatter = Array.from({ length: 120 }, (_, index) => ({
            body: `unrelated comment ${index}`,
            id: index + 1,
        }))
        const stub = makeOctokit({
            contentByRef: { [BASE_SHA]: beforeAsl, [HEAD_SHA]: afterAsl },
            existingComments: [...chatter, { body: `${MARKER}\nprevious run`, id: 999 }],
            files: [{ filename: 'flows/order.asl.json', status: 'modified' }],
        })
        useOctokit(stub)

        await run()

        expect(stub.rest.issues.updateComment).toHaveBeenCalledTimes(1)
        expect(stub.rest.issues.updateComment.mock.calls[0][0].comment_id).toBe(999)
        expect(stub.rest.issues.createComment).not.toHaveBeenCalled()
    })

    it('warns rather than silently truncating when the changed-files cap is hit', async () => {
        setPullRequest()
        const padding = Array.from({ length: 500 }, (_, index) => ({
            filename: `src/unrelated-${index}.ts`,
            status: 'modified',
        }))
        const stub = makeOctokit({
            contentByRef: { [BASE_SHA]: beforeAsl, [HEAD_SHA]: afterAsl },
            files: [...padding, { filename: 'flows/order.asl.json', status: 'modified' }],
        })
        useOctokit(stub)

        await run()

        expect(stub.rest.pulls.listFiles).toHaveBeenCalledTimes(5)
        expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('page cap 5'))
    })

    it('warns rather than silently giving up when the comment-search cap is hit', async () => {
        setPullRequest()
        const chatter = Array.from({ length: 500 }, (_, index) => ({
            body: `unrelated comment ${index}`,
            id: index + 1,
        }))
        const stub = makeOctokit({
            contentByRef: { [BASE_SHA]: beforeAsl, [HEAD_SHA]: afterAsl },
            existingComments: [...chatter, { body: `${MARKER}\nprevious run`, id: 999 }],
            files: [{ filename: 'flows/order.asl.json', status: 'modified' }],
        })
        useOctokit(stub)

        await run()

        expect(core.warning).toHaveBeenCalledWith(
            expect.stringContaining('Stopped searching for a previous comment'),
        )
        expect(stub.rest.issues.createComment).toHaveBeenCalledTimes(1)
    })

    it('updates the existing comment instead of creating a new one', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            existingComments: [{ body: `${MARKER}\nold content`, id: 999 }],
            files: [{ filename: 'flows/new.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(stub.rest.issues.updateComment).toHaveBeenCalledTimes(1)
        expect(stub.rest.issues.updateComment.mock.calls[0][0].comment_id).toBe(999)
        expect(stub.rest.issues.createComment).not.toHaveBeenCalled()
    })

    it('uses a custom comment-tag in the marker', async () => {
        setPullRequest()
        vi.mocked(core.getInput).mockImplementation((name: string) => {
            if (name === 'github-token') return 'test-token'
            if (name === 'comment-tag') return 'my-preview'
            return ''
        })
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/new.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(createdBody(stub)).toContain('<!-- sfn-diagram-action:my-preview-->')
    })

    const withExecutionInputs = (arn = 'arn:aws:states:us-east-1:1:stateMachine:order', mode = 'latest') =>
        vi.mocked(core.getInput).mockImplementation((name: string) => {
            if (name === 'github-token') return 'test-token'
            if (name === 'execution-mode') return mode
            if (name === 'state-machine-arn') return arn
            return ''
        })

    it('does not fetch executions when execution-mode is off (default)', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/new.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(fetchExecutionForOverlayMock).not.toHaveBeenCalled()
    })

    it('appends an execution overlay section when execution-mode + state-machine-arn are set', async () => {
        setPullRequest()
        withExecutionInputs()
        fetchExecutionForOverlayMock.mockResolvedValue({
            events: [],
            executionArn: 'arn:aws:states:us-east-1:1:execution:order:run-1',
            status: 'SUCCEEDED',
        })
        const stub = makeOctokit({
            contentByRef: { [BASE_SHA]: beforeAsl, [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/order.asl.json', status: 'modified' }],
        })
        useOctokit(stub)

        await run()

        expect(fetchExecutionForOverlayMock).toHaveBeenCalledWith(
            expect.objectContaining({
                mode: 'latest',
                stateMachineArn: 'arn:aws:states:us-east-1:1:stateMachine:order',
            }),
        )
        const body = createdBody(stub)
        expect(body).toContain('Execution overlay')
        expect(body).toContain('run-1')
        // The overlay diagram is a separate mermaid block from the diff.
        expect(body.match(/```mermaid/g)?.length).toBeGreaterThanOrEqual(2)
    })

    it('skips the overlay (and does not fetch) when multiple ASL files changed', async () => {
        setPullRequest()
        withExecutionInputs()
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            files: [
                { filename: 'flows/a.asl.json', status: 'added' },
                { filename: 'flows/b.asl.json', status: 'added' },
            ],
        })
        useOctokit(stub)

        await run()

        expect(fetchExecutionForOverlayMock).not.toHaveBeenCalled()
        expect(createdBody(stub)).not.toContain('Execution overlay')
    })

    it('notes when no matching execution is found', async () => {
        setPullRequest()
        withExecutionInputs('arn:aws:states:us-east-1:1:stateMachine:order', 'latest-failed')
        fetchExecutionForOverlayMock.mockResolvedValue(undefined)
        const stub = makeOctokit({
            contentByRef: { [BASE_SHA]: beforeAsl, [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/order.asl.json', status: 'modified' }],
        })
        useOctokit(stub)

        await run()

        expect(fetchExecutionForOverlayMock).toHaveBeenCalledWith(
            expect.objectContaining({ mode: 'latest-failed' }),
        )
        // Diff comment still posts; overlay section is simply absent.
        expect(createdBody(stub)).not.toContain('Execution overlay')
    })

    it('bounds a comment body that would otherwise exceed GitHub\'s 65,536-character limit', async () => {
        setPullRequest()
        const largeAsl = makeLargeAsl(800)
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: largeAsl },
            files: [
                { filename: 'flows/large-0.asl.json', status: 'added' },
                { filename: 'flows/large-1.asl.json', status: 'added' },
                { filename: 'flows/large-2.asl.json', status: 'added' },
            ],
        })
        useOctokit(stub)

        await run()

        expect(stub.rest.issues.createComment).toHaveBeenCalledTimes(1)
        const body = createdBody(stub)
        expect(body.length).toBeLessThanOrEqual(65_536)
        expect(body).toContain('Diagram omitted')
        expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('65,536'))
    })
})

describe('buildBoundedCommentBody', () => {
    const marker = '<!-- sfn-diagram-action:sfn-diagram-preview-->'

    function makeSection(filename: string, mermaidLength: number): AslFileSection {
        return {
            afterAsl: null,
            filename,
            header: `### \`${filename}\`\n\n> ✨ **New file**\n\n`,
            mermaidCode: 'A'.repeat(mermaidLength),
            mermaidLabel: '📊 Diagram',
            mermaidOpenByDefault: false,
        }
    }

    it('returns the assembled body unchanged when everything fits', () => {
        const sections = [makeSection('a.asl.json', 50), makeSection('b.asl.json', 50)]
        const result = buildBoundedCommentBody({ marker, maxChars: 2000, overlaySection: null, sections })

        expect(result.omittedDiagrams).toEqual([])
        expect(result.droppedSections).toBe(0)
        expect(result.body).toContain('```mermaid')
        expect(result.body).toContain('a.asl.json')
        expect(result.body).toContain('b.asl.json')
    })

    it('omits the largest diagram first when over budget', () => {
        const sections = [makeSection('small.asl.json', 100), makeSection('big.asl.json', 5000)]
        const result = buildBoundedCommentBody({ marker, maxChars: 2000, overlaySection: null, sections })

        expect(result.body.length).toBeLessThanOrEqual(2000)
        expect(result.omittedDiagrams).toEqual(['big.asl.json'])
        expect(result.droppedSections).toBe(0)
        expect(result.body).toContain('Diagram omitted')
        expect(result.body).toContain('small.asl.json')
        expect(result.body).toContain('```mermaid')
    })

    it('drops whole sections when omitting every diagram still does not fit', () => {
        const sections = Array.from({ length: 30 }, (_, index) =>
            makeSection(`file-${index}.asl.json`, 500),
        )
        const result = buildBoundedCommentBody({ marker, maxChars: 900, overlaySection: null, sections })

        expect(result.body.length).toBeLessThanOrEqual(900)
        expect(result.droppedSections).toBeGreaterThan(0)
        expect(result.body).toContain('more changed file(s) omitted')
    })

    it('counts the overlay diagram toward the budget', () => {
        const overlaySection: ExecutionOverlaySection = {
            header: '### 🎬 Execution overlay\n\n',
            mermaidCode: 'B'.repeat(5000),
            mermaidLabel: '📊 Execution diagram',
        }
        const sections = [makeSection('a.asl.json', 100)]
        const result = buildBoundedCommentBody({ marker, maxChars: 2000, overlaySection, sections })

        expect(result.body.length).toBeLessThanOrEqual(2000)
        expect(result.body).toContain('Execution overlay')
        expect(result.body).toContain('Execution diagram omitted')
        expect(result.body).toContain('a.asl.json')
        expect(result.body).toContain('```mermaid')
        // The overlay is the only thing omitted here (a.asl.json's diagram still fits) -
        // omittedDiagrams deliberately excludes the overlay's synthetic key, so callers
        // must be able to tell it was affected some other way.
        expect(result.executionOverlayOmitted).toBe(true)
        expect(result.omittedDiagrams).toEqual([])
        expect(result.droppedSections).toBe(0)
    })

    it('excludes the overlay from droppedSections when both it and a file section are dropped', () => {
        const overlaySection: ExecutionOverlaySection = {
            header: '### 🎬 Execution overlay\n\n',
            mermaidCode: 'B'.repeat(500),
            mermaidLabel: '📊 Execution diagram',
        }
        const sections = Array.from({ length: 5 }, (_, index) => makeSection(`file-${index}.asl.json`, 500))
        const result = buildBoundedCommentBody({ marker, maxChars: 700, overlaySection, sections })

        expect(result.body.length).toBeLessThanOrEqual(700)
        expect(result.executionOverlayOmitted).toBe(true)
        // droppedSections must count only real file sections - the note text in the
        // comment body says "N more changed file(s) omitted", so folding the overlay
        // into that count would overstate how many files were actually dropped.
        expect(result.droppedSections).toBeGreaterThan(0)
        expect(result.body).toContain(`${result.droppedSections} more changed file(s) omitted`)
    })
})

describe('run - diagram-rendering inputs', () => {
    it('drops Catch branches from a plain diagram when hide-catch is true', async () => {
        setPullRequest()
        withInputs({ 'hide-catch': 'true' })
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: withCatchAsl },
            files: [{ filename: 'flows/risky.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(createdBody(stub)).not.toContain('Handle')
    })

    it('applies theme to a plain diagram', async () => {
        setPullRequest()
        withInputs({ theme: 'dark' })
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/new.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(createdBody(stub)).toContain('classDef successState fill:#14532d')
    })

    it('applies layout to a plain diagram', async () => {
        setPullRequest()
        withInputs({ layout: 'LR' })
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/new.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(createdBody(stub)).toContain('direction LR')
    })

    it('collapses every container when collapse is true', async () => {
        setPullRequest()
        withInputs({ collapse: 'true' })
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: parallelAsl },
            files: [{ filename: 'flows/parallel.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        expect(body).not.toContain('BranchA')
        expect(body).not.toContain('BranchB')
    })

    it('warns and falls back to light for an unrecognised theme value', async () => {
        setPullRequest()
        withInputs({ theme: 'purple' })
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/new.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('light, dark'))
        expect(createdBody(stub)).toContain('classDef successState fill:#e8f5e8')
    })

    it('warns and falls back to false for an unrecognised hide-catch value', async () => {
        setPullRequest()
        withInputs({ 'hide-catch': 'yes' })
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: withCatchAsl },
            files: [{ filename: 'flows/risky.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(core.warning).toHaveBeenCalledWith(expect.stringContaining('hide-catch value "yes"'))
    })

    it('collapses only the named containers when collapse is a comma-separated list', async () => {
        setPullRequest()
        withInputs({ collapse: 'GroupA' })
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: twoParallelAsl },
            files: [{ filename: 'flows/two-groups.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        const body = createdBody(stub)
        expect(body).not.toContain('BranchA')
        expect(body).toContain('BranchB')
    })
})

describe('run - outputs', () => {
    it('sets zero outputs when the event is not a pull request', async () => {
        await run()

        expect(outputValue('changed-count')).toBe('0')
        expect(outputValue('changed-files')).toBe('[]')
        expect(outputValue('comment-id')).toBe('')
        expect(outputValue('comment-url')).toBe('')
    })

    it('sets zero outputs when no changed files match the ASL globs', async () => {
        setPullRequest()
        const stub = makeOctokit({ files: [{ filename: 'src/app.ts', status: 'modified' }] })
        useOctokit(stub)

        await run()

        expect(outputValue('changed-count')).toBe('0')
        expect(outputValue('changed-files')).toBe('[]')
        expect(outputValue('comment-id')).toBe('')
        expect(outputValue('comment-url')).toBe('')
        expect(github.getOctokit).toHaveBeenCalled()
    })

    it('reflects a matched-but-unparseable file in changed-count/changed-files, but posts no comment', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRef: {},
            files: [{ filename: 'flows/bad.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(outputValue('changed-count')).toBe('1')
        expect(JSON.parse(outputValue('changed-files') ?? '[]')).toEqual(['flows/bad.asl.json'])
        expect(outputValue('comment-id')).toBe('')
        expect(stub.rest.issues.createComment).not.toHaveBeenCalled()
    })

    it('sets comment-id/comment-url from the API response when a comment is created', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            files: [{ filename: 'flows/new.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(outputValue('comment-id')).toBe('1')
        expect(outputValue('comment-url')).toBe('https://github.com/acme/workflows/pull/42#issuecomment-1')
    })

    it('sets comment-id/comment-url from the API response when a comment is updated', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            existingComments: [{ body: `${MARKER}\nold`, id: 999 }],
            files: [{ filename: 'flows/new.asl.json', status: 'added' }],
        })
        useOctokit(stub)

        await run()

        expect(outputValue('comment-id')).toBe('999')
        expect(outputValue('comment-url')).toBe('https://github.com/acme/workflows/pull/42#issuecomment-999')
    })

    it('sets changed-files to a JSON array of both changed paths, in order', async () => {
        setPullRequest()
        const stub = makeOctokit({
            contentByRef: { [HEAD_SHA]: afterAsl },
            files: [
                { filename: 'flows/a.asl.json', status: 'added' },
                { filename: 'flows/b.asl.json', status: 'added' },
            ],
        })
        useOctokit(stub)

        await run()

        expect(JSON.parse(outputValue('changed-files') ?? '[]')).toEqual([
            'flows/a.asl.json',
            'flows/b.asl.json',
        ])
    })
})
