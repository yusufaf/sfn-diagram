/**
 * @module
 *
 * The interactive HTML viewer for `sfn-diagram` (the `sfn-diagram/html` subpath):
 * {@link generateHtml}, {@link generateHtmlAsync}, {@link generateViewerUpdate}, and the
 * execution-overlay wrappers {@link generateExecutionHtml} /
 * {@link generateExecutionHtmlAsync}.
 *
 * The viewer's script, styles and client-side relayout are most of the package's code.
 * In 2.0 they leave the core entry and live only here, so importing `sfn-diagram` for SVG
 * or Mermaid never pulls them in (#615).
 *
 * Every function runs one parse and derives every view of the diagram (the expanded one,
 * the collapsed one behind the toggle, the viewer's edge data) plus any `diff` /
 * `history` overlay from that single pass. A layout cache from `createLayoutCache` in
 * `sfn-diagram` works here too.
 *
 * @example
 * ```typescript
 * import { generateHtml } from 'sfn-diagram/html';
 * import { writeFileSync } from 'node:fs';
 *
 * const { html } = generateHtml({ aslDefinition: asl, theme: 'auto' });
 * writeFileSync('diagram.html', html);
 * ```
 */
import { parseAslSource } from './AslParser';
import { redactStateData } from './redact';
import { mergeOptions, mergeRecordOptions } from './config';
import { computeDiffStyling, computeStateDiff, summarizeDiff } from './diff';
import { computeExecutionStyling } from './execution';
import { computeCollapsePlan, styleCollapsedView } from './graph';
import { buildDiagramGraph, renderSvgGraph } from './pipeline';
import { buildStatusMap } from './diff';
import { MermaidRenderer } from './renderers';
import {
    buildEdgeData,
    buildViewerContent,
    collectStateData,
    minimapStartsCollapsed,
    resolveViewerTheme,
    wrapSvgInInteractiveHtml,
} from './renderers';
import { collectIconUrls, replaceIconUrls, resolveIconDataUris } from './utils/iconEmbedder';
import type { StateDiff } from './diff';
import type { ExecutionStyling } from './execution';
import type { LayoutCache } from './layout';
import type { MergedDiagramOptions } from './pipeline';
import type { RelayoutModel, RelayoutRenderOptions } from './renderers';
import type {
    AslDefinition,
    AslState,
    EdgeStyleOverride,
    ExecutionHistoryInput,
    ExecutionHtmlOutput,
    ExecutionSummary,
    GenerateExecutionHtmlParams,
    GenerateHtmlParams,
    GenerateViewerUpdateParams,
    GraphEdge,
    HtmlOutput,
    NodeStyle,
    RedactCallback,
    StateNode,
    SvgOutput,
    ViewerUpdate,
} from './types';

/** The per-node / per-edge styling an overlay contributes to one rendered view. */
interface OverlayStyling {
    edgeOverrides?: Record<string, EdgeStyleOverride>;
    nodeAnnotations?: Record<string, string>;
    nodeOverrides?: Record<string, Partial<NodeStyle>>;
}

/** The overlays a document was asked for, resolved against its graph. */
interface ResolvedOverlays {
    diff?: StateDiff;
    execution?: ExecutionStyling;
}

/**
 * Compose the diff and execution overlays for one view, then let the caller's own
 * `edgeOverrides` / `nodeAnnotations` / `nodeOverrides` win per key on top, exactly
 * as `generateDiff` and `generateExecution` each do on their own.
 *
 * When both overlays are present, the execution decides the colour of every state
 * that ran and the diff keeps the colour of every state it never reached — a removed
 * state is always one of those — while a changed state that ran carries its diff
 * status in its annotation (`modified · 1.2s`, or just `modified` for a state with
 * no duration to show), so neither signal is lost.
 */
function composeOverlayStyling(params: {
    options: MergedDiagramOptions;
    overlays: ResolvedOverlays;
}): OverlayStyling {
    const { options, overlays } = params;
    const { execution } = overlays;
    const diff = overlays.diff ? computeDiffStyling({ diff: overlays.diff }) : undefined;

    const nodeOverrides: Record<string, Partial<NodeStyle>> = { ...diff?.nodeOverrides };
    const nodeAnnotations: Record<string, string> = { ...diff?.nodeAnnotations };
    if (execution) {
        for (const [id, style] of Object.entries(execution.nodeOverrides)) {
            const diffStatus = diff?.statusByNodeId[id];
            if (diffStatus !== undefined && execution.statusByNodeId[id] === 'notReached') {
                continue;
            }
            nodeOverrides[id] = style;
            // The execution colour just replaced the diff colour, so the diff status
            // moves into the annotation — whether or not the state has a duration.
            if (diffStatus !== undefined) {
                nodeAnnotations[id] = [diffStatus, nodeAnnotations[id]]
                    .filter((part) => part !== undefined)
                    .join(' · ');
            }
        }
        for (const [id, annotation] of Object.entries(execution.nodeAnnotations)) {
            nodeAnnotations[id] =
                nodeAnnotations[id] === undefined ? annotation : `${nodeAnnotations[id]} · ${annotation}`;
        }
    }

    return {
        edgeOverrides: mergeRecordOptions(execution?.edgeOverrides, options.edgeOverrides),
        nodeAnnotations: mergeRecordOptions(nodeAnnotations, options.nodeAnnotations),
        nodeOverrides: mergeRecordOptions(nodeOverrides, options.nodeOverrides),
    };
}

/**
 * The render options as JSON can carry them: `iconResolver` is a function and has
 * already done its work (every node's `iconUrl` is resolved), so it is the one field
 * left out.
 */
function toRelayoutRenderOptions(options: MergedDiagramOptions): RelayoutRenderOptions {
    const serializable: Partial<MergedDiagramOptions> = { ...options };
    delete serializable.iconResolver;
    return serializable;
}

/**
 * Parse once, then render the expanded view, for {@link generateHtml},
 * {@link generateHtmlAsync} and {@link generateViewerUpdate}, and decide how the
 * viewer collapses containers. `collapse: false` is treated the same as `collapse:
 * []`: both mean "nothing to collapse", so neither should produce a toggle.
 *
 * Deciding via {@link computeCollapsePlan} first (a graph walk, no rendering)
 * means a no-op selection — an unmatched name, `false`, `[]`, or a containerless
 * diagram — never pays for a second layout and render just to discard it.
 *
 * With `relayout`, a diagram with something to collapse ships one view rendered with
 * per-container controls plus a {@link RelayoutModel}, and the viewer re-lays the
 * diagram out itself for whatever the reader collapses. Without it (a
 * `generateViewerUpdate` fragment, whose host swaps content in place), the fully
 * collapsed view is pre-rendered as a second view for the toggle to swap to.
 *
 * Either way a collapsed view's placeholders are styled by {@link styleCollapsedView}
 * from the expanded view's styling — a diff's `"<n> changed inside"`, an execution's
 * rolled-up status and `3/4 succeeded` summary — so the server's pre-rendered
 * collapsed view and the viewer's in-browser one agree.
 *
 * The raw parsed `edges` come back too, so the viewer's edge data is keyed off the
 * same parse the views were drawn from rather than a fresh one.
 */
function buildHtmlViews(params: {
    /** The definition as the caller passed it — the after side when diffing. */
    afterObj: AslDefinition;
    /** The definition to draw: `afterObj`, or the diff's merged definition. */
    aslObj: AslDefinition;
    /** Optional layout cache; both views below consult it. */
    cache?: LayoutCache;
    diff?: StateDiff;
    history?: ExecutionHistoryInput;
    /** Whether the reported timeline carries each run's input, output and cause. */
    includeExecutionPayloads?: boolean;
    options: MergedDiagramOptions;
    /** Whether the document can ship the in-browser relayout instead of a second view. */
    relayout: boolean;
    /** The caller's redaction hook, for the payloads the reported timeline carries. */
    redact?: RedactCallback;
}): {
    collapsedSvgOutput?: SvgOutput;
    edges: GraphEdge[];
    execution?: ExecutionSummary;
    mermaid: string;
    relayoutModel?: RelayoutModel;
    svgOutput: SvgOutput;
    title?: string;
} {
    const { afterObj, aslObj, cache, diff, history, includeExecutionPayloads, options, redact, relayout } =
        params;
    const resolvedCollapse = options.collapse ?? true;

    // Both views feed the interactive viewer, so both get clickable edges.
    const viewOptions: MergedDiagramOptions = {
        ...options,
        diagramTitle: options.diagramTitle ?? aslObj.Comment,
        edgeHitAreas: true,
    };

    const { edges, nodes, parsed } = buildDiagramGraph({
        definition: aslObj,
        options: viewOptions,
        removedContainerIds: diff?.removedContainerIds,
    });
    const overlays: ResolvedOverlays = {
        diff,
        execution:
            history === undefined
                ? undefined
                : computeExecutionStyling({
                      callerEdgeOverrides: options.edgeOverrides,
                      definition: aslObj,
                      edges,
                      history,
                      includeExecutionPayloads,
                      nodes,
                      redact,
                      // Report against the definition the caller passed: a diff's
                      // merged definition also holds removed states, which are not
                      // "unreached" states of the machine that actually ran.
                      summaryStateNames: Object.keys(afterObj.States),
                  }),
    };
    const expandedStyling: OverlayStyling =
        diff === undefined && history === undefined ? {} : composeOverlayStyling({ options, overlays });
    const overlayData = {
        callerOverrides: { nodeAnnotations: options.nodeAnnotations, nodeOverrides: options.nodeOverrides },
        ...(diff ? { diffChangedIds: diff.ownChanges } : {}),
        ...(overlays.execution ? { executionStatusByNodeId: overlays.execution.statusByNodeId } : {}),
    };

    const plan = computeCollapsePlan({ collapse: resolvedCollapse, edges, nodes });
    // A target whose closure is empty (a container with no descendants) collapses to
    // itself; leaving it out is the same guard the two-view path applies by comparing
    // node counts, decided here from the plan instead of from a discarded render.
    const collapseTargets = [...plan.effectiveTargets].filter(
        (id) => (plan.hiddenIdsByTarget.get(id)?.size ?? 0) > 0,
    );
    const useRelayout = relayout && collapseTargets.length > 0;

    const expandedOptions: MergedDiagramOptions = {
        ...viewOptions,
        ...expandedStyling,
        collapse: undefined,
        collapseControls: useRelayout,
    };
    const svgOutput = renderSvgGraph({ cache, edges, nodes, options: expandedOptions });

    const relayoutModel: RelayoutModel | undefined = useRelayout
        ? {
              ...overlayData,
              collapseTargets,
              edges,
              nodes,
              options: toRelayoutRenderOptions(expandedOptions),
          }
        : undefined;

    const collapsedSvgOutput =
        plan.effectiveTargets.size > 0 && !useRelayout
            ? renderSvgGraph({
                  cache,
                  edges,
                  nodes,
                  options: {
                      ...viewOptions,
                      ...expandedStyling,
                      ...styleCollapsedView({ ...overlayData, expanded: expandedStyling, nodes, plan }),
                      collapse: resolvedCollapse,
                      // By default each view hashes its own, different output; an
                      // explicit prefix would otherwise be shared by both views.
                      idPrefix: options.idPrefix === undefined ? undefined : `${options.idPrefix}collapsed-`,
                  },
              })
            : undefined;

    // The toolbar's "copy as Mermaid" hands out source the browser cannot render for
    // itself: the viewer bundle may only contain src/renderers/viewer/**, and
    // MermaidRenderer is outside it. Built from the same graph the expanded view was
    // drawn from - the view the document opens on - so the copy matches what is on
    // screen rather than a second parse of the definition.
    //
    // Including the overlay. Mermaid has class definitions for both (the same ones
    // generateMermaidDiff and generateMermaidExecution emit), and the styling is
    // already computed above for the SVG, so a copy taken from a diff or an execution
    // document describes what the reader is looking at rather than a bare structure
    // that silently drops the colours they came for.
    const mermaid = new MermaidRenderer().render({
        asl: aslObj,
        customColors: options.customColors,
        edges,
        ...(overlays.execution
            ? { executionClasses: overlays.execution.statusByNodeId }
            : {}),
        layout: options.layout,
        nodeAnnotations: options.nodeAnnotations,
        nodes,
        showVariables: options.showVariables,
        ...(diff ? { stateClasses: buildStatusMap(diff) } : {}),
        theme: options.theme,
    }).code;

    return {
        collapsedSvgOutput,
        edges: parsed.edges,
        execution: overlays.execution?.summary,
        mermaid,
        relayoutModel,
        svgOutput,
        title: viewOptions.diagramTitle,
    };
}

/**
 * Render the expanded view plus (via {@link buildHtmlViews}) the collapsed one, then
 * apply the "is the collapsed view worth shipping" nodeCount guard: a requested target
 * can resolve to an `effectiveTargets` entry whose own closure is still empty (a
 * container with no descendants), which would otherwise ship a second view identical
 * to the first behind a toggle button that does nothing.
 *
 * Shared by {@link generateHtml}, {@link generateHtmlAsync} and
 * {@link generateViewerUpdate} so the three can never disagree on when a diagram gets
 * a collapse toggle.
 */
function buildHtmlViewParts(params: {
    afterObj: AslDefinition;
    aslObj: AslDefinition;
    cache?: LayoutCache;
    diff?: StateDiff;
    history?: ExecutionHistoryInput;
    includeExecutionPayloads?: boolean;
    options: MergedDiagramOptions;
    redact?: RedactCallback;
    relayout: boolean;
}): {
    collapsedSvg?: string;
    collapsedSvgOutput?: SvgOutput;
    edges: GraphEdge[];
    execution?: ExecutionSummary;
    mermaid: string;
    relayoutModel?: RelayoutModel;
    svgOutput: SvgOutput;
    title?: string;
} {
    const { collapsedSvgOutput, edges, execution, mermaid, relayoutModel, svgOutput, title } =
        buildHtmlViews(params);
    const collapsedSvg =
        collapsedSvgOutput && collapsedSvgOutput.metadata.nodeCount < svgOutput.metadata.nodeCount
            ? collapsedSvgOutput.svg
            : undefined;
    return { collapsedSvg, collapsedSvgOutput, edges, execution, mermaid, relayoutModel, svgOutput, title };
}

/**
 * Resolve the inputs {@link generateHtml} and {@link generateHtmlAsync} share: the
 * definition to draw (the merged before/after definition when diffing, so removed
 * states stay visible), the classified diff, and the merged options.
 */
function resolveHtmlInputs(params: GenerateHtmlParams): {
    afterObj: AslDefinition;
    aslObj: AslDefinition;
    cache?: LayoutCache;
    diff?: StateDiff;
    history?: ExecutionHistoryInput;
    includeExecutionPayloads?: boolean;
    nonce?: string;
    options: MergedDiagramOptions;
    redact?: RedactCallback;
} {
    const {
        aslDefinition,
        cache,
        diff: diffOverlay,
        history,
        includeExecutionPayloads,
        nonce,
        redact,
        ...options
    } = params;
    const afterObj = parseAslSource({ source: aslDefinition });
    const diff = diffOverlay
        ? computeStateDiff(parseAslSource({ source: diffOverlay.before }), afterObj)
        : undefined;
    return {
        afterObj,
        aslObj: diff?.mergedAsl ?? afterObj,
        cache,
        diff,
        history,
        includeExecutionPayloads,
        nonce,
        options: mergeOptions(options),
        redact,
    };
}

/**
 * The detail panel's state data for the drawn definition. A diff draws its merged
 * definition, in which each removed state is only an orphan stub, so those entries
 * are swapped for the state's real ASL from the `before` side.
 */
function collectHtmlStateData(params: {
    aslObj: AslDefinition;
    diff?: StateDiff;
    redact?: RedactCallback;
}): Record<string, AslState> {
    const { aslObj, diff, redact } = params;
    // Redaction is applied to the merged record, not to `collectStateData`'s half of
    // it: a removed state's real ASL comes from the diff's `before` side and would
    // otherwise be the one path into the document that the hook never sees.
    return redactStateData({
        redact,
        stateData: { ...collectStateData({ definition: aslObj }), ...diff?.removedStates },
    });
}

/** Assemble {@link HtmlOutput.metadata}, adding an overlay's summary only when it ran. */
function buildHtmlMetadata(params: {
    diff?: StateDiff;
    execution?: ExecutionSummary;
    svgOutput: SvgOutput;
}): HtmlOutput['metadata'] {
    const { diff, execution, svgOutput } = params;
    return {
        ...svgOutput.metadata,
        ...(diff ? { diff: summarizeDiff(diff) } : {}),
        ...(execution ? { execution } : {}),
    };
}

/**
 * Generate a self-contained interactive HTML diagram from an ASL definition.
 *
 * Wraps the SVG output in an HTML document with an inline vanilla-JS controller
 * providing pan/zoom, state search (press `/` to focus, `Enter` to cycle hits),
 * and a click-a-state detail panel showing the state's raw ASL. No external
 * dependencies, so it opens from `file://`.
 *
 * Optional overlays draw on the same document: `history` colours each state by its
 * execution outcome and emphasizes the taken path (what {@link generateExecutionHtml}
 * produces), and `diff` renders the definition as a change against an earlier one
 * (what `generateDiff` draws, in the viewer). The two compose — see
 * {@link GenerateHtmlParams.diff} for how a state that both changed and ran is shown.
 *
 * @param params - ASL definition plus the same options as `generateSvg` from `sfn-diagram`, and
 *   optionally `history` and/or `diff`.
 * @returns The HTML document string plus dimensions and metadata. `metadata.execution`
 *   and `metadata.diff` carry each overlay's summary when it was requested.
 *
 * @example
 * ```typescript
 * import { generateHtml } from 'sfn-diagram/html';
 * import { writeFileSync } from 'node:fs';
 * const { html } = generateHtml({ aslDefinition: asl });
 * writeFileSync('diagram.html', html);
 * ```
 *
 * @example
 * ```typescript
 * // A run's outcome painted onto a diff of the definition it ran against
 * const { html, metadata } = generateHtml({
 *   aslDefinition: after,
 *   diff: { before },
 *   history: events,
 * });
 * console.log(metadata.diff?.modified, metadata.execution?.failed);
 * ```
 *
 * @remarks
 * With `showIcons: true` the embedded SVG references CDN-hosted AWS service icons,
 * so the document is not fully offline. Use {@link generateHtmlAsync} to inline
 * those icons as data URIs.
 *
 * Overlays collapse like a plain diagram. A `diff` placeholder that hides a change is
 * annotated `"<n> changed inside"`; a `history` placeholder takes the status rolled up
 * from the states it hides (any failure makes it `failed`, otherwise any `aborted`
 * makes it `aborted`, otherwise any `running` makes it `running`, otherwise the
 * container's own outcome) and a `3/4 succeeded` summary beside its own duration.
 */
export function generateHtml(params: GenerateHtmlParams): HtmlOutput {
    const { afterObj, aslObj, cache, diff, history, includeExecutionPayloads, nonce, options, redact } =
        resolveHtmlInputs(params);

    const { collapsedSvg, collapsedSvgOutput, edges, execution, mermaid, relayoutModel, svgOutput, title } =
        buildHtmlViewParts({
            afterObj,
            aslObj,
            cache,
            diff,
            history,
            includeExecutionPayloads,
            options,
            redact,
            relayout: true,
        });

    return {
        height: svgOutput.height,
        html: wrapSvgInInteractiveHtml({
            collapsedNodeCount: collapsedSvg ? collapsedSvgOutput?.metadata.nodeCount : undefined,
            collapsedSvg,
            edgeData: buildEdgeData({ edges }),
            mermaid,
            nodeCount: svgOutput.metadata.nodeCount,
            nonce,
            relayoutModel,
            stateData: collectHtmlStateData({ aslObj, diff, redact }),
            svg: svgOutput.svg,
            theme: resolveViewerTheme({ theme: options.theme }),
            timeline: execution?.timeline,
            title,
        }),
        metadata: buildHtmlMetadata({ diff, execution, svgOutput }),
        width: svgOutput.width,
    };
}

/**
 * Render diagram content a running interactive viewer can swap in, without rebuilding
 * the surrounding document. Counterpart to {@link generateHtml} for hosts that keep one
 * viewer alive across re-renders (e.g. the VS Code preview) and want to patch it in
 * place rather than replace the whole document on every edit.
 *
 * By default the fragment carries the expanded view and, when there is something to
 * collapse, the fully collapsed one for the toggle to swap to. With `relayout: true`
 * it carries one view with per-container controls plus a `relayoutModel` instead —
 * for a viewer whose document `generateHtml` produced for a diagram with a container,
 * which is what ships the relayout bundle the model needs.
 *
 * @param params - ASL definition plus the same options as `generateSvg` from `sfn-diagram`, and
 *   optionally `relayout`.
 * @returns Content markup plus the data the viewer needs to rewire it.
 *
 * @example
 * ```typescript
 * import { generateViewerUpdate } from 'sfn-diagram/html';
 * const update = generateViewerUpdate({ aslDefinition: asl });
 * webview.postMessage({ command: 'updateContent', ...update });
 * ```
 */
export function generateViewerUpdate(params: GenerateViewerUpdateParams): ViewerUpdate {
    const { aslDefinition, cache, redact, relayout = false, ...options } = params;
    const aslObj = parseAslSource({ source: aslDefinition });
    const mergedOptions = mergeOptions(options);

    const { collapsedSvg, collapsedSvgOutput, edges, mermaid, relayoutModel, svgOutput } = buildHtmlViewParts({
        afterObj: aslObj,
        aslObj,
        cache,
        options: mergedOptions,
        relayout,
    });

    return {
        contentHtml: buildViewerContent({
            collapsedMinimapCollapsed: collapsedSvg
                ? minimapStartsCollapsed({ nodeCount: collapsedSvgOutput?.metadata.nodeCount })
                : undefined,
            collapsedSvg,
            minimapCollapsed: minimapStartsCollapsed({ nodeCount: svgOutput.metadata.nodeCount }),
            svg: svgOutput.svg,
        }),
        edgeData: buildEdgeData({ edges }),
        hasCollapsedView: collapsedSvg !== undefined,
        mermaid,
        metadata: svgOutput.metadata,
        ...(relayoutModel ? { relayoutModel } : {}),
        stateData: redactStateData({ redact, stateData: collectStateData({ definition: aslObj }) }),
    };
}

/**
 * Generate a fully offline interactive HTML diagram from an ASL definition.
 *
 * Identical to {@link generateHtml} — overlays included — except AWS service icons
 * are fetched once and inlined as base64 data URIs, so the document has no external
 * references even with `showIcons: true`. An icon shared by the expanded and collapsed
 * views is fetched once for both, and the embedded relayout model carries the same
 * data URIs, so a container collapsed in the browser re-renders offline too. When the
 * diagram has no remote icons this costs nothing — no icon is fetched and no network
 * request is made.
 *
 * @param params - ASL definition plus the same options as `generateSvg` from `sfn-diagram`, and
 *   optionally `history` and/or `diff`.
 * @returns Promise resolving to the HTML document string plus dimensions and metadata.
 *
 * @example
 * ```typescript
 * import { generateHtmlAsync } from 'sfn-diagram/html';
 * import { writeFileSync } from 'node:fs';
 * const { html } = await generateHtmlAsync({ aslDefinition: asl, showIcons: true });
 * writeFileSync('diagram.html', html); // opens offline, icons included
 * ```
 */
export async function generateHtmlAsync(params: GenerateHtmlParams): Promise<HtmlOutput> {
    const { afterObj, aslObj, cache, diff, history, includeExecutionPayloads, nonce, options, redact } =
        resolveHtmlInputs(params);

    const { collapsedSvg, collapsedSvgOutput, edges, execution, mermaid, relayoutModel, svgOutput, title } =
        buildHtmlViewParts({
            afterObj,
            aslObj,
            cache,
            diff,
            history,
            includeExecutionPayloads,
            options,
            redact,
            relayout: true,
        });

    // The nodeCount guard has already run, so a discarded collapsed view never pays
    // for icon embedding; the views that survive share one fetch per icon. The
    // expanded view draws every icon the relayout model can ever need, so its URLs
    // cover the model's nodes as well.
    const svgs = collapsedSvg === undefined ? [svgOutput.svg] : [svgOutput.svg, collapsedSvg];
    const urls = collectIconUrls({ svgs });
    const urlToDataUri = urls.length === 0 ? new Map<string, string>() : await resolveIconDataUris({ urls });
    const [embeddedSvg, embeddedCollapsedSvg] = svgs.map((svg) => replaceIconUrls({ svg, urlToDataUri }));
    const embeddedModel =
        relayoutModel && urlToDataUri.size > 0
            ? { ...relayoutModel, nodes: relayoutModel.nodes.map((node) => withEmbeddedIcon(node, urlToDataUri)) }
            : relayoutModel;

    return {
        height: svgOutput.height,
        html: wrapSvgInInteractiveHtml({
            collapsedNodeCount: collapsedSvg ? collapsedSvgOutput?.metadata.nodeCount : undefined,
            collapsedSvg: embeddedCollapsedSvg,
            edgeData: buildEdgeData({ edges }),
            mermaid,
            nodeCount: svgOutput.metadata.nodeCount,
            nonce,
            relayoutModel: embeddedModel,
            stateData: collectHtmlStateData({ aslObj, diff, redact }),
            svg: embeddedSvg,
            theme: resolveViewerTheme({ theme: options.theme }),
            timeline: execution?.timeline,
            title,
        }),
        metadata: buildHtmlMetadata({ diff, execution, svgOutput }),
        width: svgOutput.width,
    };
}

/** A copy of `node` whose `iconUrl`, if it was fetched, now points at its data URI. */
function withEmbeddedIcon(node: StateNode, urlToDataUri: Map<string, string>): StateNode {
    const dataUri = node.iconUrl === undefined ? undefined : urlToDataUri.get(node.iconUrl);
    return dataUri === undefined ? node : { ...node, iconUrl: dataUri };
}

/**
 * Reshape {@link generateHtml}'s output into the {@link ExecutionHtmlOutput} the
 * execution wrappers have always returned: the execution summary flattened into
 * `metadata` beside the node and edge counts.
 */
function toExecutionHtmlOutput(output: HtmlOutput): ExecutionHtmlOutput {
    const { height, html, metadata, width } = output;
    // `history` was supplied, so the execution summary is always present.
    const execution = metadata.execution as ExecutionSummary;
    return {
        height,
        html,
        metadata: { ...execution, edgeCount: metadata.edgeCount, nodeCount: metadata.nodeCount },
        width,
    };
}

/**
 * Generate a self-contained interactive HTML execution overlay: the same viewer
 * {@link generateHtml} produces (pan/zoom, search, minimap, click-a-state/edge detail
 * panel), wrapped around `generateExecution`'s coloured, taken-path-emphasized
 * SVG rather than a plain diagram.
 *
 * A thin wrapper over `generateHtml({ history })`, kept for its
 * {@link ExecutionHtmlOutput} shape; new code can call {@link generateHtml} directly
 * and read `metadata.execution`.
 *
 * @param params.aslDefinition - ASL definition as an object or JSON string
 * @param params.history - Execution history: events array, GetExecutionHistory response, or JSON string
 * @param params.nonce - Content-Security-Policy nonce for the embedded `<style>`/`<script>` tags
 * @param params - Any additional `DiagramOptions`
 * @returns {@link ExecutionHtmlOutput} with the HTML document and a per-status summary
 *
 * @example
 * ```typescript
 * import { generateExecutionHtml } from 'sfn-diagram/html';
 * const { html } = generateExecutionHtml({ aslDefinition: asl, history: events });
 * ```
 *
 * @remarks
 * With `showIcons: true` the embedded SVG references CDN-hosted AWS service icons, so
 * the document is not fully offline. Use {@link generateExecutionHtmlAsync} to inline
 * those icons as data URIs.
 */
export function generateExecutionHtml(params: GenerateExecutionHtmlParams): ExecutionHtmlOutput {
    return toExecutionHtmlOutput(generateHtml(params));
}

/**
 * Generate a fully offline interactive HTML execution overlay from an ASL definition
 * and execution history.
 *
 * Identical to {@link generateExecutionHtml}, except AWS service icons are fetched
 * once and inlined as base64 data URIs, so the document has no external references
 * even with `showIcons: true`. A thin wrapper over `generateHtmlAsync({ history })`.
 *
 * @param params.aslDefinition - ASL definition as an object or JSON string
 * @param params.history - Execution history: events array, GetExecutionHistory response, or JSON string
 * @param params.nonce - Content-Security-Policy nonce for the embedded `<style>`/`<script>` tags
 * @param params - Any additional `DiagramOptions`
 * @returns Promise resolving to {@link ExecutionHtmlOutput} with the HTML document and a per-status summary
 *
 * @example
 * ```typescript
 * import { generateExecutionHtmlAsync } from 'sfn-diagram/html';
 * const { html } = await generateExecutionHtmlAsync({
 *     aslDefinition: asl,
 *     history: events,
 *     showIcons: true,
 * });
 * ```
 */
export async function generateExecutionHtmlAsync(
    params: GenerateExecutionHtmlParams,
): Promise<ExecutionHtmlOutput> {
    return toExecutionHtmlOutput(await generateHtmlAsync(params));
}

export type {
    ExecutionHtmlOutput,
    GenerateExecutionHtmlParams,
    GenerateHtmlParams,
    GenerateViewerUpdateParams,
    HtmlDiffOverlay,
    HtmlOutput,
    ViewerUpdate,
} from './types';
export type { ViewerTheme } from './renderers';
