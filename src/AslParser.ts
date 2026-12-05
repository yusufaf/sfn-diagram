import type {
    AslDefinition,
    StateNode,
    GraphEdge,
    AslState,
    ChoiceRule,
    CatchBlock,
    DiagramOptions,
    LintDiagnostic,
    NodeType,
    QueryLanguage,
} from './types';
import { getNodeStyle } from './styles/NodeStyles';
import {
    EDGE_LABELS,
    getArgumentsLabel,
    getCatchLabel,
    getChildExecutionLabel,
    getFailCauseLabel,
    getFailErrorLabel,
    getItemBatchingLabel,
    getItemSelectorLabel,
    getItemsLabel,
    getItemsPathLabel,
    getOutputLabel,
    getRetryDetail,
    getRetryLabel,
    getTaskHeartbeatLabel,
    getTaskIntegrationPatternLabel,
    getTaskTimeoutLabel,
    getToleratedFailureLabel,
    getWaitDurationLabel,
} from './constants';
import { detectService, detectServiceFromResource } from './services';
import { stripBom } from './utils/bom';
import { parseJsonAllowingPlaceholders } from './utils/barePlaceholders';
import {
    assignEdgeIds,
    branchEndMarkerId,
    buildIdResolver,
    getMapProcessor,
    ITEM_READER_ID_SUFFIX,
    iteratorEndMarkerId,
    RESULT_WRITER_ID_SUFFIX,
} from './graph';
import type { RawEdge, IdResolver, ScopePath } from './graph';

// Re-exported from its home in `graph/containers`: it was defined here, and both
// the viewer's state collection and the id resolver import it from this module.
export { getMapProcessor };
import { resolveQueryLanguage, unwrapExpression } from './utils/jsonata';

/**
 * Error thrown when ASL validation fails
 *
 * Also matches an {@link AslSyntaxError} (a malformed ASL JSON string) under
 * `instanceof`, so a single `catch (error) { if (error instanceof AslValidationError) }`
 * covers every way a definition can be rejected.
 */
export class AslValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'AslValidationError';
    }

    static [Symbol.hasInstance](value: unknown): boolean {
        if (Function.prototype[Symbol.hasInstance].call(this, value)) return true;
        // Only the base class claims AslSyntaxError; a subclass keeps ordinary semantics.
        return this === AslValidationError && value instanceof AslSyntaxError;
    }
}

/**
 * Error thrown when an ASL definition given as a string is not valid JSON
 *
 * Extends `SyntaxError`, so code that already catches the raw `JSON.parse`
 * failure keeps working, and is also an `instanceof AslValidationError`. The
 * original `SyntaxError` is kept as `cause`.
 */
export class AslSyntaxError extends SyntaxError {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = 'AslSyntaxError';
    }
}

interface ParseAslSourceParams {
    /** ASL definition as an already-parsed object or a JSON string */
    source: AslDefinition | string;
}

/**
 * Accept an ASL definition as either an object or a JSON string and return the object
 *
 * Every public entry point that takes `aslDefinition: AslDefinition | string` goes
 * through here so a malformed string fails the same way everywhere. A leading byte
 * order mark is ignored, so a file read as-is from a Windows editor parses.
 *
 * @param params - Configuration object
 * @param params.source - ASL definition as an object or JSON string
 *
 * @returns The definition object; the same reference when an object was given
 *
 * @throws {AslSyntaxError} If `source` is a string that is not valid JSON
 *
 * @example
 * ```typescript
 * const definition = parseAslSource({ source: '{"StartAt":"A","States":{"A":{"Type":"Pass","End":true}}}' });
 * ```
 */
export function parseAslSource(params: ParseAslSourceParams): AslDefinition {
    const { source } = params;
    if (typeof source !== 'string') return source;
    try {
        return parseJsonAllowingPlaceholders(stripBom(source)) as AslDefinition;
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new AslSyntaxError(`ASL definition is not valid JSON: ${detail}`, { cause: error });
    }
}

/**
 * Result of parsing an ASL definition into a graph structure
 */
export interface ParseResult {
    /** All edges (transitions) between states */
    edges: GraphEdge[];
    /** All state nodes including start/end markers */
    nodes: StateNode[];
    /**
     * Node id of the machine's `StartAt` state. Not always the `StartAt` name: an id
     * can be sanitized or take a discriminator (see {@link buildIdResolver}), so
     * anything that looks up the start node must use this rather than the raw name.
     */
    startId: string;
}

/** Valid ASL state types */
const VALID_STATE_TYPES = ['Pass', 'Task', 'Choice', 'Wait', 'Succeed', 'Fail', 'Parallel', 'Map'] as const;

interface ValidateAslParams {
    /** The ASL definition to validate */
    definition: unknown;
}

/** Context handed to {@link ValidationSink.onScope} once a scope's own checks are done. */
export interface ScopeContext {
    /** The machine's top-level `QueryLanguage`; nested scopes resolve against it. */
    machineQueryLanguage: QueryLanguage | undefined;
    /** JSON Pointer to this scope's definition; `''` at the machine root. */
    pointer: string;
    /** Scope label used in messages; `''` at the machine root. */
    scope: string;
    /** The scope's `StartAt`, when it names a state that exists. */
    startAt: string | undefined;
    /** The scope's `States` block. */
    states: Record<string, unknown>;
}

/** Context handed to {@link ValidationSink.onState} for each state that is an object with a valid `Type`. */
export interface StateContext {
    /** The machine's top-level `QueryLanguage`; nested states resolve against it. */
    machineQueryLanguage: QueryLanguage | undefined;
    /** JSON Pointer to this state. */
    pointer: string;
    /** Scope label used in messages; `''` at the machine root. */
    scope: string;
    /** The state object. */
    state: Record<string, unknown>;
    /** The state's name within its `States` block. */
    stateName: string;
    /** Every state name in the enclosing scope. */
    stateNames: ReadonlySet<string>;
}

/**
 * Where the validation traversal sends what it finds.
 *
 * `validateAsl` supplies a sink that throws on the first report, so the render path
 * fails fast with the outermost fault. `lintAsl` collects every report and attaches
 * its own rules through the two hooks, so both share one traversal and cannot
 * disagree about what is structurally valid.
 */
export interface ValidationSink {
    /** Called for each scope after its own checks, before its nested scopes are entered. */
    onScope?: (context: ScopeContext) => void;
    /** Called for each state that is an object with a valid `Type`, after its structural checks. */
    onState?: (context: StateContext) => void;
    /** Receives every structural fault, in traversal order. */
    report: (diagnostic: LintDiagnostic) => void;
}

/** Escape one JSON Pointer reference token (RFC 6901 §3). */
export function escapePointerToken(token: string): string {
    return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

interface ValidateScopeParams {
    /** The definition for this scope: the machine root, a Parallel branch, or a Map processor. */
    definition: unknown;
    /** The machine's top-level `QueryLanguage`, read at the root and passed down unchanged. */
    machineQueryLanguage: QueryLanguage | undefined;
    /** JSON Pointer to this scope's definition; `''` at the machine root. */
    pointer: string;
    /**
     * How to name this scope in an error message. Empty at the machine root, where
     * messages read as they always have; otherwise something like
     * `Parallel state "Fanout" branch 1`. Nested state names are only unique within
     * their own States block, so an unqualified name is not enough to locate a fault.
     */
    scope: string;
    /** Where findings go. */
    sink: ValidationSink;
}

/**
 * Validates one `States` block and every scope nested inside it.
 *
 * Each scope is checked against its own set of state names, because ASL scopes
 * transitions: a `Next` inside a Parallel branch may only target a state in that
 * same branch. Validating nested scopes against the root's names would both miss
 * real dangling transitions and reject valid ones.
 *
 * Every fault goes through `sink.report`. With the throwing sink `validateAsl` uses,
 * the first report ends the traversal; with a collecting sink the checks continue
 * past a fault wherever the rest of the scope can still be examined.
 */
function validateScope(params: ValidateScopeParams): void {
    const { definition, pointer, scope, sink } = params;
    const isRoot = scope === '';
    // Root messages are preserved verbatim; nested ones are qualified by their scope.
    const subject = isRoot ? 'ASL definition' : scope;
    const qualify = (text: string): string => (isRoot ? text : `${scope}: ${text}`);
    // Scope labels compose, so a fault two levels down says which branch it is in.
    // A Map named "Each" inside each of two Parallel branches would otherwise produce
    // the same message for both - the exact ambiguity the qualifier exists to remove.
    const nest = (label: string): string => (isRoot ? label : `${scope} > ${label}`);
    const report = (code: LintDiagnostic['code'], path: string, message: string): void =>
        sink.report({ code, message, path, severity: 'error' });

    // Check basic structure
    if (!definition || typeof definition !== 'object') {
        report('invalid-structure', pointer, `${subject} must be a non-null object`);
        return;
    }

    const asl = definition as Record<string, unknown>;
    const machineQueryLanguage = isRoot
        ? (asl.QueryLanguage === 'JSONata' || asl.QueryLanguage === 'JSONPath' ? asl.QueryLanguage : undefined)
        : params.machineQueryLanguage;

    // Check for StartAt
    let startAt: string | undefined;
    if (!('StartAt' in asl)) {
        report('invalid-structure', pointer, `${subject} missing required field: StartAt`);
    } else if (typeof asl.StartAt !== 'string' || asl.StartAt.trim() === '') {
        report('invalid-field', `${pointer}/StartAt`, qualify('StartAt must be a non-empty string'));
    } else {
        startAt = asl.StartAt;
    }

    // Check for States
    if (!('States' in asl)) {
        report('invalid-structure', pointer, `${subject} missing required field: States`);
        return;
    }

    if (!asl.States || typeof asl.States !== 'object') {
        report('invalid-structure', `${pointer}/States`, qualify('States must be a non-null object'));
        return;
    }

    const states = asl.States as Record<string, unknown>;
    const stateNames = Object.keys(states);

    if (stateNames.length === 0) {
        report('invalid-structure', `${pointer}/States`, qualify('States object cannot be empty'));
        return;
    }

    // Set for O(1) reference checks. Every state validates its Next/Default/Choices/Catch
    // targets, so scanning the name array per state made validation O(n^2).
    const stateNameSet = new Set(stateNames);

    // Check that StartAt references an existing state
    if (startAt !== undefined && !stateNameSet.has(startAt)) {
        report(
            'dangling-transition',
            `${pointer}/StartAt`,
            qualify(
                `StartAt references non-existent state: "${startAt}". Available states: ${stateNames.join(', ')}`
            )
        );
        startAt = undefined;
    }

    // Validate each state
    for (const [stateName, stateValue] of Object.entries(states)) {
        validateState({
            machineQueryLanguage,
            pointer: `${pointer}/States/${escapePointerToken(stateName)}`,
            scope,
            sink,
            stateName,
            stateNames: stateNameSet,
            stateValue,
        });
    }

    sink.onScope?.({ machineQueryLanguage, pointer, scope, startAt, states });

    // Recurse into every nested scope. Doing this after the current scope is fully
    // checked keeps the reported fault the outermost one, which is the useful one.
    for (const [stateName, stateValue] of Object.entries(states)) {
        if (!stateValue || typeof stateValue !== 'object') continue;
        const state = stateValue as AslState;
        const statePointer = `${pointer}/States/${escapePointerToken(stateName)}`;

        if (state.Type === 'Parallel' && state.Branches !== undefined) {
            if (!Array.isArray(state.Branches)) {
                report(
                    'invalid-field',
                    `${statePointer}/Branches`,
                    qualify(`State "${stateName}": Branches must be an array`)
                );
                continue;
            }
            state.Branches.forEach((branch, index) => {
                validateScope({
                    definition: branch,
                    machineQueryLanguage,
                    pointer: `${statePointer}/Branches/${index}`,
                    scope: nest(`Parallel state "${stateName}" branch ${index + 1}`),
                    sink,
                });
            });
        }

        if (state.Type === 'Map') {
            const processor = getMapProcessor(state);
            if (processor !== undefined) {
                validateScope({
                    definition: processor,
                    machineQueryLanguage,
                    pointer: `${statePointer}/${state.ItemProcessor !== undefined ? 'ItemProcessor' : 'Iterator'}`,
                    scope: nest(`Map state "${stateName}" processor`),
                    sink,
                });
            }
        }
    }
}

/** Parameters for {@link runValidation}. */
export interface RunValidationParams {
    /** The ASL definition to walk. */
    definition: unknown;
    /** Where findings go. */
    sink: ValidationSink;
}

/**
 * Run the structural validation traversal with a caller-supplied sink.
 *
 * Internal seam shared by {@link validateAsl} (throwing sink) and `lintAsl`
 * (collecting sink with extra rules); not part of the public API.
 */
export function runValidation(params: RunValidationParams): void {
    const { definition, sink } = params;
    validateScope({ definition, machineQueryLanguage: undefined, pointer: '', scope: '', sink });
}

/**
 * Validates an ASL definition and returns helpful error messages
 *
 * Recurses into Parallel `Branches` and a Map's `ItemProcessor` (or the legacy
 * `Iterator`), so a dangling transition or a malformed `States` block inside a
 * branch is reported as an {@link AslValidationError} rather than surfacing later
 * as a silently broken graph or a raw `TypeError` from the extractor.
 *
 * @param params - Validation parameters
 * @throws {AslValidationError} When the ASL definition is invalid
 */
export function validateAsl(params: ValidateAslParams): void {
    runValidation({
        definition: params.definition,
        sink: {
            report: (diagnostic) => {
                throw new AslValidationError(diagnostic.message);
            },
        },
    });
}

interface ValidateStateParams {
    /** The machine's top-level `QueryLanguage`. */
    machineQueryLanguage: QueryLanguage | undefined;
    /** JSON Pointer to this state. */
    pointer: string;
    /** Scope label for error messages; empty at the machine root. See {@link validateScope}. */
    scope: string;
    /** Where findings go. */
    sink: ValidationSink;
    /** Name of the state being validated */
    stateName: string;
    /** All valid state names *in this scope*, as a set for O(1) reference checking */
    stateNames: ReadonlySet<string>;
    /** The state object to validate */
    stateValue: unknown;
}

/**
 * Validates an individual state within an ASL definition
 */
function validateState(params: ValidateStateParams): void {
    const { machineQueryLanguage, pointer, scope, sink, stateName, stateNames, stateValue } = params;
    // Nested state names repeat across scopes, so an unqualified message cannot say
    // which "Validate" is at fault. Root messages are left exactly as they were.
    const report = (code: LintDiagnostic['code'], path: string, text: string): void =>
        sink.report({
            code,
            message: scope === '' ? text : `${scope}: ${text}`,
            path,
            severity: 'error',
        });

    if (!stateValue || typeof stateValue !== 'object') {
        report('invalid-structure', pointer, `State "${stateName}" must be a non-null object`);
        return;
    }

    const state = stateValue as Record<string, unknown>;

    // Check for Type
    if (!('Type' in state)) {
        report('invalid-state-type', pointer, `State "${stateName}" missing required field: Type`);
        return;
    }

    const stateType = state.Type;
    if (typeof stateType !== 'string' || !VALID_STATE_TYPES.includes(stateType as typeof VALID_STATE_TYPES[number])) {
        report(
            'invalid-state-type',
            `${pointer}/Type`,
            `State "${stateName}" has invalid Type: "${stateType}". Valid types: ${VALID_STATE_TYPES.join(', ')}`
        );
        return;
    }

    // Check Next references valid states (if present)
    if ('Next' in state && state.Next !== undefined) {
        if (typeof state.Next !== 'string') {
            report('invalid-field', `${pointer}/Next`, `State "${stateName}": Next must be a string`);
        } else if (!stateNames.has(state.Next)) {
            report(
                'dangling-transition',
                `${pointer}/Next`,
                `State "${stateName}": Next references non-existent state "${state.Next}"`
            );
        }
    }

    // Check Default references valid state (for Choice)
    if ('Default' in state && state.Default !== undefined) {
        if (typeof state.Default !== 'string') {
            report('invalid-field', `${pointer}/Default`, `State "${stateName}": Default must be a string`);
        } else if (!stateNames.has(state.Default)) {
            report(
                'dangling-transition',
                `${pointer}/Default`,
                `State "${stateName}": Default references non-existent state "${state.Default}"`
            );
        }
    }

    // The extractor iterates each of these; a non-array would surface there as a raw
    // TypeError rather than a catchable validation error, the same way a non-array
    // Branches used to.
    for (const arrayField of ['Choices', 'Catch', 'Retry'] as const) {
        if (state[arrayField] !== undefined && !Array.isArray(state[arrayField])) {
            report(
                'invalid-field',
                `${pointer}/${arrayField}`,
                `State "${stateName}": ${arrayField} must be an array`
            );
        }
    }

    // A Retry entry is not a transition, but the retry label reads its fields, so a
    // non-object entry is reported here like a non-object Catch entry below. A null
    // entry used to crash the label code, so this only turns that crash into an error;
    // an array entry rendered before and is left to lint rather than made to throw.
    if (Array.isArray(state.Retry)) {
        for (const [index, entry] of (state.Retry as unknown[]).entries()) {
            if (!entry || typeof entry !== 'object') {
                report(
                    'invalid-field',
                    `${pointer}/Retry/${index}`,
                    `State "${stateName}": Retry[${index}] must be an object`
                );
            }
        }
    }

    // Every Choice rule and Catch entry is a transition, so each must name a target in scope.
    for (const field of ['Choices', 'Catch'] as const) {
        const entries = state[field];
        if (!Array.isArray(entries)) continue;
        for (const [index, entry] of (entries as unknown[]).entries()) {
            if (!entry || typeof entry !== 'object') {
                report('invalid-field', `${pointer}/${field}/${index}`, `State "${stateName}": ${field}[${index}] must be an object`);
                continue;
            }
            const entryNext = (entry as Record<string, unknown>).Next;
            const entryPointer = `${pointer}/${field}/${index}/Next`;
            const entryLabel = `${field}[${index}]`;
            if (entryNext === undefined) {
                report('missing-transition', entryPointer, `State "${stateName}": ${entryLabel} must have "Next"`);
            } else if (typeof entryNext !== 'string') {
                report('invalid-field', entryPointer, `State "${stateName}": ${entryLabel}.Next must be a string`);
            } else if (!stateNames.has(entryNext)) {
                report(
                    'dangling-transition',
                    entryPointer,
                    `State "${stateName}": ${entryLabel}.Next references non-existent state "${entryNext}"`
                );
            }
        }
    }

    // Validate that non-terminal states have either Next or End
    const terminalTypes = ['Succeed', 'Fail'];
    if (!terminalTypes.includes(stateType) && stateType !== 'Choice') {
        const hasNext = 'Next' in state;
        const hasEnd = 'End' in state && state.End === true;
        if (!hasNext && !hasEnd) {
            report(
                'missing-transition',
                pointer,
                `State "${stateName}" (Type: ${stateType}) must have either "Next" or "End: true"`
            );
        }
    }

    sink.onState?.({ machineQueryLanguage, pointer, scope, state, stateName, stateNames });
}

/**
 * Parameters for creating a state node from an ASL state
 */
interface CreateStateNodeParams {
    /** Graph node id, scoped by nesting. May differ from `name` when the name repeats. */
    id: string;
    /** The state machine's top-level `QueryLanguage`, which a state may override. */
    machineQueryLanguage: QueryLanguage | undefined;
    /** The state's own name within its `States` block, used as its display label. */
    name: string;
    /** Diagram generation options */
    options?: DiagramOptions;
    /** The ASL state definition */
    state: AslState;
    /** Style preset for node rendering */
    stylePreset?: DiagramOptions['stylePreset'];
}

/**
 * Parameters for extracting graph edges from a state
 */
interface ExtractEdgesFromStateParams {
    /** How to label catch/error edges */
    catchLabelStyle: DiagramOptions['catchLabelStyle'];
    /** The state machine's top-level `QueryLanguage`, which a state may override. */
    machineQueryLanguage: QueryLanguage | undefined;
    /**
     * Turns a state name into its graph node id, bound to the scope this state lives
     * in. Every endpoint goes through it: ASL scopes transitions, so a branch-local
     * `Next: 'Validate'` means *that branch's* Validate, not a same-named state
     * elsewhere in the machine.
     */
    resolveId: (name: string) => string;
    /** The ASL state to extract edges from */
    state: AslState;
    /** Name of the state (used as edge source) */
    stateName: string;
}

/**
 * Parameters for parsing an ASL definition into a graph
 */
interface ParseAslParams {
    /** The ASL definition to parse */
    definition: AslDefinition;
    /** Optional diagram generation options */
    options?: DiagramOptions;
}

export function parseAsl(params: ParseAslParams): ParseResult {
    const { definition, options } = params;
    const nodes: StateNode[] = [];
    const edges: RawEdge[] = [];

    // Validate ASL definition before parsing
    validateAsl({ definition });

    // Index of node id -> node for O(1) lookups during recursive extraction.
    // Avoids O(n^2) `nodes.find()` scans on large/deeply-nested state machines.
    const nodeIndex = new Map<string, StateNode>();

    // Node ids are scoped by nesting, because ASL only requires a state name to be
    // unique within its own States block. Both traversals below - one building nodes,
    // one building edges - resolve through this same instance, or an edge would land
    // on a different node than the one the name refers to in its own scope.
    const resolver = buildIdResolver({ definition });

    // The top-level QueryLanguage is the default for every state in the machine,
    // however deeply nested; only a state's own field overrides it. It is read here
    // once rather than from each nested sub-definition, which never carries one.
    const machineQueryLanguage = definition.QueryLanguage;

    // Extract all states as nodes (including nested states)
    extractStatesRecursively({
        definition,
        machineQueryLanguage,
        nodeIndex,
        nodes,
        options,
        resolver,
        scope: '',
    });

    // Extract transitions as edges
    for (const [stateName, state] of Object.entries(definition.States)) {
        const stateEdges = extractEdgesFromState({
            catchLabelStyle: options?.catchLabelStyle,
            machineQueryLanguage,
            resolveId: (name) => resolver.resolve('', name),
            state,
            stateName,
        });
        edges.push(...stateEdges);
    }

    // Extract edges from nested states (Parallel branches, Map iterators)
    extractNestedEdges({ definition, edges, machineQueryLanguage, options, resolver, scope: '' });

    return { edges: assignEdgeIds({ edges }), nodes, startId: resolver.resolve('', definition.StartAt) };
}

/**
 * True when a Parallel or Map state has nested states to draw inside it.
 *
 * A Parallel with no (or empty) `Branches`, or a Map with neither `ItemProcessor`
 * nor `Iterator`, has nothing to contain. Such a state is not valid ASL, but the
 * diff renderer produces exactly this shape for a removed container (its children
 * are stripped along with its transitions), so it is drawn as a plain node with
 * its own transitions rather than as an empty group with none.
 */
function hasNestedStates(state: AslState): boolean {
    if (state.Type === 'Parallel') {
        return Array.isArray(state.Branches) && state.Branches.length > 0;
    }
    return state.Type === 'Map' && getMapProcessor(state) !== undefined;
}

/** Suffix a JSONPath-mode key carries when its value is a path to resolve rather than a literal. */
const JSONPATH_KEY_SUFFIX = '.$';

/** Strip the JSONPath `.$` suffix from a key, e.g. `orderId.$` -> `orderId`. */
function stripJsonPathSuffix(key: string): string {
    return key.endsWith(JSONPATH_KEY_SUFFIX)
        ? key.slice(0, -JSONPATH_KEY_SUFFIX.length)
        : key;
}

function createStateNode(params: CreateStateNodeParams): StateNode {
    const { id, machineQueryLanguage, name, options, state, stylePreset } = params;
    const isContainer = hasNestedStates(state);
    const queryLanguage = resolveQueryLanguage({ machineQueryLanguage, state });

    // When includeComments is enabled (the default), a state's Comment is used as its
    // display label; otherwise the state name is always used. Setting it to false lets
    // callers keep the canonical state names in the diagram.
    const includeComments = options?.includeComments !== false;
    const label = includeComments ? state.Comment || name : name;

    const baseNode: StateNode = {
        id,
        isContainer,
        label,
        style: getNodeStyle({ stateType: state.Type, stylePreset }),
        type: state.Type,
    };

    if (state.End === true || state.Type === 'Succeed' || state.Type === 'Fail') {
        baseNode.isEnd = true;
    }

    // ASL Variables: record which variables the state assigns so renderers can
    // surface them. Assignment is otherwise invisible in the diagram. In JSONPath
    // mode a key's `.$` suffix marks its value as a path to resolve; the variable
    // itself is named without it, so a diagram showing `$orderId.$` would be wrong.
    // JSONata mode has no such convention, so a key there is taken as written.
    const assignKeys = Object.keys(state.Assign ?? {});
    const assignedVariables =
        queryLanguage === 'JSONPath' ? assignKeys.map(stripJsonPathSuffix) : assignKeys;
    if (assignedVariables.length > 0) {
        baseNode.assignedVariables = assignedVariables;
    }

    // JSONata I/O: `Arguments` is what reaches the integration and `Output` is what
    // the next state receives. Neither is tied to one state type - Output is valid
    // on almost every state - so both are read wherever they appear.
    const argumentsLabel = getArgumentsLabel({ queryLanguage, state });
    if (argumentsLabel !== '') {
        baseNode.inputArguments = argumentsLabel;
    }
    const outputLabel = getOutputLabel({ queryLanguage, state });
    if (outputLabel !== '') {
        baseNode.output = outputLabel;
    }

    // A Wait state's duration is otherwise invisible: two Wait states render
    // identically whether one pauses five seconds and the other until a timestamp
    // resolved from the execution input.
    if (state.Type === 'Wait') {
        const waitDuration = getWaitDurationLabel({ queryLanguage, state });
        if (waitDuration !== '') {
            baseNode.waitDuration = waitDuration;
        }
    }

    // Likewise a Task's integration pattern, timeout and heartbeat, and the error
    // and cause a Fail raises: all declared in the definition, none visible on the
    // node otherwise.
    if (state.Type === 'Task') {
        const integrationPattern = getTaskIntegrationPatternLabel(state);
        if (integrationPattern !== '') {
            baseNode.integrationPattern = integrationPattern;
        }
        const taskTimeout = getTaskTimeoutLabel({ queryLanguage, state });
        if (taskTimeout !== '') {
            baseNode.taskTimeout = taskTimeout;
        }
        const taskHeartbeat = getTaskHeartbeatLabel({ queryLanguage, state });
        if (taskHeartbeat !== '') {
            baseNode.taskHeartbeat = taskHeartbeat;
        }
    }

    if (state.Type === 'Fail') {
        const failError = getFailErrorLabel({ queryLanguage, state });
        if (failError !== '') {
            baseNode.failError = failError;
        }
        const failCause = getFailCauseLabel({ queryLanguage, state });
        if (failCause !== '') {
            baseNode.failCause = failCause;
        }
    }

    // For container nodes, we'll populate children later
    if (isContainer) {
        baseNode.children = [];
    }

    // A Distributed Map has materially different runtime semantics from an
    // inline Map (child executions, its own concurrency and failure
    // tolerance), so it is marked for distinct rendering. Note that
    // ProcessorConfig sits on the ItemProcessor sub-definition, not on the
    // Map state itself.
    if (state.Type === 'Map') {
        const processorConfig = getMapProcessor(state)?.ProcessorConfig;
        if (processorConfig?.Mode === 'DISTRIBUTED') {
            baseNode.isDistributedMap = true;
            // ExecutionType has no effect on an inline Map, and STANDARD is the default.
            if (processorConfig.ExecutionType === 'EXPRESS') {
                baseNode.isExpressMap = true;
            }
        }
        if (typeof state.MaxConcurrency === 'string') {
            // A JSONata expression; a JSONPath literal string is shown as written.
            baseNode.maxConcurrency = unwrapExpression({ queryLanguage, value: state.MaxConcurrency });
        } else if (state.MaxConcurrency !== undefined) {
            baseNode.maxConcurrency = state.MaxConcurrency;
        } else if (typeof state.MaxConcurrencyPath === 'string' && state.MaxConcurrencyPath !== '') {
            baseNode.maxConcurrency = state.MaxConcurrencyPath;
        }

        const toleratedFailure = getToleratedFailureLabel({ queryLanguage, state });
        if (toleratedFailure !== '') {
            baseNode.toleratedFailure = toleratedFailure;
        }

        const itemBatching = getItemBatchingLabel(state);
        if (itemBatching !== '') {
            baseNode.itemBatching = itemBatching;
        }

        const itemsPath = getItemsPathLabel(state);
        if (itemsPath !== '') {
            baseNode.itemsPath = itemsPath;
        }

        const items = getItemsLabel({ queryLanguage, state });
        if (items !== '') {
            baseNode.items = items;
        }

        const itemSelector = getItemSelectorLabel({ queryLanguage, state });
        if (itemSelector !== '') {
            baseNode.itemSelector = itemSelector;
        }

        const mapLabel = getChildExecutionLabel(state);
        if (mapLabel !== '') {
            baseNode.mapLabel = mapLabel;
        }
    }

    // Detect AWS service for Task states if icons enabled
    if (options?.showIcons && state.Type === 'Task') {
        const serviceInfo = detectService({
            iconResolver: options.iconResolver,
            state,
        });
        if (serviceInfo) {
            baseNode.serviceType = serviceInfo.serviceName;
            baseNode.iconUrl = serviceInfo.iconUrl || undefined;
        }
    }

    return baseNode;
}

function extractEdgesFromState(params: ExtractEdgesFromStateParams): RawEdge[] {
    const { catchLabelStyle, machineQueryLanguage, resolveId, state, stateName } = params;
    const edges: RawEdge[] = [];
    const stateId = resolveId(stateName);
    const queryLanguage = resolveQueryLanguage({ machineQueryLanguage, state });

    // Connect Distributed Map I/O satellites: the ItemReader feeds the Map, and
    // the Map feeds the ResultWriter.
    if (state.Type === 'Map') {
        for (const io of ITEM_IO_ROLES) {
            if (!state[io.field]?.Resource) {
                continue;
            }

            const satelliteId = `${stateId}${io.idSuffix}`;
            edges.push(
                io.edgeDirection === 'in'
                    ? { from: satelliteId, label: io.label, to: stateId, type: 'normal' }
                    : { from: stateId, label: io.label, to: satelliteId, type: 'normal' }
            );
        }
    }

    switch (state.Type) {
        case 'Choice':
            // Handle choice branches
            if (state.Choices) {
                state.Choices.forEach((choice: ChoiceRule) => {
                    const condition = extractConditionLabel({ queryLanguage, rule: choice });
                    edges.push({
                        condition,
                        from: stateId,
                        label: condition, // Use condition as label for display
                        to: resolveId(choice.Next),
                        type: 'choice',
                    });
                });
            }

            // Handle default branch (skip if it goes to same target as any choice)
            if (state.Default) {
                const choiceTargets = state.Choices?.map((choice) => choice.Next) || [];
                const isRedundant = choiceTargets.includes(state.Default);

                if (!isRedundant) {
                    edges.push({
                        from: stateId,
                        label: EDGE_LABELS.DEFAULT,
                        to: resolveId(state.Default),
                        type: 'default',
                    });
                }
            }
            break;

        case 'Parallel':
        case 'Map':
            // A container's outgoing edges are created in extractNestedEdges, anchored on
            // its branch/iterator end markers, because the container itself is not in
            // the dagre layout. A container with nothing inside has no markers and is
            // laid out as a plain node, so it carries its own Next edge like one.
            if (!hasNestedStates(state) && state.Next) {
                edges.push({
                    from: stateId,
                    to: resolveId(state.Next),
                    type: 'normal',
                });
            }
            break;

        default:
            // Handle simple Next transitions
            if (state.Next) {
                edges.push({
                    from: stateId,
                    to: resolveId(state.Next),
                    type: 'normal',
                });
            }
            break;
    }

    // Handle retry policies as a self-loop edge (Retry). Marked visual-only so it does
    // not participate in dagre ranking; it is routed manually as a loop on the node.
    if (state.Retry && state.Retry.length > 0) {
        edges.push({
            detail: getRetryDetail(state.Retry),
            from: stateId,
            label: getRetryLabel(state.Retry),
            to: stateId,
            type: 'retry',
            visualOnly: true,
        });
    }

    // Handle error transitions (Catch)
    if (state.Catch) {
        state.Catch.forEach((catchBlock: CatchBlock, index: number) => {
            if (catchBlock.Next) {
                edges.push({
                    from: stateId,
                    label: getCatchLabel({
                        catchLabelStyle,
                        errorTypes: catchBlock.ErrorEquals,
                        index,
                    }),
                    to: resolveId(catchBlock.Next),
                    type: 'error',
                });
            }
        });
    }

    return edges;
}

/** ASL data-type prefixes for typed comparison operators */
const COMPARISON_TYPE_PREFIXES = ['String', 'Numeric', 'Boolean', 'Timestamp'] as const;

/** Operator suffixes mapped to display symbols (longest suffixes first for matching) */
const COMPARISON_OPERATORS: ReadonlyArray<readonly [string, string]> = [
    ['LessThanEquals', '<='],
    ['GreaterThanEquals', '>='],
    ['LessThan', '<'],
    ['GreaterThan', '>'],
    ['Equals', '=='],
    ['Matches', 'matches'],
];

/** Unary presence/type checks mapped to display phrases */
const IS_CHECKS: Record<string, string> = {
    IsBoolean: 'is boolean',
    IsNull: 'is null',
    IsNumeric: 'is numeric',
    IsPresent: 'is present',
    IsString: 'is string',
    IsTimestamp: 'is timestamp',
};

/**
 * Format a single comparison operator on a Choice rule into a readable label,
 * or return null if the key is not a recognized comparison operator.
 */
function formatComparison(variable: string, operatorKey: string, value: unknown): string | null {
    const isCheckPhrase = IS_CHECKS[operatorKey];
    if (isCheckPhrase) {
        return value === false
            ? `${variable} ${isCheckPhrase.replace('is ', 'is not ')}`
            : `${variable} ${isCheckPhrase}`;
    }

    const isPath = operatorKey.endsWith('Path');
    const baseKey = isPath ? operatorKey.slice(0, -'Path'.length) : operatorKey;

    const prefix = COMPARISON_TYPE_PREFIXES.find((typePrefix) => baseKey.startsWith(typePrefix));
    if (!prefix) {
        return null;
    }

    const suffix = baseKey.slice(prefix.length);
    const operator = COMPARISON_OPERATORS.find(([name]) => name === suffix);
    if (!operator) {
        return null;
    }

    const shouldQuote = !isPath && (prefix === 'String' || prefix === 'Timestamp');
    const formattedValue = shouldQuote ? JSON.stringify(value) : String(value);
    return `${variable} ${operator[1]} ${formattedValue}`;
}

interface DescribeChoiceRuleParams {
    /** The Choice state's resolved query language. */
    queryLanguage: QueryLanguage;
    /** The rule, or a nested And/Or/Not operand, to describe. */
    rule: ChoiceRule;
}

/**
 * Recursively describe a Choice rule, handling And/Or/Not combinators,
 * the full set of typed comparison operators, presence checks, and JSONata conditions.
 */
function describeChoiceRule(params: DescribeChoiceRuleParams): string {
    const { queryLanguage, rule } = params;
    // JSONata conditions carry the full expression in a `Condition` field. It is
    // usually a `{% ... %}` string, but may also be a boolean/number catch-all. The
    // field only exists in JSONata mode; under JSONPath it is shown as written.
    if (rule.Condition !== undefined) {
        return typeof rule.Condition === 'string'
            ? unwrapExpression({ queryLanguage, value: rule.Condition })
            : String(rule.Condition);
    }

    const describeOperand = (operand: ChoiceRule): string =>
        describeChoiceRule({ queryLanguage, rule: operand });

    if (Array.isArray(rule.And)) {
        const parts = rule.And.map(describeOperand).filter(Boolean);
        return parts.length > 0 ? parts.join(' AND ') : '';
    }
    if (Array.isArray(rule.Or)) {
        const parts = rule.Or.map(describeOperand).filter(Boolean);
        return parts.length > 0 ? parts.join(' OR ') : '';
    }
    if (rule.Not && typeof rule.Not === 'object') {
        const inner = describeOperand(rule.Not as ChoiceRule);
        return inner ? `NOT (${inner})` : '';
    }

    const variable = rule.Variable || '';
    for (const [operatorKey, value] of Object.entries(rule)) {
        const formatted = formatComparison(variable, operatorKey, value);
        if (formatted) {
            return formatted;
        }
    }

    return '';
}

function extractConditionLabel(params: DescribeChoiceRuleParams): string {
    return describeChoiceRule(params) || EDGE_LABELS.CONDITION_FALLBACK;
}

/**
 * Parameters for recursive state extraction
 */
interface ExtractStatesRecursivelyParams {
    /** ASL definition containing states to extract */
    definition: AslDefinition;
    /** The state machine's top-level `QueryLanguage`; nested sub-definitions inherit it. */
    machineQueryLanguage: QueryLanguage | undefined;
    /** Index of node id -> node for O(1) lookups */
    nodeIndex: Map<string, StateNode>;
    /** Array to accumulate extracted nodes into */
    nodes: StateNode[];
    /** Diagram generation options */
    options?: DiagramOptions;
    /** Resolver turning a state name in `scope` into its graph node id. */
    resolver: IdResolver;
    /** The `States` block being walked. Empty at the machine root. */
    scope: ScopePath;
}


/**
 * The two Distributed Map I/O roles, rendered as satellite nodes beside the Map
 * container. `ItemReader` feeds the dataset in; `ResultWriter` receives results.
 */
const ITEM_IO_ROLES = [
    {
        edgeDirection: 'in',
        field: 'ItemReader',
        idSuffix: ITEM_READER_ID_SUFFIX,
        label: 'ItemReader',
        nodeType: 'ItemReader',
    },
    {
        edgeDirection: 'out',
        field: 'ResultWriter',
        idSuffix: RESULT_WRITER_ID_SUFFIX,
        label: 'ResultWriter',
        nodeType: 'ResultWriter',
    },
] as const satisfies ReadonlyArray<{
    edgeDirection: 'in' | 'out';
    field: 'ItemReader' | 'ResultWriter';
    idSuffix: string;
    label: string;
    nodeType: NodeType;
}>;

/** Parameters for {@link endsBranchSuccessfully}. */
interface EndsBranchSuccessfullyParams {
    /** A state inside a Parallel branch or Map processor. */
    state: AslState;
}

/**
 * True when a state ends its enclosing branch or iterator without failing it,
 * which is where the end marker is wired in. A Fail also ends the branch but never
 * reaches the container's `Next`, so it is excluded; a Succeed, or any other
 * terminal state (including a nested container with `End: true`), is included.
 */
function endsBranchSuccessfully(params: EndsBranchSuccessfullyParams): boolean {
    const { state } = params;
    const endsBranch = Boolean(state.End) || (!state.Next && state.Type !== 'Choice');
    return endsBranch && state.Type !== 'Fail';
}

/** Parameters for {@link branchCanOnlyFail}. */
interface BranchCanOnlyFailParams {
    /** A Parallel branch or Map processor definition. */
    definition: AslDefinition;
}

/**
 * True when a branch or iterator can only fail: it has a Fail state and no state
 * that ends it successfully. Such a branch has no end marker, since nothing flows
 * into it. A branch with no terminal state at all (an endless loop) is not
 * treated this way, so its layout is unchanged.
 */
function branchCanOnlyFail(params: BranchCanOnlyFailParams): boolean {
    const states = Object.values(params.definition.States);
    return (
        states.some((state) => state.Type === 'Fail') &&
        !states.some((state) => endsBranchSuccessfully({ state }))
    );
}

/**
 * Recursively extract all states including those nested in Parallel branches and Map iterators
 */
function extractStatesRecursively(params: ExtractStatesRecursivelyParams): void {
    const { definition, machineQueryLanguage, nodeIndex, nodes, options, resolver, scope } = params;

    // Extract states from current level
    for (const [stateName, state] of Object.entries(definition.States)) {
        const stateNode = createStateNode({
            id: resolver.resolve(scope, stateName),
            machineQueryLanguage,
            name: stateName,
            options,
            state,
            stylePreset: options?.stylePreset,
        });
        nodes.push(stateNode);
        nodeIndex.set(stateNode.id, stateNode);

        // Recursively extract states from Parallel branches
        if (state.Type === 'Parallel' && state.Branches) {
            state.Branches.forEach((branch: AslDefinition, index: number) => {
                const branchScope = resolver.branchScope(scope, stateName, index);

                // Extract branch states
                extractStatesRecursively({
                    definition: branch,
                    machineQueryLanguage,
                    nodeIndex,
                    nodes,
                    options,
                    resolver,
                    scope: branchScope,
                });

                // Track children for bounding box calculation
                const branchStartId = resolver.resolve(branchScope, branch.StartAt);
                const branchStartState = nodeIndex.get(branchStartId);
                if (branchStartState) {
                    stateNode.children?.push(branchStartId);
                }

                // Create virtual end node for this branch, unless it can only fail:
                // nothing flows into the marker then, so it would float unattached.
                if (!branchCanOnlyFail({ definition: branch })) {
                    const endNodeId = branchEndMarkerId(stateNode.id, index);
                    const endNode: StateNode = {
                        id: endNodeId,
                        isContainer: false,
                        label: '',
                        style: {
                            fill: '#fff9cc',
                            shape: 'circle',
                            stroke: '#687078',
                            strokeWidth: 0.6,
                        },
                        type: 'BranchEnd',
                    };
                    nodes.push(endNode);
                    nodeIndex.set(endNodeId, endNode);
                    stateNode.children?.push(endNodeId);
                }

                // Track all branch states as children for bounding box
                markBranchStatesAsChildren({
                    branch,
                    containerNode: stateNode,
                    nodeIndex,
                    resolver,
                    scope: branchScope,
                });
            });
        }

        // Recursively extract states from Map processor (ItemProcessor or legacy Iterator)
        const mapProcessor = state.Type === 'Map' ? getMapProcessor(state) : undefined;
        if (state.Type === 'Map' && mapProcessor) {
            const iterator = mapProcessor;
            const processorScope = resolver.processorScope(scope, stateName);
            extractStatesRecursively({
                definition: iterator,
                machineQueryLanguage,
                nodeIndex,
                nodes,
                options,
                resolver,
                scope: processorScope,
            });

            // Track children for bounding box calculation
            const iteratorStartId = resolver.resolve(processorScope, iterator.StartAt);
            const iteratorStartState = nodeIndex.get(iteratorStartId);
            if (iteratorStartState) {
                stateNode.children?.push(iteratorStartId);
            }

            // Create virtual end node for iterator, unless it can only fail
            if (!branchCanOnlyFail({ definition: iterator })) {
                const endNodeId = iteratorEndMarkerId(stateNode.id);
                const endNode: StateNode = {
                    id: endNodeId,
                    isContainer: false,
                    label: '',
                    style: {
                        fill: '#fff9cc',
                        shape: 'circle',
                        stroke: '#687078',
                        strokeWidth: 0.6,
                    },
                    type: 'IteratorEnd',
                };
                nodes.push(endNode);
                nodeIndex.set(endNodeId, endNode);
                stateNode.children?.push(endNodeId);
            }

            // Track all iterator states as children for bounding box
            markBranchStatesAsChildren({
                branch: iterator,
                containerNode: stateNode,
                nodeIndex,
                resolver,
                scope: processorScope,
            });
        }

        // A Distributed Map reads its dataset from an ItemReader and writes
        // results to a ResultWriter. Both are real AWS resources (S3, Athena) that
        // the diagram would otherwise omit entirely, so surface each as a satellite
        // node beside the container rather than inside it.
        if (state.Type === 'Map') {
            for (const io of ITEM_IO_ROLES) {
                const resource = state[io.field]?.Resource;
                if (!resource) {
                    continue;
                }

                const service = detectServiceFromResource({
                    iconResolver: options?.iconResolver,
                    resource,
                });

                const satelliteId = `${stateNode.id}${io.idSuffix}`;
                const satelliteNode: StateNode = {
                    id: satelliteId,
                    isContainer: false,
                    label: service ? `${io.label} (${service.serviceName})` : io.label,
                    style: {
                        fill: '#eceff1',
                        shape: 'rect',
                        stroke: '#607d8b',
                        strokeWidth: 2,
                    },
                    type: io.nodeType,
                };

                if (options?.showIcons && service?.iconUrl) {
                    satelliteNode.iconUrl = service.iconUrl;
                    satelliteNode.serviceType = service.serviceName;
                }

                nodes.push(satelliteNode);
                nodeIndex.set(satelliteId, satelliteNode);
            }
        }
    }
}

/**
 * Parameters for marking branch states as children of a container
 */
interface MarkBranchStatesAsChildrenParams {
    /** Branch or iterator definition containing child states */
    branch: AslDefinition;
    /** Parent container node (Parallel or Map) */
    containerNode: StateNode;
    /** Index of node id -> node for O(1) lookups */
    nodeIndex: Map<string, StateNode>;
    /** Resolver turning a state name in `scope` into its graph node id. */
    resolver: IdResolver;
    /** The branch's own scope. */
    scope: ScopePath;
}

/**
 * Mark all states in a branch as children of the container for bounding box calculation
 */
function markBranchStatesAsChildren(params: MarkBranchStatesAsChildrenParams): void {
    const { branch, containerNode, nodeIndex, resolver, scope } = params;
    const children = containerNode.children;
    if (!children) {
        return;
    }

    // Set of existing children for O(1) membership checks instead of repeated Array.includes
    const existingChildren = new Set(children);

    for (const stateName of Object.keys(branch.States)) {
        const id = resolver.resolve(scope, stateName);
        if (nodeIndex.has(id) && !existingChildren.has(id)) {
            children.push(id);
            existingChildren.add(id);
        }
    }
}

/**
 * Parameters for extracting edges from nested state machines
 */
interface ExtractNestedEdgesParams {
    /** ASL definition to extract nested edges from */
    definition: AslDefinition;
    /** Array to accumulate extracted edges into */
    edges: RawEdge[];
    /** The state machine's top-level `QueryLanguage`; nested sub-definitions inherit it. */
    machineQueryLanguage: QueryLanguage | undefined;
    /** Diagram generation options */
    options?: DiagramOptions;
    /** Resolver turning a state name in `scope` into its graph node id. */
    resolver: IdResolver;
    /** The `States` block being walked. Empty at the machine root. */
    scope: ScopePath;
}

/**
 * Extract edges from nested state machines (Parallel branches and Map iterators)
 */
function extractNestedEdges(params: ExtractNestedEdgesParams): void {
    const { definition, edges, machineQueryLanguage, options, resolver, scope } = params;

    for (const [stateName, state] of Object.entries(definition.States)) {
        // Extract edges from Parallel branches
        if (state.Type === 'Parallel' && state.Branches) {
            state.Branches.forEach((branch: AslDefinition, index: number) => {
                const containerId = resolver.resolve(scope, stateName);
                const branchScope = resolver.branchScope(scope, stateName, index);
                const endNodeId = branchEndMarkerId(containerId, index);

                // Add visual edge from container to branch start
                edges.push({
                    from: containerId,
                    to: resolver.resolve(branchScope, branch.StartAt),
                    type: 'normal',
                    visualOnly: true,
                });

                // Extract edges within each branch
                for (const [branchStateName, branchState] of Object.entries(branch.States)) {
                    const branchEdges = extractEdgesFromState({
                        catchLabelStyle: options?.catchLabelStyle,
                        machineQueryLanguage,
                        resolveId: (name) => resolver.resolve(branchScope, name),
                        state: branchState,
                        stateName: branchStateName,
                    });
                    edges.push(...branchEdges);

                    // A state that ends the branch successfully connects to the end marker.
                    // A Fail ends it too, but never reaches the container's Next.
                    if (endsBranchSuccessfully({ state: branchState })) {
                        edges.push({
                            from: resolver.resolve(branchScope, branchStateName),
                            to: endNodeId,
                            type: 'normal',
                        });
                    }
                }

                // Create edge from each branch end marker to Next state for layout positioning
                // This ensures Next is centered below all branches. `Next` belongs to the
                // container's own scope, not the branch's - a branch cannot target it.
                // A branch that can only fail has no end marker to anchor it.
                if (state.Next && !branchCanOnlyFail({ definition: branch })) {
                    edges.push({
                        from: endNodeId,
                        to: resolver.resolve(scope, state.Next),
                        type: 'normal',
                    });
                }

                // Also create visual-only edge from container to Next for rendering
                if (state.Branches && index === state.Branches.length - 1 && state.Next) {
                    edges.push({
                        from: containerId,
                        to: resolver.resolve(scope, state.Next),
                        type: 'normal',
                        visualOnly: true,
                    });
                }

                // Recursively handle nested Parallel/Map states
                extractNestedEdges({
                    definition: branch,
                    edges,
                    machineQueryLanguage,
                    options,
                    resolver,
                    scope: branchScope,
                });
            });
        }

        // Extract edges from Map processor (ItemProcessor or legacy Iterator)
        const mapProcessor = state.Type === 'Map' ? getMapProcessor(state) : undefined;
        if (state.Type === 'Map' && mapProcessor) {
            const containerId = resolver.resolve(scope, stateName);
            const processorScope = resolver.processorScope(scope, stateName);
            const endNodeId = iteratorEndMarkerId(containerId);

            // Add visual edge from container to iterator start
            edges.push({
                from: containerId,
                to: resolver.resolve(processorScope, mapProcessor.StartAt),
                type: 'normal',
                visualOnly: true,
            });

            for (const [iteratorStateName, iteratorState] of Object.entries(mapProcessor.States)) {
                const iteratorEdges = extractEdgesFromState({
                    catchLabelStyle: options?.catchLabelStyle,
                    machineQueryLanguage,
                    resolveId: (name) => resolver.resolve(processorScope, name),
                    state: iteratorState,
                    stateName: iteratorStateName,
                });
                edges.push(...iteratorEdges);

                // A state that ends the iterator successfully connects to the end marker;
                // a Fail never reaches the Map's Next.
                if (endsBranchSuccessfully({ state: iteratorState })) {
                    edges.push({
                        from: resolver.resolve(processorScope, iteratorStateName),
                        to: endNodeId,
                        type: 'normal',
                    });
                }
            }

            // Create edge from iterator end marker to Next state for layout positioning.
            // `Next` belongs to the Map's own scope, not the processor's.
            // A processor that can only fail has no end marker to anchor it.
            if (state.Next && !branchCanOnlyFail({ definition: mapProcessor })) {
                edges.push({
                    from: endNodeId,
                    to: resolver.resolve(scope, state.Next),
                    type: 'normal',
                });
            }

            if (state.Next) {
                // Also create visual-only edge from container to Next for rendering
                edges.push({
                    from: containerId,
                    to: resolver.resolve(scope, state.Next),
                    type: 'normal',
                    visualOnly: true,
                });
            }

            // Recursively handle nested Parallel/Map states
            extractNestedEdges({
                definition: mapProcessor,
                edges,
                machineQueryLanguage,
                options,
                resolver,
                scope: processorScope,
            });
        }
    }
}
