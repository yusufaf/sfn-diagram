import type {
    AslDefinition,
    EdgeStyleOverride,
    ExecutionFailureDetails,
    ExecutionHistoryEvent,
    ExecutionHistoryInput,
    ExecutionMetadataSummary,
    ExecutionOutput,
    ExecutionOverlay,
    ExecutionStateResult,
    ExecutionStateStatus,
    ExecutionStatus,
    ExecutionSummary,
    ExecutionTimeline,
    GenerateExecutionParams,
    GenerateMermaidExecutionParams,
    GraphEdge,
    MermaidExecutionOutput,
    NodeStyle,
    RedactCallback,
    StateNode,
    TimelineEntry,
    TimelineEntryStatus,
    TimelinePayload,
} from './types';
import { parseAslSource } from './AslParser';
import { redactPayloadText } from './redact';
import { stripBom } from './utils/bom';
import { replaceXmlForbiddenChars } from './utils/xmlChars';
import {
    applyCollapse,
    buildIdResolver,
    computeCollapsePlan,
    EXECUTION_COLORS,
    getMapProcessor,
    rollUpExecutionStatuses,
    styleCollapsedView,
} from './graph';
import type { CollapsePlan, IdResolver, ScopePath } from './graph';
import { buildDiagramGraph, renderSvgGraph } from './pipeline';
import { MermaidRenderer } from './renderers';
import { mergeOptions, mergeRecordOptions } from './config';


/** Emphasis applied to edges the execution followed. */
const TAKEN_EDGE_STYLE: EdgeStyleOverride = { stroke: '#2e7d32', strokeWidth: 3 };
/** Dimming applied to edges the execution did not follow. */
const UNTAKEN_EDGE_STYLE: EdgeStyleOverride = { strokeOpacity: 0.2 };

/** An {@link ExecutionHistoryEvent} key whose details carry a failure's `error` and `cause`. */
type FailureDetailsKey = {
    [Key in keyof ExecutionHistoryEvent]-?: 'cause' | 'error' extends keyof NonNullable<ExecutionHistoryEvent[Key]> ? Key : never;
}[keyof ExecutionHistoryEvent];

/**
 * The event type names the lookup tables below are keyed by and `walkExecutionHistory`
 * compares against. `src/types/awsSdkCompat.ts` checks them against the SDK's
 * `HistoryEventType`, so a name AWS does not emit fails `pnpm run typecheck` without this
 * module importing the optional SDK.
 */
export type KnownHistoryEventType =
    | 'ActivityFailed'
    | 'ActivityScheduleFailed'
    | 'ActivityTimedOut'
    | 'EvaluationFailed'
    | 'ExecutionAborted'
    | 'ExecutionFailed'
    | 'ExecutionRedriven'
    | 'ExecutionSucceeded'
    | 'ExecutionTimedOut'
    | 'FailStateEntered'
    | 'LambdaFunctionFailed'
    | 'LambdaFunctionScheduleFailed'
    | 'LambdaFunctionStartFailed'
    | 'LambdaFunctionTimedOut'
    | 'MapRunAborted'
    | 'MapRunFailed'
    | 'MapRunStarted'
    | 'MapStateAborted'
    | 'MapStateEntered'
    | 'MapStateFailed'
    | 'MapStateStarted'
    | 'ParallelStateAborted'
    | 'ParallelStateEntered'
    | 'ParallelStateFailed'
    | 'ParallelStateStarted'
    | 'TaskFailed'
    | 'TaskStartFailed'
    | 'TaskSubmitFailed'
    | 'TaskTimedOut';

/**
 * Task-level events that count as a failed attempt of the active state, each with the
 * details key its `error` and `cause` arrive under.
 *
 * One table drives both the failure check and the decoding, so a type added here is
 * decoded without a second edit.
 */
const TASK_FAILURE_DETAILS: ReadonlyMap<string, FailureDetailsKey> = new Map<KnownHistoryEventType, FailureDetailsKey>([
    ['ActivityFailed', 'activityFailedEventDetails'],
    ['ActivityScheduleFailed', 'activityScheduleFailedEventDetails'],
    ['ActivityTimedOut', 'activityTimedOutEventDetails'],
    ['EvaluationFailed', 'evaluationFailedEventDetails'],
    ['LambdaFunctionFailed', 'lambdaFunctionFailedEventDetails'],
    ['LambdaFunctionScheduleFailed', 'lambdaFunctionScheduleFailedEventDetails'],
    ['LambdaFunctionStartFailed', 'lambdaFunctionStartFailedEventDetails'],
    ['LambdaFunctionTimedOut', 'lambdaFunctionTimedOutEventDetails'],
    ['TaskFailed', 'taskFailedEventDetails'],
    ['TaskStartFailed', 'taskStartFailedEventDetails'],
    ['TaskSubmitFailed', 'taskSubmitFailedEventDetails'],
    ['TaskTimedOut', 'taskTimedOutEventDetails'],
]);

/** Every details key {@link failureDetails} reads: the task-level ones plus the execution- and Map-run-level ones. */
const FAILURE_DETAILS_KEYS: readonly FailureDetailsKey[] = [
    ...TASK_FAILURE_DETAILS.values(),
    'executionAbortedEventDetails',
    'executionFailedEventDetails',
    'executionTimedOutEventDetails',
    'mapRunFailedEventDetails',
];

/** What a container-level failure or abort event says about the frame it belongs to. */
interface ContainerFailureEvent {
    /** The `*StateEntered` type of the frame this event belongs to. */
    enteredType: KnownHistoryEventType;
    /**
     * Whether this event ends the container's attempt. `MapRunFailed` / `MapRunAborted`
     * do not — the `MapState*` event that follows does — so the two are not counted twice
     * and a nested container's failure is not mistaken for its parent's.
     */
    terminal: boolean;
}

/**
 * Container-level failure events, mapped to the frame each one belongs to. A Parallel
 * branch or Map iteration that fails emits its own leaf failure and then one of these,
 * but the leaf never emits a `StateExited` — so the container failure is the only event
 * that can close those leaves.
 *
 * Keyed by {@link KnownHistoryEventType} rather than by bare strings, so a name AWS does
 * not emit (there is no `ParallelFailed`; it is `ParallelStateFailed`) fails to compile
 * instead of silently never matching.
 *
 * `MapIterationFailed` is deliberately absent: a Map with `MaxConcurrency > 1` runs
 * iterations in parallel, so one iteration's failure says nothing about the leaves of
 * the iterations still in flight.
 */
const CONTAINER_FAILURE_EVENT_TYPES: ReadonlyMap<string, ContainerFailureEvent> = new Map<
    KnownHistoryEventType,
    ContainerFailureEvent
>([
    ['MapRunFailed', { enteredType: 'MapStateEntered', terminal: false }],
    ['MapStateFailed', { enteredType: 'MapStateEntered', terminal: true }],
    ['ParallelStateFailed', { enteredType: 'ParallelStateEntered', terminal: true }],
]);

/**
 * Container-level abort events, mapped to the frame each one belongs to. AWS aborts a
 * container whose run was stopped from outside it — typically a nested Parallel or Map
 * whose enclosing branch was abandoned because a sibling branch failed. Every frame still
 * open inside it is closed as `aborted`, unless it recorded a failure of its own.
 *
 * `MapIterationAborted` is absent for the same reason as `MapIterationFailed` in
 * {@link CONTAINER_FAILURE_EVENT_TYPES}: one iteration says nothing about the others.
 *
 * AWS documents no ordering between these events and the container failures around
 * them, so the handler assumes as little as it can. None of the orders below has been
 * checked against a real history:
 * - An abort resolves to the innermost open frame of its type, even one that already
 *   failed. A failed container is kept open for its Catch exit or its parent's failure,
 *   so an abort that lands after the outer failure (its own container already gone from
 *   the stack) resolves harmlessly to that failed outer container.
 * - If an inner container fails and its *parent* is then aborted by a sibling of the
 *   parent failing, the abort resolves to the failed inner container and leaves the
 *   parent open; the outer failure then resolves to the parent, and the container
 *   around it exits `succeeded` instead of `caught`.
 * - If the outer container's failure arrives before the inner container's abort, the
 *   failure resolves to the inner container, as it does without this table.
 * - `MapRunAborted` leaves its Map open for the `MapStateAborted` (or the execution's
 *   end) that closes it; a `MapStateFailed` for the same Map would resolve to the Map
 *   around it instead.
 */
const CONTAINER_ABORT_EVENT_TYPES: ReadonlyMap<string, ContainerFailureEvent> = new Map<
    KnownHistoryEventType,
    ContainerFailureEvent
>([
    ['MapRunAborted', { enteredType: 'MapStateEntered', terminal: false }],
    ['MapStateAborted', { enteredType: 'MapStateEntered', terminal: true }],
    ['ParallelStateAborted', { enteredType: 'ParallelStateEntered', terminal: true }],
]);

/**
 * Events that (re)start a container's attempt, mapped to the frame they belong to.
 * They clear the failure bookkeeping {@link CONTAINER_FAILURE_EVENT_TYPES} sets, so a
 * container with a `Retry` records each failed attempt rather than only the first.
 */
const CONTAINER_START_EVENT_TYPES: ReadonlyMap<string, KnownHistoryEventType> = new Map<
    KnownHistoryEventType,
    KnownHistoryEventType
>([
    ['MapRunStarted', 'MapStateEntered'],
    ['MapStateStarted', 'MapStateEntered'],
    ['ParallelStateStarted', 'ParallelStateEntered'],
]);

/**
 * Task-level events that begin an attempt. A `Retry` re-schedules the same state
 * without re-entering it, so after the previous attempt failed one of these is where
 * the next one starts. Enumerated rather than matched on a `Scheduled` / `Started`
 * suffix, which would also catch the container and iteration lifecycle events.
 */
const ATTEMPT_START_EVENT_TYPES = new Set<string>([
    'ActivityScheduled',
    'ActivityStarted',
    'LambdaFunctionScheduled',
    'LambdaFunctionStarted',
    'TaskScheduled',
    'TaskStarted',
    'TaskSubmitted',
]);

/** Task-level events that mark the active state's latest attempt as successful. */
const SUCCESS_EVENT_TYPES = new Set<string>([
    'ActivitySucceeded',
    'LambdaFunctionSucceeded',
    'TaskSucceeded',
]);

/** Boundary events that stop taken-edge back-walking (crossing a nesting boundary). */
const EDGE_WALK_BOUNDARY_TYPES = new Set<string>([
    'ExecutionStarted',
    'MapIterationStarted',
    'MapStateStarted',
    'ParallelStateStarted',
]);

/** Convert an AWS timestamp (Date | ISO string | epoch number) to epoch milliseconds. */
function toMillis(timestamp: unknown): number | undefined {
    if (timestamp instanceof Date) return timestamp.getTime();
    if (typeof timestamp === 'number') return timestamp;
    if (typeof timestamp === 'string') {
        const parsed = Date.parse(timestamp);
        return Number.isNaN(parsed) ? undefined : parsed;
    }
    return undefined;
}

/** Normalize the accepted input forms into an ordered ExecutionHistoryEvent[]. */
function normalizeEvents(input: ExecutionHistoryInput): ExecutionHistoryEvent[] {
    const value = typeof input === 'string' ? JSON.parse(stripBom(input)) : input;
    const events: ExecutionHistoryEvent[] = Array.isArray(value)
        ? value
        : (value?.events ?? []);
    // AWS returns events ordered, but sort by id defensively so causal walks are safe.
    return [...events].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
}

/** The state name carried by an entered/exited event, if any. */
function enteredName(event: ExecutionHistoryEvent): string | undefined {
    return event.stateEnteredEventDetails?.name;
}
function exitedName(event: ExecutionHistoryEvent): string | undefined {
    return event.stateExitedEventDetails?.name;
}

/**
 * The failure details an event carries, whichever of the detail shapes it is.
 *
 * Scanned by key rather than looked up by event type: a history puts one details object
 * on an event, but not always the one its type suggests (a container failure can carry
 * `executionFailedEventDetails`). A details object with neither an `error` nor a `cause`
 * is skipped, so an empty one never hides a populated one beside it. Both fields come
 * from the one object, so an error is never paired with another failure's cause.
 */
function failureDetails(event: ExecutionHistoryEvent): ExecutionFailureDetails | undefined {
    for (const key of FAILURE_DETAILS_KEYS) {
        const details = event[key];
        if (details?.error !== undefined || details?.cause !== undefined) return details;
    }
    return undefined;
}

/** Extract an error name from any of the failure detail shapes on an event. */
function extractError(event: ExecutionHistoryEvent): string | undefined {
    return failureDetails(event)?.error;
}

/** Extract a failure's `cause` from any of the failure detail shapes on an event. */
function extractCause(event: ExecutionHistoryEvent): string | undefined {
    return failureDetails(event)?.cause;
}

/**
 * Longest payload captured per timeline entry, in characters.
 *
 * A history's payloads are unbounded — a Distributed Map's input can be megabytes —
 * and every one of them would otherwise land in the HTML document. 4 KB covers a
 * typical Task's input or output whole and bounds the worst case to something a
 * browser can still open.
 */
export const EXECUTION_PAYLOAD_CAP: number = 4096;

/**
 * Total payload text embedded across one history, in characters.
 *
 * The per-payload cap alone does not bound a document: a 2,000-iteration Map is 2,000
 * entries, each free to carry its own capped input and output. Capture stops once this
 * budget is spent, so a long run yields a document that opens rather than one that has
 * to parse megabytes of JSON before it draws anything.
 */
export const EXECUTION_PAYLOAD_TOTAL_CAP: number = 262_144;

/** What {@link createPayloadCapture}'s returned function is asked to capture. */
interface CapturePayloadParams {
    /** Which of a run's payloads this is, for the redaction hook's `path`. */
    field: 'cause' | 'input' | 'output';
    /** The payload as the history carried it. */
    raw: string | undefined;
    /** Node id of the entry this payload will be inlined under. */
    stateId?: string;
}

/**
 * A capture budget: cuts each payload to {@link EXECUTION_PAYLOAD_CAP} and stops
 * capturing altogether once {@link EXECUTION_PAYLOAD_TOTAL_CAP} is spent.
 *
 * Also the one place a caller's `redact` hook meets a payload. The hook runs *first*,
 * on the whole text, and the cap then trims whatever it returned: a hook that parses
 * the payload to scrub one field needs valid JSON rather than a string cut off
 * mid-token, and capping its answer is what keeps a substitution inside the budget.
 * `spent` and `truncatedFrom` both describe the text that actually lands in the
 * document, so a payload redacted to a ten-character placeholder neither burns 4 KB of
 * the budget nor claims to be a truncated view of something longer.
 */
function createPayloadCapture(params: {
    redact?: RedactCallback;
}): (captured: CapturePayloadParams) => TimelinePayload | undefined {
    const { redact } = params;
    let spent = 0;
    return ({ field, raw, stateId }) => {
        if (raw === undefined || spent >= EXECUTION_PAYLOAD_TOTAL_CAP) return undefined;
        const redacted = redactPayloadText({ field, redact, stateId, text: raw });
        const text =
            redacted.length <= EXECUTION_PAYLOAD_CAP ? redacted : redacted.slice(0, EXECUTION_PAYLOAD_CAP);
        spent += text.length;
        return text.length === redacted.length ? { text } : { text, truncatedFrom: redacted.length };
    };
}

/** Per-open-entry bookkeeping, pushed on enter and folded into the result on exit. */
interface OpenFrame {
    /** Runs started directly inside this container that began a branch or an iteration. */
    childStarts: number;
    enteredMs?: number;
    /** Id of the `*StateEntered` event that opened this frame, for correlating its events. */
    enteredEventId?: number;
    /** The `*StateEntered` event type that opened this frame, e.g. `ParallelStateEntered`. */
    enteredType: string;
    error?: string;
    /**
     * Set once a container frame has absorbed the failure that ends its attempt, so a
     * further container failure resolves to the frame *outside* it rather than matching
     * this one again — a nested container that failed uncaught never exits, and its
     * frame would otherwise shadow its parent's.
     */
    failureClosed?: boolean;
    /** Set once this attempt's failure has been counted, so two events cannot count it twice. */
    failureCounted?: boolean;
    failures: number;
    /** Index in `entries` of this frame's most recent run, open or closed. */
    lastEntryIndex: number;
    lastOutcome?: 'failure' | 'success';
    name: string;
    /** Graph node id this frame's state renders as. */
    nodeId: string;
    /** Index in `entries` of this frame's open run, or undefined between attempts. */
    openEntryIndex?: number;
    /** The container that was open when this frame was entered, if any. */
    parent?: OpenFrame;
    /** The failure cause this frame recorded, beside `error`. */
    payloadCause?: TimelinePayload;
    /** The state's input, stamped on every attempt of this entry when captured. */
    payloadInput?: TimelinePayload;
    /** The attempts `closeUnfinished` added to the state's result, so a redrive can take them back. */
    retiredAttempts?: number;
    /** When `closeUnfinished` closed this frame, so the wait for a redrive is not counted as duration. */
    retiredMs?: number;
    /** The status `closeUnfinished` closed this frame with, so a redrive withdraws the right outcome. */
    retiredStatus?: 'aborted' | 'failed';
}

/** The entered-event types that open a container frame (a Parallel or a Map). */
const CONTAINER_ENTERED_TYPES = new Set<string>(['MapStateEntered', 'ParallelStateEntered']);

/**
 * For each container node id, the scope its children live in, keyed by child state name.
 *
 * An execution history names the state that was entered but not the branch or iterator
 * it belongs to, so a name that repeats across scopes cannot be resolved from the event
 * alone. Walking the definition once gives the missing half: the innermost container
 * still open at that moment says which scope a child name was entered in, and the
 * resolver turns that pair into the node id the renderer stamps as `data-state-id`.
 *
 * A name declared in more than one branch of the same container keeps the first
 * branch's scope — the history genuinely cannot say which one ran, the same limitation
 * {@link byNodeId} documents for the overlay.
 */
function buildChildScopes(params: {
    definition: AslDefinition;
    resolver: IdResolver;
}): Map<string, Map<string, ScopePath>> {
    const { definition, resolver } = params;
    const childScopes = new Map<string, Map<string, ScopePath>>();

    const visit = (current: AslDefinition, scope: ScopePath): void => {
        for (const [stateName, state] of Object.entries(current.States)) {
            const containerId = resolver.resolve(scope, stateName);
            const record = (child: AslDefinition, childScope: ScopePath): void => {
                const scopesByName = childScopes.get(containerId) ?? new Map<string, ScopePath>();
                for (const childName of Object.keys(child.States)) {
                    if (!scopesByName.has(childName)) scopesByName.set(childName, childScope);
                }
                childScopes.set(containerId, scopesByName);
                visit(child, childScope);
            };

            if (state.Type === 'Parallel' && Array.isArray(state.Branches)) {
                state.Branches.forEach((branch, index) =>
                    record(branch, resolver.branchScope(scope, stateName, index))
                );
            }
            if (state.Type === 'Map') {
                const processor = getMapProcessor(state);
                if (processor) record(processor, resolver.processorScope(scope, stateName));
            }
        }
    };
    visit(definition, '');

    return childScopes;
}

/** Merge a per-entry outcome into the aggregated status (failed > aborted > caught > running > succeeded). */
function mergeStatus(
    current: ExecutionStateStatus | undefined,
    incoming: ExecutionStateStatus,
): ExecutionStateStatus {
    const rank: Record<ExecutionStateStatus, number> = {
        aborted: 4,
        caught: 3,
        failed: 5,
        notReached: 0,
        running: 2,
        succeeded: 1,
    };
    if (!current) return incoming;
    return rank[incoming] > rank[current] ? incoming : current;
}

/** What one pass over a history yields: both derived models, from the one frame walk. */
interface ExecutionWalk {
    /** The aggregated per-state model. */
    overlay: ExecutionOverlay;
    /**
     * The resolver the walk built, so a caller re-keying by node id need not build a
     * second one. Absent only when no definition was supplied to resolve against.
     */
    resolver?: IdResolver;
    /** The same run as an ordered list of individual state runs. */
    timeline: ExecutionTimeline;
}

/**
 * Walk a history once, building both the aggregated {@link ExecutionOverlay} and the
 * ordered {@link ExecutionTimeline} from the same frame stack.
 *
 * One walk rather than two: the two models differ only in how they fold the same
 * events — the overlay sums a state's runs into one result, the timeline keeps each
 * run — so deriving them separately would mean two copies of the frame bookkeeping
 * that has to agree on what a retry, a caught failure and an abandoned leaf mean.
 */
function walkExecutionHistory(params: {
    definition?: AslDefinition;
    events: ExecutionHistoryEvent[];
    includePayloads?: boolean;
    redact?: RedactCallback;
}): ExecutionWalk {
    const { definition, events, includePayloads = false, redact } = params;
    const eventById = new Map<number, ExecutionHistoryEvent>();
    for (const event of events) {
        if (event.id !== undefined) eventById.set(event.id, event);
    }

    const results: Record<string, ExecutionStateResult> = {};
    const openStack: OpenFrame[] = [];
    const takenSet = new Set<string>();
    const takenEdges: ExecutionOverlay['takenEdges'] = [];
    const entries: TimelineEntry[] = [];
    let executionStatus: ExecutionStatus = 'running';
    let startState: string | undefined;

    // Node ids need the definition: a history names a state but not the branch or
    // iterator it ran in. Without one the state name stands in as the id, which is
    // exactly what it is for any definition whose names do not repeat across scopes,
    // once characters XML forbids are replaced as the resolver replaces them (see
    // nodeIdFor below).
    // One budget per walk, so a long run cannot outgrow the document it is embedded in.
    const capturePayload = createPayloadCapture({ redact });

    const resolver = definition ? buildIdResolver({ definition }) : undefined;
    const nodeIdFor = (scope: ScopePath, name: string): string =>
        resolver ? resolver.resolve(scope, name) : replaceXmlForbiddenChars(name);
    const childScopes =
        definition && resolver ? buildChildScopes({ definition, resolver }) : undefined;

    // Timestamps are optional on an ExecutionHistoryEvent, so an entry with no timestamp of its
    // own inherits the last one seen. The timeline then stays monotonic and a scrubber
    // never has to handle a gap.
    let lastKnownMs = 0;
    let startMs: number | undefined;
    const eventMs = (event: ExecutionHistoryEvent): number => {
        const millis = toMillis(event.timestamp);
        if (millis !== undefined) {
            lastKnownMs = millis;
            // The first *known* timestamp, not the first event: an `ExecutionStarted`
            // with no timestamp would otherwise anchor the run at the epoch and stretch
            // a scrubber's span over fifty years.
            if (startMs === undefined) startMs = millis;
        }
        return lastKnownMs;
    };

    /** Walk previousEventId back to the nearest completed predecessor state. */
    const findFromState = (event: ExecutionHistoryEvent): string | undefined => {
        let cursorId = event.previousEventId;
        const seen = new Set<number>();
        while (cursorId !== undefined && !seen.has(cursorId)) {
            seen.add(cursorId);
            const prev = eventById.get(cursorId);
            if (!prev || !prev.type) return undefined;
            if (prev.type.endsWith('StateExited')) return exitedName(prev);
            // Stop before crossing a nesting boundary or an unfinished predecessor.
            if (prev.type.endsWith('StateEntered')) return undefined;
            if (EDGE_WALK_BOUNDARY_TYPES.has(prev.type)) return undefined;
            cursorId = prev.previousEventId;
        }
        return undefined;
    };

    const ensure = (name: string): ExecutionStateResult => {
        if (!results[name]) results[name] = { attempts: 0, status: 'succeeded' };
        return results[name];
    };

    // A state's status is the worst outcome it has had, which cannot be undone once folded
    // into a single value. A redrive has to take a failure back, so each outcome is also
    // counted and the status can be recomputed without it.
    const statusTally = new Map<string, Map<ExecutionStateStatus, number>>();
    /** Fold an outcome into a state's status, and count it so it can be withdrawn. */
    const contribute = (name: string, status: ExecutionStateStatus): void => {
        const tally = statusTally.get(name) ?? new Map<ExecutionStateStatus, number>();
        tally.set(status, (tally.get(status) ?? 0) + 1);
        statusTally.set(name, tally);
        const result = ensure(name);
        result.status = mergeStatus(result.status, status);
    };
    /** Take one failed or aborted run back from a state's status, which then reflects what is left. */
    const withdrawOutcome = (name: string, status: 'aborted' | 'failed'): void => {
        const tally = statusTally.get(name);
        if (!tally) return;
        tally.set(status, Math.max((tally.get(status) ?? 0) - 1, 0));
        ensure(name).status = [...tally]
            .filter(([, count]) => count > 0)
            .reduce<ExecutionStateStatus>((status, [incoming]) => mergeStatus(status, incoming), 'succeeded');
    };

    // A redrive appends to the history of the failed run and starts no new `*StateEntered`
    // for what it picks up again: the resumed Task's events point back at the original
    // entry. So a frame that `closeUnfinished` retires stays recoverable until a redrive
    // says which ones to take up.
    /** Frames closed as failed or aborted since the last redrive. */
    const retired = new Set<OpenFrame>();
    /** Frames the last redrive can resume, keyed by the event that entered them. */
    let resumable = new Map<number, OpenFrame>();

    /**
     * Resume a retired frame as its next attempt, the way a Retry would: the earlier
     * failure's attempts and status are taken back, its error is kept, and the wait
     * for the redrive is not counted as the state's duration.
     */
    const resumeFrame = (frame: OpenFrame, ms: number): void => {
        resumable.delete(frame.enteredEventId!);
        const result = ensure(frame.name);
        result.attempts -= frame.retiredAttempts ?? 0;
        withdrawOutcome(frame.name, frame.retiredStatus ?? 'failed');
        frame.failures = frame.retiredAttempts ?? 1;
        frame.lastOutcome = undefined;
        frame.failureClosed = false;
        frame.failureCounted = false;
        if (frame.enteredMs !== undefined && frame.retiredMs !== undefined) {
            frame.enteredMs += ms - frame.retiredMs;
        }
        openStack.push(frame);
        openEntry(frame, ms, frame.failures + 1);
        if (frame.parent) frame.parent.childStarts += 1;
    };

    /** Index of the innermost open frame matching `predicate`, or -1. */
    const findFrameIndex = (predicate: (frame: OpenFrame) => boolean): number => {
        for (let i = openStack.length - 1; i >= 0; i--) {
            if (predicate(openStack[i])) return i;
        }
        return -1;
    };

    /**
     * The open frame an event belongs to, by walking `previousEventId` back to the
     * `*StateEntered` that opened it.
     *
     * The innermost open frame is not it. Under a Parallel or a concurrent Map every
     * branch or iteration in flight has a frame on the stack at once, and their events
     * interleave — so a sibling's `TaskSucceeded` would otherwise be credited to
     * whichever state happened to be entered last. The history's own causal chain says
     * which state an event belongs to; the stack top is only a fallback for a history
     * that does not carry one.
     */
    const frameForEvent = (event: ExecutionHistoryEvent): OpenFrame | undefined => {
        let cursorId = event.previousEventId;
        const seen = new Set<number>();
        while (cursorId !== undefined && !seen.has(cursorId)) {
            seen.add(cursorId);
            const owner = openStack.find((frame) => frame.enteredEventId === cursorId);
            if (owner) return owner;
            // A redriven leaf is not re-entered: its first event points back at the
            // original entry, which is how it is found and resumed.
            const paused = resumable.get(cursorId);
            if (paused) {
                resumeFrame(paused, lastKnownMs);
                return paused;
            }
            const prev = eventById.get(cursorId);
            if (!prev?.type) return undefined;
            // Reaching another state's boundary means the chain left this run entirely.
            if (prev.type.endsWith('StateEntered') || prev.type.endsWith('StateExited')) {
                return undefined;
            }
            if (EDGE_WALK_BOUNDARY_TYPES.has(prev.type)) return undefined;
            cursorId = prev.previousEventId;
        }
        return undefined;
    };

    /** The innermost open container frame — the scope anything entered now belongs to. */
    const openContainer = (): OpenFrame | undefined => {
        const index = findFrameIndex((frame) => CONTAINER_ENTERED_TYPES.has(frame.enteredType));
        return index >= 0 ? openStack[index] : undefined;
    };

    /** Stamp a container entry with the branches or iterations its run started. */
    const stampChildCount = (frame: OpenFrame, entry: TimelineEntry): void => {
        if (frame.enteredType === 'ParallelStateEntered') entry.branchCount = frame.childStarts;
        if (frame.enteredType === 'MapStateEntered') entry.iterationCount = frame.childStarts;
    };

    /** Begin a run of this frame's state, at `attempt`, and record it as the open entry. */
    const openEntry = (
        frame: OpenFrame,
        ms: number,
        attempt: number,
        fromNodeId?: string
    ): void => {
        frame.childStarts = 0;
        frame.lastEntryIndex = entries.length;
        frame.openEntryIndex = entries.length;
        entries.push({
            attempt,
            enteredMs: ms,
            ...(fromNodeId !== undefined ? { fromNodeId } : {}),
            // Every attempt of one entry re-runs the state on the same input, which the
            // history records once, on the `StateEntered` that opened the frame.
            ...(frame.payloadInput !== undefined ? { input: frame.payloadInput } : {}),
            nodeId: frame.nodeId,
            stateName: frame.name,
            status: 'running',
        });
    };

    /**
     * End this frame's open run, if it has one.
     *
     * The error name goes through the hook as well, and not behind `includePayloads`:
     * it is inlined on every execution document, opt-in or not, and a `Fail` state's
     * `Error` or a Lambda's exception class is text the history carried rather than
     * anything the diagram draws.
     */
    const closeEntry = (
        frame: OpenFrame,
        ms: number,
        status: TimelineEntryStatus,
        error?: string,
        payloads?: { cause?: TimelinePayload; output?: TimelinePayload }
    ): void => {
        if (frame.openEntryIndex === undefined) return;
        const entry = entries[frame.openEntryIndex];
        entry.exitedMs = ms;
        entry.status = status;
        if (error !== undefined && entry.error === undefined) {
            entry.error = redactPayloadText({
                field: 'error',
                redact,
                stateId: frame.nodeId,
                text: error,
            });
        }
        if (payloads?.cause !== undefined) entry.cause = payloads.cause;
        if (payloads?.output !== undefined) entry.output = payloads.output;
        stampChildCount(frame, entry);
        frame.openEntryIndex = undefined;
    };

    /**
     * Attempts a frame that never exited has made: its failed tries, plus the one still
     * open. A Retry stopped mid-attempt has an open entry that never became a failure.
     */
    const attemptsMade = (frame: OpenFrame): number =>
        Math.max(frame.failures + (frame.openEntryIndex === undefined ? 0 : 1), 1);

    /** Fold a frame that never exited into its result as a failed or an aborted run. */
    const closeUnfinished = (
        frame: OpenFrame,
        ms: number,
        status: 'aborted' | 'failed',
        fallbackError?: string,
        cause?: TimelinePayload
    ): void => {
        const result = ensure(frame.name);
        contribute(frame.name, status);
        frame.retiredAttempts = attemptsMade(frame);
        result.attempts += frame.retiredAttempts;
        frame.retiredMs = ms;
        frame.retiredStatus = status;
        if (frame.enteredEventId !== undefined) retired.add(frame);
        const error = frame.error ?? fallbackError;
        if (error && !result.error) result.error = error;
        // Error and cause stay paired, so an entry never shows one state's error name
        // beside another's cause text. A leaf that recorded its own failure keeps both
        // halves; an abandoned attempt did not fail of its own, so its entry carries only
        // what stopped it, not an earlier attempt's error.
        const aborted = status === 'aborted';
        closeEntry(frame, ms, status, aborted ? fallbackError : error, {
            cause: aborted ? cause : (frame.payloadCause ?? cause),
        });
    };

    /**
     * How a frame its container abandoned ended: `failed` if its latest attempt ended in a
     * failure of its own and no new attempt had started, otherwise `aborted`. A Retry that
     * was mid-attempt when a sibling failed is abandoned, not failed.
     */
    const leafOutcome = (frame: OpenFrame): 'aborted' | 'failed' =>
        frame.lastOutcome === 'failure' && frame.openEntryIndex === undefined ? 'failed' : 'aborted';

    for (const event of events) {
        const type = event.type ?? '';
        const nowMs = eventMs(event);

        // --- State entered ---
        if (type.endsWith('StateEntered')) {
            const name = enteredName(event);
            if (!name) continue;
            if (!startState) startState = name;
            ensure(name);

            // Resolved against the container still open around it, so a name that
            // repeats across branches maps to the node that actually ran.
            const parent = openContainer();
            const scope = parent ? (childScopes?.get(parent.nodeId)?.get(name) ?? '') : '';
            const nodeId = nodeIdFor(scope, name);
            const frame: OpenFrame = {
                childStarts: 0,
                enteredEventId: event.id,
                enteredMs: toMillis(event.timestamp),
                enteredType: type,
                failures: 0,
                lastEntryIndex: -1,
                name,
                nodeId,
                parent,
                ...(includePayloads
                    ? {
                          payloadInput: capturePayload({
                              field: 'input',
                              raw: event.stateEnteredEventDetails?.input,
                              stateId: nodeId,
                          }),
                      }
                    : {}),
            };
            openStack.push(frame);

            // `from === name` is a genuine self-transition (e.g. a Choice polling
            // itself), not a Task retry re-entry: findFromState only resolves a name
            // after walking back to a StateExited event, and a retry attempt never
            // re-emits StateEntered for the same state. So it belongs in takenEdges
            // just like any other transition.
            const from = findFromState(event);
            if (from) {
                const key = `${from}->${name}`;
                if (!takenSet.has(key)) {
                    takenSet.add(key);
                    takenEdges.push({ from, to: name });
                }
            }
            openEntry(
                frame,
                nowMs,
                1,
                from === undefined ? undefined : nodeIdFor(scope, from)
            );
            // No predecessor inside the container means this run began a branch or an
            // iteration — the only count of them the history offers, since neither
            // `ParallelStateStarted` nor `MapRunStarted` carries one.
            if (parent && from === undefined) parent.childStarts += 1;

            // Fail states are terminal and never emit a StateExited.
            if (type === ('FailStateEntered' satisfies KnownHistoryEventType)) {
                const result = ensure(name);
                contribute(name, 'failed');
                result.attempts = Math.max(result.attempts, 1);
                closeEntry(frame, nowMs, 'failed');
            }
            continue;
        }

        // --- State exited ---
        if (type.endsWith('StateExited')) {
            const name = exitedName(event);
            if (!name) continue;
            // Pop the frame this exit belongs to. Two concurrent runs of one state - a
            // Map with `MaxConcurrency > 1`, or a name live in two branches - both sit
            // on the stack under the same name, so matching by name alone would close
            // whichever was entered last and stamp its window on the wrong run.
            const owner = frameForEvent(event);
            const frameIndex =
                owner?.name === name
                    ? openStack.indexOf(owner)
                    : findFrameIndex((candidate) => candidate.name === name);
            const frame = frameIndex >= 0 ? openStack.splice(frameIndex, 1)[0] : undefined;
            const result = ensure(name);

            const exitMs = toMillis(event.timestamp);
            if (frame?.enteredMs !== undefined && exitMs !== undefined) {
                result.durationMs = (result.durationMs ?? 0) + (exitMs - frame.enteredMs);
            }
            // A state that exits after a failure was caught (routed via a Catch);
            // otherwise it succeeded. Attempts = failed tries + the final successful
            // try (a caught exit has no successful try, so no +1).
            const wasCaught = frame?.lastOutcome === 'failure';
            const failures = frame?.failures ?? 0;
            result.attempts += Math.max(failures + (wasCaught ? 0 : 1), 1);
            contribute(name, wasCaught ? 'caught' : 'succeeded');
            if (frame?.error && !result.error) result.error = frame.error;
            if (frame) {
                if (frame.openEntryIndex !== undefined) {
                    closeEntry(frame, exitMs ?? nowMs, 'succeeded', undefined, {
                        output: includePayloads
                            ? capturePayload({
                                  field: 'output',
                                  raw: event.stateExitedEventDetails?.output,
                                  stateId: frame.nodeId,
                              })
                            : undefined,
                    });
                } else if (frame.lastEntryIndex >= 0 && wasCaught) {
                    // The attempt was already closed as `failed` when it errored; the
                    // exit is what reveals a Catch handled it. Its `exitedMs` stays at
                    // the failure, which is when that run of the state actually ended.
                    entries[frame.lastEntryIndex].status = 'caught';
                }
            }
            continue;
        }

        // --- Container failure: close the leaves it took down with it ---
        // A Parallel branch or Map iteration that fails is abandoned mid-flight: the
        // leaf emits its own failure but never a `StateExited`, so without this its
        // frame would stay open and the state would be reported `running` long after
        // the container was caught and the execution moved on.
        const containerFailure = CONTAINER_FAILURE_EVENT_TYPES.get(type);
        if (containerFailure) {
            const containerIndex = findFrameIndex(
                (frame) => frame.enteredType === containerFailure.enteredType && !frame.failureClosed
            );
            if (containerIndex >= 0) {
                const eventError = extractError(event);
                // Captured per frame rather than once and shared: this one cause is
                // written onto every leaf the container took down as well as onto the
                // container, so offering it once would hand the hook a `stateId` that
                // disagrees with the entries it actually lands in - and a per-state
                // hook would miss every copy but one. The budget now counts each copy,
                // which is what the document carries.
                const rawCause = extractCause(event);
                const causeFor = (frame: OpenFrame): TimelinePayload | undefined =>
                    includePayloads
                        ? capturePayload({ field: 'cause', raw: rawCause, stateId: frame.nodeId })
                        : undefined;
                // Every leaf still open under the container is closed, not just the one
                // that errored: a failing Parallel branch aborts its siblings mid-run,
                // and they emit nothing further. The leaf that errored closes `failed`;
                // a sibling the failure stopped mid-run closes `aborted`. Outcomes are
                // read before any leaf is closed, because closing clears the open entry
                // that tells a mid-Retry sibling from the leaf that failed.
                const leaves = openStack.splice(containerIndex + 1);
                const outcomes = leaves.map(leafOutcome);
                for (const [index, leaf] of leaves.entries()) {
                    // closeUnfinished prefers the leaf's own cause, so one that has it
                    // never pays for a copy of the container's.
                    closeUnfinished(leaf, nowMs, outcomes[index], eventError, leaf.payloadCause ? undefined : causeFor(leaf));
                }
                // `ParallelStateFailed` carries no error details of its own, so fall back
                // to the error of the leaf that actually failed - that is the failure
                // that took the container down.
                const failingLeaf = leaves.find((_leaf, index) => outcomes[index] === 'failed');
                const leafError = failingLeaf?.error;
                // The container itself stays open: it exits normally when a Catch
                // handles the error, and that exit reads `lastOutcome` as `caught`.
                const container = openStack[containerIndex];
                if (!container.failureCounted) {
                    container.failures += 1;
                    container.failureCounted = true;
                }
                container.lastOutcome = 'failure';
                container.error = container.error ?? eventError ?? leafError;
                if (containerFailure.terminal) container.failureClosed = true;
                closeEntry(container, nowMs, 'failed', eventError ?? leafError, {
                    cause: causeFor(container) ?? failingLeaf?.payloadCause,
                });
            }
            continue;
        }

        // --- Container abort: AWS stopped the container itself ---
        const containerAbort = CONTAINER_ABORT_EVENT_TYPES.get(type);
        if (containerAbort) {
            // The innermost frame of the type, failed or not: an abort may follow the
            // container's own failure.
            const containerIndex = findFrameIndex((frame) => frame.enteredType === containerAbort.enteredType);
            if (containerIndex >= 0) {
                const eventError = extractError(event);
                // Captured per frame, as for a container failure above.
                const rawCause = extractCause(event);
                const causeFor = (frame: OpenFrame): TimelinePayload | undefined =>
                    includePayloads
                        ? capturePayload({ field: 'cause', raw: rawCause, stateId: frame.nodeId })
                        : undefined;
                const container = openStack[containerIndex];
                // A container that already failed stays open, as after its own failure: its
                // Catch exit, or the failure of the container around it, closes it. Closing
                // it here would turn a caught outer container `failed` when the inner
                // container's abort lands after the outer failure.
                const keepContainer = !containerAbort.terminal || leafOutcome(container) === 'failed';
                const closed = openStack.splice(containerIndex + (keepContainer ? 1 : 0));
                for (const frame of closed) {
                    closeUnfinished(
                        frame,
                        nowMs,
                        leafOutcome(frame),
                        eventError,
                        frame.payloadCause ? undefined : causeFor(frame)
                    );
                }
                // `MapRunAborted` leaves the Map open for the `MapStateAborted` that ends
                // it, but an outer container's failure must not resolve to it.
                if (!containerAbort.terminal) container.failureClosed = true;
            }
            continue;
        }

        // --- Container (re)start: a Retry attempt begins with a clean failure record ---
        const startedEnteredType = CONTAINER_START_EVENT_TYPES.get(type);
        if (startedEnteredType) {
            const containerIndex = findFrameIndex(
                (frame) => frame.enteredType === startedEnteredType
            );
            if (containerIndex >= 0) {
                const container = openStack[containerIndex];
                container.failureClosed = false;
                container.failureCounted = false;
                // A retry of the container is a new run of it, with its own branches.
                if (container.openEntryIndex === undefined) {
                    openEntry(container, nowMs, container.failures + 1);
                }
            }
            continue;
        }

        // A redrive picks up where the failed run stopped. It must be handled before the
        // task-level attribution below, or `frameForEvent` would follow this event's own
        // chain into a retired leaf and resume it.
        if (type === ('ExecutionRedriven' satisfies KnownHistoryEventType)) {
            executionStatus = 'running';
            // Only frames whose every ancestor also failed are resumable. A leaf under a
            // container whose failure a Catch later handled stays as it ended.
            const allAncestorsRetired = (frame: OpenFrame): boolean => {
                for (let ancestor = frame.parent; ancestor; ancestor = ancestor.parent) {
                    if (!retired.has(ancestor)) return false;
                }
                return true;
            };
            resumable = new Map(
                [...retired]
                    .filter(allAncestorsRetired)
                    .map((frame) => [frame.enteredEventId!, frame])
            );
            retired.clear();
            // Containers resume now: no event is emitted when one restarts, and the
            // branch events that follow need it open to be scoped and exited. Outer
            // before inner.
            const containers = [...resumable.values()]
                .filter((frame) => CONTAINER_ENTERED_TYPES.has(frame.enteredType))
                .sort((left, right) => left.enteredEventId! - right.enteredEventId!);
            for (const container of containers) resumeFrame(container, nowMs);
            continue;
        }

        // --- Task-level failure / success attributed to the state the event belongs to ---
        const activeFrame = frameForEvent(event) ?? openStack[openStack.length - 1];

        // Without this an attempt would appear to start at the moment it ended, and the
        // backoff before it would belong to no attempt at all.
        if (
            activeFrame !== undefined &&
            activeFrame.openEntryIndex === undefined &&
            ATTEMPT_START_EVENT_TYPES.has(type)
        ) {
            openEntry(activeFrame, nowMs, activeFrame.failures + 1);
        }

        if (TASK_FAILURE_DETAILS.has(type)) {
            if (activeFrame) {
                // Each attempt is its own entry: a Retry emits no further StateEntered,
                // so an attempt's own failure is the only marker of where it ended, and
                // the previous one's is the only marker of where it began.
                if (activeFrame.openEntryIndex === undefined) {
                    openEntry(activeFrame, nowMs, activeFrame.failures + 1);
                }
                activeFrame.failures += 1;
                activeFrame.lastOutcome = 'failure';
                activeFrame.error = extractError(event) ?? activeFrame.error;
                const cause = includePayloads
                    ? capturePayload({
                          field: 'cause',
                          raw: extractCause(event),
                          stateId: activeFrame.nodeId,
                      })
                    : undefined;
                activeFrame.payloadCause = cause ?? activeFrame.payloadCause;
                closeEntry(activeFrame, nowMs, 'failed', extractError(event), { cause });
            }
            continue;
        }
        if (SUCCESS_EVENT_TYPES.has(type)) {
            if (activeFrame) {
                activeFrame.lastOutcome = 'success';
                if (activeFrame.openEntryIndex === undefined) {
                    openEntry(activeFrame, nowMs, activeFrame.failures + 1);
                }
            }
            continue;
        }

        // --- Terminal execution events ---
        if (type === ('ExecutionSucceeded' satisfies KnownHistoryEventType)) {
            executionStatus = 'succeeded';
        } else if (
            type === ('ExecutionFailed' satisfies KnownHistoryEventType) ||
            type === ('ExecutionAborted' satisfies KnownHistoryEventType) ||
            type === ('ExecutionTimedOut' satisfies KnownHistoryEventType)
        ) {
            executionStatus =
                type === ('ExecutionFailed' satisfies KnownHistoryEventType)
                    ? 'failed'
                    : type === ('ExecutionAborted' satisfies KnownHistoryEventType)
                      ? 'aborted'
                      : 'timedOut';
            const execError = extractError(event);
            // Any state still open when the execution ends: `aborted` if the run was
            // stopped, otherwise `failed`. Add this entry's attempts (failed tries plus an
            // open one, at least one) to any prior completed iterations of the same state.
            const unfinishedStatus =
                type === ('ExecutionAborted' satisfies KnownHistoryEventType) ? 'aborted' : 'failed';
            // Spread over whichever states were still open, so - like a container's
            // cause above - it is offered once per frame it is written onto rather
            // than once for all of them.
            const rawExecCause = extractCause(event);
            for (const frame of openStack) {
                closeUnfinished(
                    frame,
                    nowMs,
                    unfinishedStatus,
                    execError,
                    frame.payloadCause || !includePayloads
                        ? undefined
                        : capturePayload({ field: 'cause', raw: rawExecCause, stateId: frame.nodeId })
                );
            }
            openStack.length = 0;
        }
    }

    // States entered but never exited on a still-running execution are in progress.
    for (const frame of openStack) {
        const result = ensure(frame.name);
        contribute(frame.name, 'running');
        result.attempts += attemptsMade(frame);
        // Their entries stay open - no `exitedMs`, still `running` - but a container
        // has already started whatever branches or iterations it is waiting on.
        if (frame.openEntryIndex !== undefined) {
            stampChildCount(frame, entries[frame.openEntryIndex]);
        }
    }

    return {
        overlay: { executionStatus, startState, states: results, takenEdges },
        resolver,
        timeline: {
            endMs: lastKnownMs,
            entries,
            startMs: startMs ?? 0,
            status: executionStatus,
        },
    };
}

/**
 * Reduce a Step Functions execution's event history into a render-agnostic
 * {@link ExecutionOverlay}: per-state status, attempts, duration, and the set of
 * transitions the run actually followed.
 *
 * Pure and deterministic — any surface (SVG, Mermaid, React, Action) can consume it
 * without rendering. States entered multiple times (Map iterations) are aggregated:
 * status escalates to the worst outcome, durations sum, and attempts total. For the
 * un-aggregated, ordered form use {@link buildExecutionTimeline}.
 *
 * @param params - Object parameters
 * @param params.events - Ordered execution history events (from GetExecutionHistory)
 * @returns The computed execution overlay model
 *
 * @example
 * ```typescript
 * import { parseExecutionHistory } from 'sfn-diagram';
 * const overlay = parseExecutionHistory({ events });
 * console.log(overlay.states['ProcessOrder'].status); // 'succeeded'
 * ```
 */
export function parseExecutionHistory(params: { events: ExecutionHistoryEvent[] }): ExecutionOverlay {
    return walkExecutionHistory({ events: params.events }).overlay;
}

/** Parameters for {@link buildExecutionTimeline}. */
export interface BuildExecutionTimelineParams {
    /**
     * The ASL the execution ran, used to resolve each entry's `nodeId` to the id the
     * renderer stamps as `data-state-id`. Omit it and the state's own name is used,
     * which is the same id for every definition whose state names are unique.
     */
    definition?: AslDefinition;
    /** Ordered execution history events (from GetExecutionHistory). */
    events: ExecutionHistoryEvent[];
    /**
     * Capture each run's input, output and failure cause onto its entry, each cut to
     * {@link EXECUTION_PAYLOAD_CAP}. Off by default: payloads are the most sensitive
     * content a history carries, so nothing embeds them unless asked.
     */
    includePayloads?: boolean;
    /**
     * Decide what each captured payload carries. Called once per payload with the
     * capped text; return it to keep it, another string to substitute, or `undefined`
     * to record `'[redacted]'`. Only reached when `includePayloads` is on.
     */
    redact?: RedactCallback;
}

/**
 * Replay an execution history as an ordered list of state runs: what ran, in what
 * order, for how long, and how each run ended.
 *
 * Where {@link parseExecutionHistory} folds a state's runs into one result, this keeps
 * them apart — every `Retry` attempt, every Map iteration and every pass through a
 * Parallel branch is its own {@link TimelineEntry}, in the order the execution entered
 * them. That is what a scrubber, a Gantt view or a "what ran when" report needs.
 * A run abandoned before it finished — a sibling branch failed, its container was
 * aborted, or the execution was stopped — ends `aborted`.
 *
 * Pure and deterministic; it reads the history and nothing else.
 *
 * @param params - Object parameters
 * @param params.definition - The ASL the execution ran, for scoped node ids
 * @param params.events - Ordered execution history events
 * @returns The ordered timeline, with the run's overall window and status
 *
 * @example
 * ```typescript
 * import { buildExecutionTimeline } from 'sfn-diagram';
 * const timeline = buildExecutionTimeline({ definition: asl, events });
 * for (const entry of timeline.entries) {
 *     console.log(entry.stateName, entry.attempt, entry.status);
 * }
 * ```
 *
 * @remarks
 * A container entry's `branchCount` / `iterationCount` counts what the history shows
 * starting inside it. A Distributed Map runs its iterations as child executions, whose
 * events are not in this history at all, so its count is 0 — the parent history has
 * nothing finer than the run's own outcome to offer.
 *
 * An entry is `running` only if it never closed: on a finished execution that means
 * the state the run was still inside when it ended.
 *
 * A redrive resumes the states that failed as their next attempt, so a redriven run
 * reads like a retried one: the failed run and the resumed run are separate entries.
 */
export function buildExecutionTimeline(
    params: BuildExecutionTimelineParams
): ExecutionTimeline {
    const { definition, events, includePayloads, redact } = params;
    return walkExecutionHistory({ definition, events, includePayloads, redact }).timeline;
}

/** Format a duration for a node annotation, e.g. 45 -> "45ms", 1200 -> "1.2s". */
function formatDuration(durationMs: number): string {
    if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
    return `${(durationMs / 1000).toFixed(durationMs < 10000 ? 1 : 0)}s`;
}

/** Build the "1.2s ×3" style annotation for a state, or undefined if nothing to show. */
function buildAnnotation(result: ExecutionStateResult): string | undefined {
    const parts: string[] = [];
    if (result.durationMs !== undefined) parts.push(formatDuration(result.durationMs));
    if (result.attempts > 1) parts.push(`×${result.attempts}`);
    return parts.length > 0 ? parts.join(' ') : undefined;
}

/**
 * Bucket state names by status for output metadata. `allStateNames` (the ASL's
 * top-level states) lets us report which states the execution never reached.
 */
function summarize(
    overlay: ExecutionOverlay,
    allStateNames: string[],
): ExecutionMetadataSummary {
    const summary: ExecutionMetadataSummary = {
        aborted: [],
        caught: [],
        failed: [],
        notReached: [],
        running: [],
        succeeded: [],
        takenEdgeCount: overlay.takenEdges.length,
    };
    for (const [name, result] of Object.entries(overlay.states)) {
        summary[result.status].push(name);
    }
    for (const name of allStateNames) {
        if (!overlay.states[name]) summary.notReached.push(name);
    }
    return summary;
}

/**
 * Resolve execution input into both derived models once, for every renderer. One walk
 * covers the overlay the styling is built from and the timeline the output reports.
 */
function computeExecutionWalk(
    definition: AslDefinition,
    history: ExecutionHistoryInput,
    includePayloads?: boolean,
    redact?: RedactCallback
): ExecutionWalk {
    return walkExecutionHistory({
        definition,
        events: normalizeEvents(history),
        includePayloads,
        redact,
    });
}

/**
 * Re-key an overlay's per-state results from ASL state names onto graph node ids.
 *
 * An execution history records only `stateEnteredEventDetails.name`, a bare state
 * name with no indication of which Parallel branch or Map iteration it came from.
 * Node ids are scoped by nesting, so a name that repeats across branches maps to
 * several nodes and the history cannot say which one ran.
 *
 * Every node carrying that name therefore takes the result. That matches what the
 * diagram did before ids were scoped — those states shared a single node, so the one
 * highlight covered all of them — and it is the only reading the history supports.
 * The alternative, matching nothing, would leave a branch that demonstrably ran
 * rendered as "not reached".
 */
function byNodeId<Value>(
    byStateName: Record<string, Value>,
    idsForName: (name: string) => string[]
): Record<string, Value> {
    const result: Record<string, Value> = {};
    for (const [name, value] of Object.entries(byStateName)) {
        for (const id of idsForName(name)) {
            result[id] = value;
        }
    }
    return result;
}

/** Parameters for {@link computeExecutionStyling}. */
export interface ComputeExecutionStylingParams {
    /**
     * The caller's own `edgeOverrides`, if any. A legacy bare `${from}->${to}` key in
     * it claims every edge between that pair, so no styling is emitted for those.
     */
    callerEdgeOverrides?: Record<string, EdgeStyleOverride>;
    /** The definition the graph was parsed from; its top-level state names feed the summary. */
    definition: AslDefinition;
    /** The graph's edges, after catch handling. */
    edges: GraphEdge[];
    /** Execution history: events array, GetExecutionHistory response, or JSON string. */
    history: ExecutionHistoryInput;
    /**
     * Capture each run's input, output and failure cause onto the reported timeline's
     * entries, each cut to {@link EXECUTION_PAYLOAD_CAP}. Off by default.
     */
    includeExecutionPayloads?: boolean;
    /** The graph's nodes, after catch handling. */
    nodes: StateNode[];
    /**
     * Decide what each captured payload carries; see {@link RedactCallback}. Only
     * reached when `includeExecutionPayloads` is on.
     */
    redact?: RedactCallback;
    /**
     * Top-level state names the summary reports — every one the history never
     * mentions is listed as `notReached`. Defaults to `definition.States`' keys;
     * a caller rendering a merged diff definition passes the after-side's names so
     * removed states, which the after definition no longer has, stay out of it.
     */
    summaryStateNames?: string[];
}

/** What {@link computeExecutionStyling} contributes to a render, keyed by node / edge id. */
export interface ExecutionStyling {
    /** Taken transitions emphasized, the rest dimmed; absent for pairs the caller claimed. */
    edgeOverrides: Record<string, EdgeStyleOverride>;
    /** `1.2s ×3`-style duration and retry annotations for states that ran. */
    nodeAnnotations: Record<string, string>;
    /** Fill and stroke per node for its status; every node gets one. */
    nodeOverrides: Record<string, Partial<NodeStyle>>;
    /** The status each node was styled with. */
    statusByNodeId: Record<string, ExecutionStateStatus>;
    /** The per-status summary reported in output metadata. */
    summary: ExecutionSummary;
}

/**
 * Turn an execution history into per-node and per-edge styling for a parsed graph:
 * the pure core of {@link generateExecution}, shared with `generateHtml`'s `history`
 * overlay. It never touches layout or rendering, so the same styling can be applied
 * to any view of the graph.
 *
 * @param params - The graph, the definition it came from, and the history to overlay
 * @returns Node / edge styling keyed by id, plus the status summary
 *
 * @example
 * ```typescript
 * const graph = buildDiagramGraph({ definition, options });
 * const styling = computeExecutionStyling({ definition, history, ...graph });
 * const { svg } = renderSvgGraph({ ...graph, options: { ...options, ...styling } });
 * ```
 */
export function computeExecutionStyling(params: ComputeExecutionStylingParams): ExecutionStyling {
    const {
        callerEdgeOverrides,
        definition,
        edges,
        history,
        includeExecutionPayloads,
        nodes,
        redact,
        summaryStateNames = Object.keys(definition.States),
    } = params;
    const walk = computeExecutionWalk(definition, history, includeExecutionPayloads, redact);
    const { overlay, timeline } = walk;

    // The overlay is keyed by ASL state name; node ids are scoped by nesting. Re-key
    // once rather than looking up `overlay.states[node.id]`, which silently misses
    // every nested state whose name repeats - see byNodeId. The walk already indexed
    // the definition to scope its own ids, so reuse that rather than indexing twice.
    const resolver = walk.resolver ?? buildIdResolver({ definition });
    const statesByNodeId = byNodeId(overlay.states, resolver.idsForName);

    // Node colours: known states by status; everything else "not reached".
    const nodeOverrides: Record<string, Partial<NodeStyle>> = {};
    const nodeAnnotations: Record<string, string> = {};
    const statusByNodeId: Record<string, ExecutionStateStatus> = {};
    for (const node of nodes) {
        const result = statesByNodeId[node.id];
        const status = result?.status ?? 'notReached';
        nodeOverrides[node.id] = EXECUTION_COLORS[status];
        statusByNodeId[node.id] = status;
        if (result) {
            const annotation = buildAnnotation(result);
            if (annotation) nodeAnnotations[node.id] = annotation;
        }
    }

    // Edge emphasis: taken transitions highlighted, the rest dimmed. Keyed by
    // `edge.id` so two edges sharing a from/to pair can be styled apart.
    //
    // Taken-ness is matched on the pair, because execution history records only
    // `{ from, to }` — it never says which Choice rule fired. `retry` edges are
    // excluded outright: a Retry attempt emits no transition event, so a highlighted
    // retry loop could only ever be a genuine self-transition bleeding across.
    // Retry activity is surfaced through the per-state attempt count instead.
    //
    // A caller who supplied a legacy bare `${from}->${to}` key owns that whole pair:
    // the renderer merges a qualified key on top of a bare one, so emitting our own
    // qualified entry for those edges would silently outrank the caller. A key is
    // "bare" here by membership in the graph's actual pair keys, not by the mere
    // absence of `#` - a state name containing `#` would otherwise defeat a
    // structural `!key.includes('#')` check, silently reintroducing #79 for callers
    // whose state names happen to contain that character.
    const pairKeys = new Set(edges.map((edge) => `${edge.from}->${edge.to}`));
    const callerBarePairs = new Set(
        Object.keys(callerEdgeOverrides ?? {}).filter((key) => pairKeys.has(key)),
    );
    // Same re-keying for taken transitions: history records both endpoints by name.
    // A name repeated across scopes (the reason `resolver` exists at all) makes
    // `idsForName` return more than one id per side, so the naive cross-product
    // would also produce pairs that were never real edges - e.g. crossing from one
    // Parallel branch's `A` to a different branch's `B`. Filtering through
    // `pairKeys`, the graph's actual edges, drops those phantom pairs; a taken key
    // is only ever kept when some real edge could have produced it.
    const takenKeys = new Set(
        overlay.takenEdges
            .flatMap((edge) =>
                resolver
                    .idsForName(edge.from)
                    .flatMap((from) => resolver.idsForName(edge.to).map((to) => `${from}->${to}`))
            )
            .filter((key) => pairKeys.has(key))
    );
    const edgeOverrides: Record<string, EdgeStyleOverride> = {};
    for (const edge of edges) {
        const pairKey = `${edge.from}->${edge.to}`;
        if (callerBarePairs.has(pairKey)) {
            continue;
        }
        const isTaken = edge.type !== 'retry' && takenKeys.has(pairKey);
        edgeOverrides[edge.id] = isTaken ? TAKEN_EDGE_STYLE : UNTAKEN_EDGE_STYLE;
    }

    return {
        edgeOverrides,
        nodeAnnotations,
        nodeOverrides,
        statusByNodeId,
        summary: {
            ...summarize(overlay, summaryStateNames),
            executionStatus: overlay.executionStatus,
            timeline,
        },
    };
}

/**
 * Generate an SVG execution overlay: the ASL diagram with each state coloured by
 * its outcome, the taken path emphasized, untaken transitions dimmed, and per-state
 * duration / retry annotations.
 *
 * States not present in the execution history are rendered as "not reached" (greyed).
 *
 * @param params.aslDefinition - ASL definition as an object or JSON string
 * @param params.cache - Optional layout cache from `createLayoutCache`
 * @param params.history - Execution history: events array, GetExecutionHistory response, or JSON string
 * @param params - Any additional {@link DiagramOptions}
 * @returns {@link ExecutionOutput} with SVG markup and a per-status summary
 *
 * @remarks
 * A caller-supplied `edgeOverrides` / `nodeAnnotations` / `nodeOverrides` entry wins
 * over the overlay's computed value for that same key; every key the caller does not
 * name keeps the overlay's styling. A legacy bare `${from}->${to}` edge key claims
 * every edge between that pair, suppressing the overlay's own styling for all of them.
 *
 * Execution history records transitions as `{ from, to }` only, so two Choice rules
 * sharing a `Next` are both highlighted when either fires. `Retry` self-loops are
 * never highlighted — retries emit no transition event.
 *
 * With `collapse`, each collapsed container's placeholder is coloured by the status
 * rolled up from the states it hides — any failure makes it `failed`, otherwise any
 * `running` makes it `running`, otherwise the container's own outcome — and
 * annotated with a `3/4 succeeded`-style summary beside its own duration.
 *
 * @example
 * ```typescript
 * import { generateExecution } from 'sfn-diagram';
 * const { svg } = generateExecution({ aslDefinition: asl, history: events });
 * ```
 */
export function generateExecution(params: GenerateExecutionParams): ExecutionOutput {
    const {
        aslDefinition,
        cache,
        edgeOverrides: callerEdgeOverrides,
        history,
        nodeAnnotations: callerNodeAnnotations,
        nodeOverrides: callerNodeOverrides,
        ...options
    } = params;
    const aslObj = parseAslSource({ source: aslDefinition });
    // Same merge generateSvg does, so the overlay renders on the plain diagram's terms.
    const mergedOptions = mergeOptions({
        ...options,
        diagramTitle: options.diagramTitle ?? aslObj.Comment,
    });

    const { edges, nodes } = buildDiagramGraph({ definition: aslObj, options: mergedOptions });
    const styling = computeExecutionStyling({
        callerEdgeOverrides,
        definition: aslObj,
        edges,
        history,
        nodes,
    });

    // Caller-supplied entries win per key, matching generateDiff. Merging rather than
    // replacing keeps the overlay's styling for every key the caller did not name.
    const expanded = {
        nodeAnnotations: mergeRecordOptions(styling.nodeAnnotations, callerNodeAnnotations),
        nodeOverrides: mergeRecordOptions(styling.nodeOverrides, callerNodeOverrides),
    };
    // A collapsed container's placeholder takes the status rolled up from the states
    // it hides, and a `3/4 succeeded` summary beside its own annotation. Edges need no
    // remapping: every edge into or out of a container is already anchored at the
    // container's own id, so its taken/untaken styling carries over as is.
    const collapsed = mergedOptions.collapse
        ? styleCollapsedView({
              callerOverrides: { nodeAnnotations: callerNodeAnnotations, nodeOverrides: callerNodeOverrides },
              executionStatusByNodeId: styling.statusByNodeId,
              expanded,
              nodes,
              plan: computeCollapsePlan({ collapse: mergedOptions.collapse, edges, nodes }),
          })
        : expanded;
    const svgOutput = renderSvgGraph({
        cache,
        edges,
        nodes,
        options: {
            ...mergedOptions,
            ...collapsed,
            edgeOverrides: mergeRecordOptions(styling.edgeOverrides, callerEdgeOverrides),
        },
    });

    return {
        height: svgOutput.height,
        metadata: {
            ...styling.summary,
            edgeCount: svgOutput.metadata.edgeCount,
            nodeCount: svgOutput.metadata.nodeCount,
        },
        svg: svgOutput.svg,
        width: svgOutput.width,
    };
}

/** Parameters for {@link collapsedExecutionClasses}. */
interface CollapsedExecutionClassesParams {
    /** The graph's nodes, before collapse. */
    nodes: StateNode[];
    /** Which containers collapse and what each one hides. */
    plan: CollapsePlan;
    /** The expanded view's execution styling. */
    styling: ExecutionStyling;
}

/**
 * The Mermaid classes and annotations for a collapsed execution view: each placeholder
 * takes the status rolled up from the states it hides, and the same annotation the SVG
 * overlay gives it (its own duration beside a `3/4 succeeded`-style summary).
 */
function collapsedExecutionClasses(params: CollapsedExecutionClassesParams): {
    executionClasses: Record<string, ExecutionStateStatus>;
    nodeAnnotations: Record<string, string>;
} {
    const { nodes, plan, styling } = params;
    const executionClasses = { ...styling.statusByNodeId };
    const rollUps = rollUpExecutionStatuses({ nodes, plan, statusByNodeId: styling.statusByNodeId });
    for (const [id, rollUp] of Object.entries(rollUps)) executionClasses[id] = rollUp.status;

    const { nodeAnnotations } = styleCollapsedView({
        executionStatusByNodeId: styling.statusByNodeId,
        expanded: { nodeAnnotations: styling.nodeAnnotations },
        nodes,
        plan,
    });
    return { executionClasses, nodeAnnotations };
}

/**
 * Generate a Mermaid execution overlay. Colours each state by its outcome and appends
 * duration / retry annotations to state labels.
 *
 * Note: Mermaid `stateDiagram-v2` cannot style individual transitions, so taken-path
 * highlighting is expressed through node colours and label annotations only (the SVG
 * overlay from {@link generateExecution} dims untaken edges).
 *
 * @param params.aslDefinition - ASL definition as an object or JSON string
 * @param params.history - Execution history: events array, GetExecutionHistory response, or JSON string
 * @param params - The diagram options plain `generateMermaid` honours:
 *   `catchHandling`, `catchLabelStyle`, `collapse`, `customColors`, `includeComments`,
 *   `layout`, `showVariables` and `theme`
 * @returns {@link MermaidExecutionOutput} with Mermaid code and a per-status summary
 *
 * @remarks
 * Every state takes its run-status class, so `customColors` changes the emitted
 * state-type `classDef`s but colours no state, as in the SVG overlay.
 *
 * With `collapse`, each collapsed container's placeholder takes the status rolled up
 * from the states it hides, as in {@link generateExecution}, and a `3/4 succeeded`-style
 * summary beside its own duration. The status summary in `metadata` still covers every
 * state in the definition.
 *
 * @example
 * ```typescript
 * import { generateMermaidExecution } from 'sfn-diagram';
 * const { code } = generateMermaidExecution({ aslDefinition: asl, collapse: true, history: events });
 * ```
 */
export function generateMermaidExecution(
    params: GenerateMermaidExecutionParams,
): MermaidExecutionOutput {
    const { aslDefinition, history, ...options } = params;
    const aslObj = parseAslSource({ source: aslDefinition });
    const mergedOptions = mergeOptions(options);

    const { edges, nodes } = buildDiagramGraph({ definition: aslObj, options: mergedOptions });
    const styling = computeExecutionStyling({ definition: aslObj, edges, history, nodes });
    const { executionClasses, nodeAnnotations } = mergedOptions.collapse
        ? collapsedExecutionClasses({
              nodes,
              plan: computeCollapsePlan({ collapse: mergedOptions.collapse, edges, nodes }),
              styling,
          })
        : { executionClasses: styling.statusByNodeId, nodeAnnotations: styling.nodeAnnotations };
    const collapsedGraph = applyCollapse({ collapse: mergedOptions.collapse, edges, nodes });

    const { code, metadata } = new MermaidRenderer().render({
        asl: aslObj,
        customColors: mergedOptions.customColors,
        edges: collapsedGraph.edges,
        executionClasses,
        layout: mergedOptions.layout,
        nodeAnnotations,
        nodes: collapsedGraph.nodes,
        showVariables: mergedOptions.showVariables,
        theme: mergedOptions.theme,
    });

    const { executionStatus, timeline, ...statusCounts } = styling.summary;
    return {
        code,
        metadata: {
            ...statusCounts,
            edgeCount: metadata.edgeCount,
            executionStatus,
            stateCount: metadata.stateCount,
            timeline,
        },
    };
}
