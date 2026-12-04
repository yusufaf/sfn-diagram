/**
 * @module
 *
 * Node-only CI/PR integration building blocks for `sfn-diagram` (the
 * `sfn-diagram/ci` subpath): a platform-neutral Markdown report builder, an
 * execution-overlay fetcher, and a full GitLab merge request integration.
 * Powers both the `sfn-diagram comment gitlab` CLI subcommand and the GitHub
 * Action (`packages/github-action-sfn-diagram`), which layers its own
 * `pull_request`-event handling and octokit calls on top of the same report
 * builder.
 *
 * Isolated from the core entry so importing `sfn-diagram` never pulls in
 * `@aws-sdk/client-sfn` or shells out to `git`.
 *
 * Experimental: this subpath may change in a minor release. Its supported
 * consumers are the bundled GitHub Action and the `sfn-diagram comment gitlab`
 * CLI subcommand; pin an exact version if you build on it directly.
 *
 * @experimental
 *
 * @example
 * ```ts
 * import { runGitlabComment } from 'sfn-diagram/ci';
 *
 * const { exitCode, logs } = await runGitlabComment({
 *   aslGlob: '**\/*.asl.json,**\/*.asl.yaml,**\/*.asl.yml,**\/*.asl',
 *   commentTag: 'sfn-diagram-preview',
 *   executionMode: 'off',
 *   outputDir: 'sfn-diagram-artifacts',
 *   stateMachineArn: '',
 *   theme: 'light',
 * });
 * ```
 */
export {
    assembleCommentBody,
    buildAslFileSection,
    buildExecutionOverlaySection,
    buildLintSection,
    DEFAULT_ASL_GLOB,
    DEFAULT_DIAGRAM_OMISSION_NOTE,
    DEFAULT_EXECUTION_DIAGRAM_OMISSION_NOTE,
    DEFAULT_REPORT_FOOTER,
    DEFAULT_REPORT_HEADING,
    formatStateList,
    LINT_ERROR_DIAGRAM_NOTE,
    isAslDefinition,
    matchesPatterns,
    parseAslFile,
    parseAslJson,
    renderAslFileSection,
    renderExecutionOverlaySection,
} from './buildReport';
export type {
    AslFileChange,
    AslFileSection,
    AssembleCommentBodyParams,
    BuildAslFileSectionOptions,
    BuildExecutionOverlaySectionParams,
    BuildExecutionOverlaySectionResult,
    ExecutionOverlaySection,
    OverlayCandidate,
    ParseAslFileParams,
    RenderAslFileSectionOptions,
    RenderExecutionOverlaySectionOptions,
} from './buildReport';

export {
    getChangedAslFiles,
    readFileAtGitRef,
    readWorkingTreeFile,
} from './changedFiles';
export type { ChangedAslFile, GetChangedAslFilesParams } from './changedFiles';

export { fetchExecutionForOverlay } from './execution';
export type {
    ExecutionMode,
    FetchExecutionForOverlayParams,
    OverlayExecution,
} from './execution';

export {
    detectGitlabMergeRequestContext,
    MAX_INLINE_MERMAID_CHARS,
    resolveGitlabToken,
    runGitlabComment,
    upsertMergeRequestNote,
} from './gitlab';
export type {
    GitlabMergeRequestContext,
    RunGitlabCommentParams,
    RunGitlabCommentResult,
    UpsertMergeRequestNoteParams,
    UpsertMergeRequestNoteResult,
} from './gitlab';
