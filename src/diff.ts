import type {
    AslDefinition,
    AslState,
    DiffOutput,
    DiffStateSummary,
    DiffStatus,
    GenerateDiffParams,
    GenerateMermaidDiffParams,
    MermaidDiffOutput,
    NodeStyle,
    QueryLanguage,
} from './types';
import { parseAslSource } from './AslParser';
import { buildDiagramGraph, renderSvgGraph } from './pipeline';
import { resolveQueryLanguage } from './utils/jsonata';
import { mergeOptions, mergeRecordOptions } from './config';
import type { CollapsePlan } from './graph';
import {
    applyCollapse,
    buildIdResolver,
    computeCollapsePlan,
    computeContainerChangeAnnotations,
    DIFF_COLORS,
    getMapProcessor,
} from './graph';
import type { ScopePath } from './graph';
import { MermaidRenderer } from './renderers';

// Lives in `graph/containerChanges` so the viewer's relayout bundle can annotate a
// collapsed placeholder without this module; re-exported here where it started.
export { computeContainerChangeAnnotations };
export type { ComputeContainerChangeAnnotationsParams } from './graph';

/**
 * Serialize a value with object keys sorted recursively so that two semantically
 * equivalent state definitions compare equal regardless of property ordering.
 * Array order is preserved (it is significant in ASL, e.g. Choices priority).
 */
function stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value) ?? 'null';
    }
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(',')}]`;
    }
    const entries = Object.keys(value as Record<string, unknown>)
        .sort()
        .map(
            (key) =>
                `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`
        );
    return `{${entries.join(',')}}`;
}

interface ToOrphanStateParams {
    /** The top-level `QueryLanguage` of the definition the state was removed from. */
    machineQueryLanguage: QueryLanguage | undefined;
    /** The removed state. */
    state: AslState;
}

/**
 * Strip transition fields so a removed state renders as an orphan End node.
 *
 * The orphan is parsed as part of the *after* definition, whose top-level
 * `QueryLanguage` may differ from the one it was written under, so it carries its
 * own resolved mode: a JSONata Fail `Error` removed while the machine went back to
 * JSONPath would otherwise render with its `{% %}` delimiters intact.
 */
function toOrphanState(params: ToOrphanStateParams): AslState {
    const { machineQueryLanguage, state } = params;
    const base: AslState = {
        End: true,
        QueryLanguage: resolveQueryLanguage({ machineQueryLanguage, state }),
        Type: state.Type,
    };
    if (state.Type === 'Fail') {
        if (state.Cause !== undefined) base.Cause = state.Cause;
        if (state.Error !== undefined) base.Error = state.Error;
        if (state.CausePath !== undefined) base.CausePath = state.CausePath;
        if (state.ErrorPath !== undefined) base.ErrorPath = state.ErrorPath;
    }
    return base;
}

/** Result of comparing the state sets of two ASL definitions. */
/** The classified outcome of comparing two definitions, from {@link computeStateDiff}. */
export interface StateDiff {
    added: string[];
    /** `after` states plus removed states re-added as orphan end-nodes */
    mergedAsl: AslDefinition;
    modified: string[];
    /**
     * Every added/removed id plus the modified ids whose *own* definition changed —
     * a container that is modified only because a state inside it changed is left
     * out, so counting these inside a collapsed placeholder yields one per edit.
     */
    ownChanges: string[];
    removed: string[];
    /** Every id `removed` lists, with the id of the container it was removed from, if any. */
    removedContainerIds: Map<string, string | undefined>;
    /**
     * Each removed state's definition as it was in `before`, keyed by the same id
     * `removed` lists. `mergedAsl` only carries an orphan stub for it, so this is the
     * only place its real ASL survives for a detail panel to show.
     */
    removedStates: Record<string, AslState>;
    unchanged: string[];
}

/**
 * One step from a `States` block down into a nested one: which container was
 * entered and, for a Parallel, which of its branches.
 */
type ScopeStep =
    | { containerName: string; index: number; kind: 'branch' }
    | { containerName: string; kind: 'processor' };

/**
 * A state's classification together with where it sits, so its node id can be
 * resolved once the merged definition exists.
 */
interface ClassifiedState {
    name: string;
    /** False for a container whose only change is inside its nested `States`. */
    ownChange: boolean;
    /** The `before` definition of a removed state; absent for every other status. */
    removedState?: AslState;
    status: DiffStatus | 'unchanged';
    steps: ScopeStep[];
}

/** A container with each nested `States` block blanked, for comparing its own fields. */
function withoutNestedStates(state: AslState): AslState {
    if (state.Type === 'Parallel' && Array.isArray(state.Branches)) {
        return { ...state, Branches: state.Branches.map((branch) => ({ ...branch, States: {} })) };
    }
    if (state.Type === 'Map') {
        if (state.ItemProcessor) {
            return { ...state, ItemProcessor: { ...state.ItemProcessor, States: {} } };
        }
        if (state.Iterator) {
            return { ...state, Iterator: { ...state.Iterator, States: {} } };
        }
    }
    return state;
}

/**
 * Pair each `after` branch with the `before` branch it evolved from: by `StartAt`
 * first, so inserting or reordering a branch does not shift every later branch onto
 * the wrong partner, then by position for the branches that changed their start
 * state. An unmatched `after` branch is new; an unmatched `before` branch is gone.
 */
function pairBranches(
    afterBranches: AslDefinition[],
    beforeBranches: AslDefinition[] | undefined,
): Array<AslDefinition | undefined> {
    const unclaimed = new Set((beforeBranches ?? []).map((_, index) => index));
    const claim = (index: number | undefined): AslDefinition | undefined => {
        if (index === undefined || !unclaimed.has(index)) return undefined;
        unclaimed.delete(index);
        return beforeBranches![index];
    };

    const byStart = afterBranches.map((branch) => {
        const match = (beforeBranches ?? []).findIndex(
            (candidate, index) => unclaimed.has(index) && candidate.StartAt === branch.StartAt,
        );
        return claim(match === -1 ? undefined : match);
    });
    return byStart.map((paired, index) => paired ?? claim(index));
}

/** Parameters for {@link diffStates}. */
interface DiffStatesParams {
    /** The `after` side of the block being compared. */
    afterStates: Record<string, AslState>;
    /** Top-level `QueryLanguage` of the *before* definition, stamped onto orphans. */
    beforeQueryLanguage: QueryLanguage | undefined;
    /**
     * The `before` side of the block, or `undefined` when the whole block is new —
     * inside an added container, or a container whose type changed under it.
     */
    beforeStates: Record<string, AslState> | undefined;
    /** Accumulator every visited state is appended to. */
    classified: ClassifiedState[];
    /** Path from the root `States` block to this one. */
    steps: ScopeStep[];
}

/**
 * Compare one `States` block and every block nested inside it, returning the merged
 * copy of the `after` block with removed states re-inserted as orphans in the scope
 * they were removed from.
 *
 * A container is compared as a whole, so a change anywhere inside it still marks the
 * container itself modified — the collapsed-placeholder colour relies on that — and
 * its descendants are then classified individually on top. The descendants of a
 * removed container (or of a Parallel branch that no longer exists) are not listed:
 * the orphan stub is the only trace of that subtree in the diagram, and a bare name
 * with no node behind it could alias a surviving state with the same name.
 */
function diffStates(params: DiffStatesParams): Record<string, AslState> {
    const { afterStates, beforeQueryLanguage, beforeStates, classified, steps } = params;
    const merged: Record<string, AslState> = {};

    // Own-property lookups only: a state named `constructor` or `toString` must not
    // be compared against, or hidden behind, `Object.prototype`.
    const beforeState = (name: string): AslState | undefined =>
        beforeStates !== undefined && Object.hasOwn(beforeStates, name) ? beforeStates[name] : undefined;

    for (const [name, afterState] of Object.entries(afterStates)) {
        const before = beforeState(name);
        const status: ClassifiedState['status'] =
            before === undefined
                ? 'added'
                : stableStringify(before) !== stableStringify(afterState)
                  ? 'modified'
                  : 'unchanged';
        const ownChange =
            status !== 'unchanged' &&
            (before === undefined ||
                stableStringify(withoutNestedStates(before)) !==
                    stableStringify(withoutNestedStates(afterState)));
        classified.push({ name, ownChange, status, steps });

        // Only a container of the same type on both sides has scopes to pair up; a
        // Task that became a Parallel has no "before" block for its branches to diff
        // against, so every state in them is new.
        const beforeContainer = before?.Type === afterState.Type ? before : undefined;
        const recurse = (
            block: AslDefinition,
            beforeBlock: AslDefinition | undefined,
            step: ScopeStep,
        ): AslDefinition => ({
            ...block,
            States: diffStates({
                afterStates: block.States,
                beforeQueryLanguage,
                beforeStates: beforeBlock?.States,
                classified,
                steps: [...steps, step],
            }),
        });

        let mergedState = afterState;
        if (afterState.Type === 'Parallel' && Array.isArray(afterState.Branches)) {
            const paired = pairBranches(afterState.Branches, beforeContainer?.Branches);
            mergedState = {
                ...afterState,
                Branches: afterState.Branches.map((branch, index) =>
                    recurse(branch, paired[index], {
                        containerName: name,
                        index,
                        kind: 'branch',
                    })
                ),
            };
        } else if (afterState.Type === 'Map') {
            const processor = getMapProcessor(afterState);
            if (processor) {
                const beforeProcessor = beforeContainer ? getMapProcessor(beforeContainer) : undefined;
                const mergedProcessor = recurse(processor, beforeProcessor, {
                    containerName: name,
                    kind: 'processor',
                });
                mergedState =
                    afterState.ItemProcessor !== undefined
                        ? { ...afterState, ItemProcessor: mergedProcessor }
                        : { ...afterState, Iterator: mergedProcessor };
            }
        }
        merged[name] = mergedState;
    }

    for (const [name, state] of Object.entries(beforeStates ?? {})) {
        if (Object.hasOwn(afterStates, name)) continue;
        classified.push({ name, ownChange: true, removedState: state, status: 'removed', steps });
        merged[name] = toOrphanState({ machineQueryLanguage: beforeQueryLanguage, state });
    }

    return merged;
}

/**
 * Compare two ASL definitions at the state level, classifying every state — nested
 * ones included — as added / modified / removed / unchanged and producing a merged
 * definition that keeps removed states visible as orphan end-nodes in the scope they
 * were removed from. Shared by the SVG and Mermaid diff renderers.
 *
 * The returned names are node ids as assigned by the parser's id resolver for the
 * merged definition, so they line up with `data-state-id` / `nodeOverrides`: a nested
 * state keeps its bare name unless it repeats elsewhere, in which case it is scoped
 * exactly as the rendered diagram scopes it.
 */
/**
 * Compare two definitions state by state, producing the merged definition the diff
 * renders and every classified id. Exported for `generateHtml`'s `diff` overlay; the
 * public diff entry points are {@link generateDiff} and {@link generateMermaidDiff}.
 */
export function computeStateDiff(beforeAsl: AslDefinition, afterAsl: AslDefinition): StateDiff {
    const classified: ClassifiedState[] = [];
    const mergedStates = diffStates({
        afterStates: afterAsl.States,
        beforeQueryLanguage: beforeAsl.QueryLanguage,
        beforeStates: beforeAsl.States,
        classified,
        steps: [],
    });
    const mergedAsl: AslDefinition = { ...afterAsl, States: mergedStates };

    const resolver = buildIdResolver({ definition: mergedAsl });
    const scopeFor = (steps: ScopeStep[]): ScopePath =>
        steps.reduce<ScopePath>(
            (scope, step) =>
                step.kind === 'branch'
                    ? resolver.branchScope(scope, step.containerName, step.index)
                    : resolver.processorScope(scope, step.containerName),
            ''
        );

    const added: string[] = [];
    const modified: string[] = [];
    const ownChanges: string[] = [];
    const removed: string[] = [];
    const unchanged: string[] = [];
    const removedContainerIds = new Map<string, string | undefined>();
    const removedStates: Record<string, AslState> = {};
    const buckets = { added, modified, removed, unchanged };
    for (const { name, ownChange, removedState, status, steps } of classified) {
        const id = resolver.resolve(scopeFor(steps), name);
        buckets[status].push(id);
        if (ownChange) ownChanges.push(id);
        if (removedState) {
            const container = steps.at(-1);
            removedContainerIds.set(
                id,
                container && resolver.resolve(scopeFor(steps.slice(0, -1)), container.containerName)
            );
            removedStates[id] = removedState;
        }
    }

    return { added, mergedAsl, modified, ownChanges, removed, removedContainerIds, removedStates, unchanged };
}

/** Map each changed state to its diff status for per-node highlighting. */
export function buildStatusMap(diff: StateDiff): Record<string, DiffStatus> {
    const statusByState: Record<string, DiffStatus> = {};
    for (const name of diff.added) statusByState[name] = 'added';
    for (const name of diff.modified) statusByState[name] = 'modified';
    for (const name of diff.removed) statusByState[name] = 'removed';
    return statusByState;
}

/** Parameters for {@link computeDiffStyling}. */
export interface ComputeDiffStylingParams {
    /** The diff to colour. */
    diff: StateDiff;
    /**
     * The collapse plan of the view being styled, when it is a collapsed one: each
     * placeholder hiding a change gets the amber override and a `"<n> changed inside"`
     * annotation. Omit for an expanded view, where every change is visible.
     */
    plan?: CollapsePlan;
}

/** What {@link computeDiffStyling} contributes to a render, keyed by node id. */
export interface DiffStyling {
    /** `"<n> changed inside"` for collapsed placeholders hiding a change. */
    nodeAnnotations: Record<string, string>;
    /** Diff colour per changed node (and per placeholder hiding a change). */
    nodeOverrides: Record<string, Partial<NodeStyle>>;
    /** Which category each coloured node fell into. */
    statusByNodeId: Record<string, Exclude<DiffStatus, 'unchanged'>>;
}

/**
 * Turn a classified diff into per-node styling for one view: the pure core of
 * {@link generateDiff}, shared with `generateHtml`'s `diff` overlay. It never touches
 * layout or rendering.
 *
 * @param params - The diff, and the collapse plan when styling a collapsed view
 * @returns Node colouring and annotations keyed by node id
 *
 * @example
 * ```typescript
 * const diff = computeStateDiff(before, after);
 * const { nodeOverrides } = computeDiffStyling({ diff });
 * ```
 */
export function computeDiffStyling(params: ComputeDiffStylingParams): DiffStyling {
    const { diff, plan } = params;
    const { added, modified, ownChanges, removed } = diff;

    // Build nodeOverrides for diff coloring
    const nodeOverrides: Record<string, Partial<NodeStyle>> = {};
    const statusByNodeId: Record<string, Exclude<DiffStatus, 'unchanged'>> = {};
    for (const name of added) {
        nodeOverrides[name] = DIFF_COLORS.added;
        statusByNodeId[name] = 'added';
    }
    for (const name of modified) {
        nodeOverrides[name] = DIFF_COLORS.modified;
        statusByNodeId[name] = 'modified';
    }
    for (const name of removed) {
        nodeOverrides[name] = DIFF_COLORS.removed;
        statusByNodeId[name] = 'removed';
    }

    // A changed state hidden inside a collapsed container's placeholder would
    // otherwise carry no visible trace of the change. Flag the placeholder itself.
    let nodeAnnotations: Record<string, string> = {};
    if (plan) {
        // Own changes only: a nested container that is modified purely because one
        // of its own children changed would otherwise be counted on top of that child.
        const changed = computeContainerChangeAnnotations({
            changedNames: new Set(ownChanges),
            effectiveTargets: plan.effectiveTargets,
            existingOverrides: nodeOverrides,
            hiddenIdsByTarget: plan.hiddenIdsByTarget,
        });
        nodeAnnotations = changed.nodeAnnotations;
        for (const id of Object.keys(changed.nodeOverrides)) {
            nodeOverrides[id] = changed.nodeOverrides[id];
            statusByNodeId[id] = 'modified';
        }
    }

    return { nodeAnnotations, nodeOverrides, statusByNodeId };
}

/** The per-category summary every diff output reports, from a {@link StateDiff}. */
export function summarizeDiff(diff: StateDiff): DiffStateSummary {
    const { added, modified, removed, unchanged } = diff;
    return { added, modified, removed, unchanged };
}

/**
 * Generate an SVG diff diagram comparing two AWS Step Functions ASL definitions.
 *
 * Added states are highlighted green, modified states yellow, and removed states red.
 * Removed states are included as orphan end-nodes so they remain visible in the diagram.
 *
 * @param params.before - The original (base) ASL definition
 * @param params.after  - The new (head) ASL definition
 * @param params.cache  - Optional layout cache from `createLayoutCache`
 * @param params        - Any additional {@link DiagramOptions} passed through to generateSvg
 *
 * @remarks
 * With `collapse` set, a changed state that ends up inside a collapsed container's
 * placeholder would otherwise vanish from the diagram along with its diff color. The
 * placeholder is flagged instead: an amber (modified) outline, plus a `"<n> changed
 * inside"` annotation (unless the container itself already carries a more specific
 * added/removed status, which wins).
 *
 * @returns {@link DiffOutput} with SVG markup and a per-category state summary
 */
export function generateDiff(params: GenerateDiffParams): DiffOutput {
    const {
        after: afterArg,
        before: beforeArg,
        cache,
        nodeAnnotations: callerAnnotations,
        nodeOverrides: callerOverrides,
        ...options
    } = params;

    const diff = computeStateDiff(parseAslSource({ source: beforeArg }), parseAslSource({ source: afterArg }));
    const { mergedAsl } = diff;

    // Same merge generateSvg does, so the diff renders exactly as the plain diagram would.
    const mergedOptions = mergeOptions({
        ...options,
        diagramTitle: options.diagramTitle ?? mergedAsl.Comment,
    });
    // One parse serves both the collapse plan below and the render.
    const { edges, nodes } = buildDiagramGraph({
        definition: mergedAsl,
        options: mergedOptions,
        removedContainerIds: diff.removedContainerIds,
    });

    // The graph has already had catch handling applied, so the hidden-descendant
    // closure in the plan matches what the rendered diagram actually hides — otherwise
    // a catch-hidden node could be double-counted as "hidden inside" a placeholder
    // when it was really stripped from the diagram entirely.
    const plan = options.collapse
        ? computeCollapsePlan({ collapse: options.collapse, edges, nodes })
        : undefined;
    const { nodeAnnotations: containerAnnotations, nodeOverrides } = computeDiffStyling({ diff, plan });

    // A caller-supplied nodeAnnotations entry for the same container wins over ours,
    // same as an explicit diff status on the container wins over the placeholder color.
    const nodeAnnotations = mergeRecordOptions(containerAnnotations, callerAnnotations);
    // Same precedence for nodeOverrides: a caller override for one node must not
    // discard the diff coloring computed for every other node (issue #76).
    const mergedNodeOverrides = mergeRecordOptions(nodeOverrides, callerOverrides);

    const svgOutput = renderSvgGraph({
        cache,
        edges,
        nodes,
        options: { ...mergedOptions, nodeAnnotations, nodeOverrides: mergedNodeOverrides },
    });

    return {
        height: svgOutput.height,
        metadata: {
            ...summarizeDiff(diff),
            edgeCount: svgOutput.metadata.edgeCount,
            nodeCount: svgOutput.metadata.nodeCount,
        },
        svg: svgOutput.svg,
        width: svgOutput.width,
    };
}

/**
 * Generate Mermaid diff code comparing two AWS Step Functions ASL definitions.
 *
 * Produces `stateDiagram-v2` syntax where added states are green, modified states
 * yellow, and removed states red (via Mermaid `classDef`s) — rendered natively by
 * GitHub, GitLab, and docs tooling with no image hosting required. Removed states
 * are kept as orphan nodes so they stay visible, also under `catchHandling: 'hide'`
 * (as in `generateDiff`).
 *
 * @param params.before - The original (base) ASL definition
 * @param params.after  - The new (head) ASL definition
 * @param params        - The diagram options plain `generateMermaid` honours:
 *   `catchHandling`, `catchLabelStyle`, `collapse`, `customColors`, `includeComments`,
 *   `layout`, `showVariables` and `theme`
 *
 * @remarks
 * A state the diff marks keeps its diff class, so `customColors` shows only on
 * unchanged states. With `collapse` set, a changed state inside a collapsed
 * container's placeholder is flagged on the placeholder instead, as in
 * `generateDiff`: the amber (modified) class plus a `"<n> changed inside"` annotation,
 * unless the container itself is added or removed.
 *
 * @example
 * ```ts
 * const { code } = generateMermaidDiff({ after: headAsl, before: baseAsl, collapse: true });
 * ```
 *
 * @returns {@link MermaidDiffOutput} with Mermaid code and a per-category state summary
 */
export function generateMermaidDiff(params: GenerateMermaidDiffParams): MermaidDiffOutput {
    const { after: afterArg, before: beforeArg, ...options } = params;

    const diff = computeStateDiff(parseAslSource({ source: beforeArg }), parseAslSource({ source: afterArg }));
    const { added, mergedAsl, modified, removed, unchanged } = diff;

    const mergedOptions = mergeOptions(options);
    const { edges, nodes } = buildDiagramGraph({
        definition: mergedAsl,
        options: mergedOptions,
        removedContainerIds: diff.removedContainerIds,
    });
    const plan = mergedOptions.collapse
        ? computeCollapsePlan({ collapse: mergedOptions.collapse, edges, nodes })
        : undefined;
    const { nodeAnnotations, statusByNodeId } = computeDiffStyling({ diff, plan });
    const collapsedGraph = applyCollapse({ collapse: mergedOptions.collapse, edges, nodes });

    const renderer = new MermaidRenderer();
    const { code, metadata } = renderer.render({
        asl: mergedAsl,
        customColors: mergedOptions.customColors,
        edges: collapsedGraph.edges,
        layout: mergedOptions.layout,
        nodeAnnotations,
        nodes: collapsedGraph.nodes,
        showVariables: mergedOptions.showVariables,
        stateClasses: statusByNodeId,
        theme: mergedOptions.theme,
    });

    return {
        code,
        metadata: {
            added,
            edgeCount: metadata.edgeCount,
            modified,
            removed,
            stateCount: metadata.stateCount,
            unchanged,
        },
    };
}
