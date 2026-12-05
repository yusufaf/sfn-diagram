import * as core from '@actions/core'
import * as github from '@actions/github'
import {
    assembleCommentBody,
    buildAslFileSection,
    buildExecutionOverlaySection,
    DEFAULT_ASL_GLOB,
    formatStateList,
    isAslDefinition,
    matchesPatterns,
    parseAslFile,
    parseAslJson,
    renderAslFileSection,
    renderExecutionOverlaySection,
} from 'sfn-diagram/ci'
import type {
    AslFileSection,
    BuildAslFileSectionOptions,
    ExecutionOverlaySection,
    OverlayCandidate,
} from 'sfn-diagram/ci'
import type { AslDefinition, LayoutDirection } from 'sfn-diagram'
import { fetchExecutionForOverlay } from './sfn.js'
import type { ExecutionMode } from './sfn.js'

const COMMENT_PREFIX = '<!-- sfn-diagram-action:'
const EXECUTION_MODES: ExecutionMode[] = ['off', 'latest', 'latest-failed']
const DIAGRAM_THEMES = ['light', 'dark'] as const
const LAYOUT_DIRECTIONS: LayoutDirection[] = ['TB', 'LR', 'RL', 'BT']

/**
 * GitHub rejects an issue/PR comment body longer than this with a raw 422.
 * Measured against the fully assembled body, so no safety margin is needed.
 */
const MAX_COMMENT_CHARS = 65_536

/** Shown in place of a dropped diagram, once inlining it would push the comment past GitHub's size limit. */
const DIAGRAM_TOO_LARGE_NOTE =
    "> 📎 **Diagram omitted** — inlining it would push this comment past GitHub's 65,536-character comment limit. " +
    'Shrink it with the `hide-catch` or `collapse` inputs, or open the file\'s diagram locally with the `sfn-diagram` CLI.'

/** Sentinel key for the execution-overlay renderable, distinguishable from a real filename. */
const EXECUTION_OVERLAY_KEY = '\u0000execution-overlay'

interface CommentRenderable {
    key: string
    mermaidLength: number
    render: (includeDiagram: boolean) => string
}

export interface BuildBoundedCommentBodyParams {
    marker: string
    /** Defaults to MAX_COMMENT_CHARS; overridable so tests can use a small budget. */
    maxChars?: number
    omissionNote?: string
    overlaySection: ExecutionOverlaySection | null
    sections: AslFileSection[]
}

export interface BoundedCommentBody {
    body: string
    /** How many whole file sections had to be dropped (headers and all) - excludes the execution overlay, tracked separately below. */
    droppedSections: number
    /** True if the execution-overlay diagram was omitted or its whole section dropped to fit the comment. */
    executionOverlayOmitted: boolean
    /** Filenames whose diagram was dropped, largest first. */
    omittedDiagrams: string[]
}

function assembleRenderables(params: {
    extraSection?: string
    marker: string
    omitted: Set<string>
    renderables: CommentRenderable[]
}): string {
    const { extraSection, marker, omitted, renderables } = params
    const sections = renderables.map((renderable) => renderable.render(!omitted.has(renderable.key)))
    if (extraSection) sections.push(extraSection)
    return assembleCommentBody({ marker, sections })
}

function droppedSectionsNote(params: { droppedSections: number; maxChars: number }): string {
    const { droppedSections, maxChars } = params
    return `> ⚠️ **${droppedSections} more changed file(s) omitted** — the comment hit GitHub's ${maxChars}-character limit.`
}

/**
 * Assembles a PR comment body that fits within GitHub's comment size limit, degrading
 * gracefully rather than posting a body that gets rejected with a raw 422: first every
 * diagram is inlined; if that doesn't fit, diagrams are omitted largest-first (in favor
 * of a placeholder note) until it does; if even that isn't enough, whole file sections
 * are dropped from the end until the body fits or nothing is left.
 */
export function buildBoundedCommentBody(params: BuildBoundedCommentBodyParams): BoundedCommentBody {
    const { marker, maxChars = MAX_COMMENT_CHARS, omissionNote, overlaySection, sections } = params

    const renderables: CommentRenderable[] = sections.map((section) => ({
        key: section.filename,
        mermaidLength: section.mermaidCode.length,
        render: (includeDiagram) => renderAslFileSection(section, { includeDiagram, omissionNote }),
    }))
    if (overlaySection) {
        renderables.push({
            key: EXECUTION_OVERLAY_KEY,
            mermaidLength: overlaySection.mermaidCode.length,
            render: (includeDiagram) => renderExecutionOverlaySection(overlaySection, { includeDiagram, omissionNote }),
        })
    }

    const omitted = new Set<string>()
    const omittedDiagrams = (): string[] =>
        [...renderables]
            .sort((a, b) => b.mermaidLength - a.mermaidLength)
            .filter((renderable) => omitted.has(renderable.key) && renderable.key !== EXECUTION_OVERLAY_KEY)
            .map((renderable) => renderable.key)
    // Separate from omittedDiagrams(), which deliberately excludes the overlay so its
    // synthetic key never appears in a "diagram(s) for ..." filename list - callers
    // that need to know the overlay itself was affected read this instead.
    const executionOverlayOmitted = (): boolean => omitted.has(EXECUTION_OVERLAY_KEY)

    let body = assembleRenderables({ marker, omitted, renderables })
    if (body.length <= maxChars) {
        return { body, droppedSections: 0, executionOverlayOmitted: false, omittedDiagrams: [] }
    }

    const byMermaidLengthDesc = [...renderables].sort((a, b) => b.mermaidLength - a.mermaidLength)
    for (const renderable of byMermaidLengthDesc) {
        omitted.add(renderable.key)
        body = assembleRenderables({ marker, omitted, renderables })
        if (body.length <= maxChars) {
            return {
                body,
                droppedSections: 0,
                executionOverlayOmitted: executionOverlayOmitted(),
                omittedDiagrams: omittedDiagrams(),
            }
        }
    }

    // droppedSections counts only real file sections - the overlay isn't a "changed
    // file" and is reported through executionOverlayOmitted instead, so the note/warning
    // text stays accurate whichever of the two (or both) ended up dropped here.
    let remaining = [...renderables]
    let droppedSections = 0
    let overlayDropped = executionOverlayOmitted()
    while (remaining.length > 0) {
        const removed = remaining[remaining.length - 1]
        remaining = remaining.slice(0, -1)
        if (removed.key === EXECUTION_OVERLAY_KEY) {
            overlayDropped = true
        } else {
            droppedSections += 1
        }
        const note = droppedSectionsNote({ droppedSections, maxChars })
        body = assembleRenderables({ extraSection: note, marker, omitted, renderables: remaining })
        if (body.length <= maxChars) {
            return { body, droppedSections, executionOverlayOmitted: overlayDropped, omittedDiagrams: omittedDiagrams() }
        }
    }

    const note = droppedSectionsNote({ droppedSections, maxChars })
    return {
        body: assembleCommentBody({ marker, sections: [note] }),
        droppedSections,
        executionOverlayOmitted: overlayDropped,
        omittedDiagrams: omittedDiagrams(),
    }
}

/** Items requested per page; the maximum the REST API accepts. */
const LIST_PAGE_SIZE = 100

/**
 * Bounds worst-case pagination to 500 items. Mirrors MAX_NOTE_LIST_PAGES in the
 * GitLab integration: enough for any realistic PR, while keeping a pathological
 * one from making unbounded API calls.
 */
const MAX_LIST_PAGES = 5

interface FindCommentByMarkerParams {
    marker: string
    octokit: ReturnType<typeof github.getOctokit>
    owner: string
    pullNumber: number
    repo: string
}

interface ChangedFile {
    filename: string
    /** The source path of a renamed or copied file. */
    previous_filename?: string
    status: string
}

interface ListChangedFilesParams {
    octokit: ReturnType<typeof github.getOctokit>
    owner: string
    pullNumber: number
    repo: string
}

interface GetFileAtRefParams {
    octokit: ReturnType<typeof github.getOctokit>
    owner: string
    path: string
    ref: string
    repo: string
}

export { formatStateList, isAslDefinition, matchesPatterns }
export const parseAsl = parseAslJson

async function getFileAtRef(params: GetFileAtRefParams): Promise<string | null> {
    const { octokit, owner, path, ref, repo } = params
    try {
        const response = await octokit.rest.repos.getContent({ owner, path, ref, repo })
        const data = response.data
        if (Array.isArray(data) || data.type !== 'file') return null
        return Buffer.from(data.content, 'base64').toString('utf-8')
    } catch {
        return null
    }
}

/**
 * Every file in a pull request, paginated. GitHub returns 30 per page by default,
 * so a single unpaginated call silently drops anything a large PR touches beyond
 * the first page - including ASL files this action exists to report on.
 */
async function listChangedFiles(
    params: ListChangedFilesParams,
): Promise<ChangedFile[]> {
    const { octokit, owner, pullNumber, repo } = params
    const collected: ChangedFile[] = []

    for (let page = 1; page <= MAX_LIST_PAGES; page++) {
        const { data } = await octokit.rest.pulls.listFiles({
            owner,
            page,
            per_page: LIST_PAGE_SIZE,
            pull_number: pullNumber,
            repo,
        })
        collected.push(...data)
        if (data.length < LIST_PAGE_SIZE) return collected
    }

    // Reaching the cap with a full final page means there is more to fetch. Say so:
    // silently truncating here is the same no-error, no-warning miss as #155, just
    // at a higher threshold.
    core.warning(
        `Only the first ${collected.length} changed files were examined (page cap ${MAX_LIST_PAGES}); an ASL file beyond that is not reported on.`,
    )

    return collected
}

/**
 * The action's own comment from a previous run, found by its marker prefix.
 *
 * Paginated rather than first-page-only: `issues.listComments` returns oldest
 * first, so on a PR that already had a hundred-plus comments when this action
 * first ran, the marker comment sits past page 1 and never gets found - and the
 * action posts a duplicate instead of updating what is already there. Ascending
 * order is also what makes forward paging safe here: a comment added mid-scan
 * lands at the end, so it cannot shift an unread one onto a page already passed.
 */
async function findCommentByMarker(
    params: FindCommentByMarkerParams,
): Promise<{ body?: string; id: number } | undefined> {
    const { marker, octokit, owner, pullNumber, repo } = params

    for (let page = 1; page <= MAX_LIST_PAGES; page++) {
        const { data } = await octokit.rest.issues.listComments({
            issue_number: pullNumber,
            owner,
            page,
            per_page: LIST_PAGE_SIZE,
            repo,
        })
        const found = data.find((comment) => comment.body?.startsWith(marker))
        if (found) return found
        if (data.length < LIST_PAGE_SIZE) return undefined
    }

    // Gave up rather than ran out - without this the caller cannot tell the two
    // apart, and posts a duplicate comment exactly as it did before #156.
    core.warning(
        `Stopped searching for a previous comment after ${MAX_LIST_PAGES} pages; a new comment will be posted even if one already exists.`,
    )

    return undefined
}

/** Split a comma-separated value into trimmed segments, optionally dropping empty ones. */
function splitTrimmedList(value: string, options: { filterEmpty?: boolean } = {}): string[] {
    const parts = value.split(',').map((part) => part.trim())
    return options.filterEmpty ? parts.filter((part) => part.length > 0) : parts
}

/** Split a `collapse: Name1,Name2` value into trimmed, non-empty state names. */
function parseCollapseNames(value: string): string[] {
    return splitTrimmedList(value, { filterEmpty: true })
}

/** Reads the diagram-rendering inputs, warning and falling back to the default on an unrecognised value. */
function resolveDiagramOptions(): BuildAslFileSectionOptions {
    const hideCatchRaw = core.getInput('hide-catch').trim().toLowerCase()
    let hideCatch = false
    if (hideCatchRaw !== '' && hideCatchRaw !== 'false') {
        if (hideCatchRaw === 'true') {
            hideCatch = true
        } else {
            core.warning(`Unrecognised hide-catch value "${hideCatchRaw}"; expected "true" or "false". Falling back to false.`)
        }
    }

    const themeRaw = core.getInput('theme').trim().toLowerCase()
    let theme: 'light' | 'dark' = 'light'
    if (themeRaw !== '' && themeRaw !== 'light') {
        if ((DIAGRAM_THEMES as readonly string[]).includes(themeRaw)) {
            theme = themeRaw as 'light' | 'dark'
        } else {
            core.warning(`Unknown theme "${themeRaw}"; expected one of ${DIAGRAM_THEMES.join(', ')}. Falling back to light.`)
        }
    }

    const layoutRaw = core.getInput('layout').trim().toUpperCase()
    let layout: LayoutDirection = 'TB'
    if (layoutRaw !== '' && layoutRaw !== 'TB') {
        if ((LAYOUT_DIRECTIONS as string[]).includes(layoutRaw)) {
            layout = layoutRaw as LayoutDirection
        } else {
            core.warning(`Unknown layout "${layoutRaw}"; expected one of ${LAYOUT_DIRECTIONS.join(', ')}. Falling back to TB.`)
        }
    }

    const collapseRaw = core.getInput('collapse').trim()
    const collapse: boolean | string[] | undefined =
        collapseRaw === '' || collapseRaw.toLowerCase() === 'false'
            ? undefined
            : collapseRaw.toLowerCase() === 'true'
              ? true
              : parseCollapseNames(collapseRaw)

    return {
        catchHandling: hideCatch ? 'hide' : undefined,
        collapse,
        layout,
        theme,
    }
}

interface SetActionOutputsParams {
    changedFiles: string[]
    commentId?: number
    commentUrl?: string
}

function setActionOutputs(params: SetActionOutputsParams): void {
    const { changedFiles, commentId, commentUrl } = params
    core.setOutput('changed-count', String(changedFiles.length))
    core.setOutput('changed-files', JSON.stringify(changedFiles))
    core.setOutput('comment-id', commentId === undefined ? '' : String(commentId))
    core.setOutput('comment-url', commentUrl ?? '')
}

export async function run(): Promise<void> {
    const token = core.getInput('github-token', { required: true })
    const aslGlobRaw = core.getInput('asl-glob') || DEFAULT_ASL_GLOB
    const commentTag = core.getInput('comment-tag') || 'sfn-diagram-preview'

    const executionModeRaw = (core.getInput('execution-mode') || 'off').trim()
    const stateMachineArn = core.getInput('state-machine-arn').trim()
    const awsRegion = core.getInput('aws-region').trim() || undefined

    let executionMode: ExecutionMode = 'off'
    if (EXECUTION_MODES.includes(executionModeRaw as ExecutionMode)) {
        executionMode = executionModeRaw as ExecutionMode
    } else {
        core.warning(`Unknown execution-mode "${executionModeRaw}"; expected one of ${EXECUTION_MODES.join(', ')}. Disabling overlay.`)
    }
    if (executionMode !== 'off' && !stateMachineArn) {
        core.warning('execution-mode is set but state-machine-arn is empty; skipping the execution overlay.')
        executionMode = 'off'
    }

    const diagramOptions = resolveDiagramOptions()

    const patterns = splitTrimmedList(aslGlobRaw)
    const { context } = github

    setActionOutputs({ changedFiles: [] })

    if (!context.payload.pull_request) {
        core.info('Not a pull_request event — skipping')
        return
    }

    const pr = context.payload.pull_request as {
        base: { sha: string }
        head: { sha: string }
        number: number
    }

    const owner = context.repo.owner
    const repo = context.repo.repo
    const pullNumber = pr.number
    const baseSha = pr.base.sha
    const headSha = pr.head.sha

    const octokit = github.getOctokit(token)

    const changedFiles = await listChangedFiles({ octokit, owner, pullNumber, repo })

    // A file renamed out of the globs (order.asl.json to order.json) has left the matched
    // set, so it is kept and reported as removed rather than dropped.
    const leftGlobs = (file: ChangedFile) =>
        file.status === 'renamed' &&
        file.previous_filename !== undefined &&
        !matchesPatterns(file.filename, patterns) &&
        matchesPatterns(file.previous_filename, patterns)
    const aslFiles = changedFiles.filter(
        (file) =>
            file.status !== 'unchanged' && (matchesPatterns(file.filename, patterns) || leftGlobs(file)),
    )
    const aslFilenames = aslFiles.map((file) =>
        leftGlobs(file) ? (file.previous_filename ?? file.filename) : file.filename,
    )
    setActionOutputs({ changedFiles: aslFilenames })

    if (aslFiles.length === 0) {
        core.info('No ASL files changed in this PR')
        return
    }

    const sections: AslFileSection[] = []
    const overlayCandidates: OverlayCandidate[] = []

    for (const file of aslFiles) {
        const { filename, status } = file

        // A renamed file only exists at its old path on the base ref; reading the
        // new path there 404s and the edit would be reported as a new file. A copy
        // keeps its source, so it stays a new file and is not diffed against it.
        const basePath = (status === 'renamed' && file.previous_filename) || filename
        const beforeContent =
            status === 'added'
                ? null
                : await getFileAtRef({ octokit, owner, path: basePath, ref: baseSha, repo })

        const afterContent =
            status === 'removed' || leftGlobs(file)
                ? null
                : await getFileAtRef({ octokit, owner, path: filename, ref: headSha, repo })

        const beforeAsl: AslDefinition | null = beforeContent
            ? parseAslFile({ content: beforeContent, path: basePath })
            : null
        const afterAsl: AslDefinition | null = afterContent
            ? parseAslFile({ content: afterContent, path: filename })
            : null

        if (!beforeAsl && !afterAsl) {
            core.info(`Skipping ${filename}: not a valid ASL definition`)
            continue
        }

        if (afterAsl) {
            overlayCandidates.push({ afterAsl, filename })
        }

        const section = buildAslFileSection(
            { afterAsl, beforeAsl, filename, previousFilename: basePath },
            diagramOptions,
        )
        if (section) sections.push(section)
    }

    if (sections.length === 0) {
        core.info('No valid ASL definitions found in changed files')
        return
    }

    let overlaySection: ExecutionOverlaySection | null = null
    if (executionMode !== 'off') {
        const overlay = await buildExecutionOverlaySection({
            candidates: overlayCandidates,
            fetchExecution: fetchExecutionForOverlay,
            mode: executionMode,
            region: awsRegion,
            stateMachineArn,
        })
        if (overlay.log) {
            const logFn = overlay.log.level === 'warning' ? core.warning : core.info
            logFn(overlay.log.message)
        }
        overlaySection = overlay.section
    }

    const marker = `${COMMENT_PREFIX}${commentTag}-->`
    const { body, droppedSections, executionOverlayOmitted, omittedDiagrams } = buildBoundedCommentBody({
        marker,
        omissionNote: DIAGRAM_TOO_LARGE_NOTE,
        overlaySection,
        sections,
    })

    if (omittedDiagrams.length > 0 || droppedSections > 0 || executionOverlayOmitted) {
        core.warning(
            `The comment exceeded GitHub's ${MAX_COMMENT_CHARS.toLocaleString()}-character limit` +
                (omittedDiagrams.length > 0
                    ? `; omitted the diagram(s) for ${omittedDiagrams.join(', ')}`
                    : '') +
                (executionOverlayOmitted ? '; omitted the execution overlay diagram' : '') +
                (droppedSections > 0 ? `; dropped ${droppedSections} whole file section(s)` : '') +
                '. Set `hide-catch: true` or `collapse: true` to shrink them.',
        )
    }

    const existing = await findCommentByMarker({ marker, octokit, owner, pullNumber, repo })

    try {
        if (existing) {
            const { data: comment } = await octokit.rest.issues.updateComment({
                body,
                comment_id: existing.id,
                owner,
                repo,
            })
            setActionOutputs({ changedFiles: aslFilenames, commentId: comment.id, commentUrl: comment.html_url })
            core.info(`Updated existing PR comment #${existing.id}`)
        } else {
            const { data: comment } = await octokit.rest.issues.createComment({
                body,
                issue_number: pullNumber,
                owner,
                repo,
            })
            setActionOutputs({ changedFiles: aslFilenames, commentId: comment.id, commentUrl: comment.html_url })
            core.info('Created new PR comment')
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`Failed to post PR comment (body length ${body.length}): ${message}`)
    }
}
