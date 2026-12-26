import type { LayoutCache } from '../layout/layoutCache';
import type { ViewerEdge } from '../renderers/viewer/edgeData';

// ASL Definition Types
/** The set of Amazon States Language state types a state machine can contain. */
export type StateType =
    | 'Pass'
    | 'Task'
    | 'Choice'
    | 'Wait'
    | 'Succeed'
    | 'Fail'
    | 'Parallel'
    | 'Map';

/**
 * The type of a node in the diagram graph: an ASL {@link StateType}, or one of the
 * synthetic nodes the parser adds. `BranchEnd` closes each Parallel branch and
 * `IteratorEnd` closes a Map iterator (both are end markers); `ItemReader` and
 * `ResultWriter` are the input and output satellites of a Distributed Map.
 * Output only: new synthetic types may be added in a minor release.
 */
export type NodeType = StateType | 'BranchEnd' | 'IteratorEnd' | 'ItemReader' | 'ResultWriter';

/**
 * The query language a state machine or an individual state evaluates its fields in.
 * ASL defaults to `JSONPath` when the top-level field is omitted; a state-level value
 * overrides the top-level one for that state only.
 */
export type QueryLanguage = 'JSONata' | 'JSONPath';

/** An ASL `Catch` handler: routes matching errors to a fallback state. */
export interface CatchBlock {
    /** Variables to assign when this handler matches. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Assign?: Record<string, any>; // AWS ASL spec - arbitrary JSON values
    /** Free-text description of the handler. */
    Comment?: string;
    ErrorEquals: string[];
    Next?: string;
    /** JSONata only: the state output when this handler matches. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Output?: any; // AWS ASL spec - arbitrary JSON values
    /** JSONPath only: where to put the error output; `null` discards it. */
    ResultPath?: string | null;
}

/** An ASL `Retry` policy: re-attempts a state on matching errors with backoff. */
export interface RetryBlock {
    BackoffRate?: number;
    /** Free-text description of the policy. */
    Comment?: string;
    ErrorEquals: string[];
    IntervalSeconds?: number;
    /** Randomises retry delays. Known values: `FULL`, `NONE` (default). */
    JitterStrategy?: string;
    MaxAttempts?: number;
    /** Upper bound on the delay between retries, in seconds. */
    MaxDelaySeconds?: number;
}

/** A single rule in a Choice state: a condition plus the `Next` state to take when it matches. */
export interface ChoiceRule {
    BooleanEquals?: boolean;
    Next: string;
    NumericEquals?: number;
    StringEquals?: string;
    Variable?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [key: string]: any; // AWS ASL spec allows arbitrary condition types
}

/**
 * A Map state's `ProcessorConfig`, which selects between the inline and
 * distributed execution modes. `Mode: 'DISTRIBUTED'` marks a Distributed Map —
 * a separate child execution per batch, with its own concurrency and failure
 * tolerance semantics.
 */
export interface ProcessorConfig {
    ExecutionType?: 'EXPRESS' | 'STANDARD';
    Mode?: 'DISTRIBUTED' | 'INLINE';
}

/**
 * A Distributed Map's `ItemBatcher`, which groups items so each child execution
 * receives an array rather than a single item. Either limit may be set; the first
 * one reached closes the batch.
 */
export interface ItemBatcher {
    /** Extra input added to each batch; an object, or (JSONata) a whole-field expression. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    BatchInput?: Record<string, any> | string; // AWS ASL spec - arbitrary JSON values
    /** Maximum payload bytes handed to one child execution; can be a JSONata expression. */
    MaxInputBytesPerBatch?: number | string;
    /** Reference path resolving to `MaxInputBytesPerBatch`. */
    MaxInputBytesPerBatchPath?: string;
    /** Maximum items handed to one child execution; can be a JSONata expression. */
    MaxItemsPerBatch?: number | string;
    /** Reference path resolving to `MaxItemsPerBatch`. */
    MaxItemsPerBatchPath?: string;
}

/**
 * A Distributed Map `ItemReader`'s dataset format and limits. Enum-like fields
 * are plain strings because AWS keeps adding values; known ones are listed.
 */
export interface ReaderConfig {
    /** CSV or MANIFEST only. Known values: `COMMA` (default), `PIPE`, `SEMICOLON`, `SPACE`, `TAB`. */
    CSVDelimiter?: string;
    /** CSV or MANIFEST only. Known values: `FIRST_ROW`, `GIVEN`. */
    CSVHeaderLocation?: string;
    /** Column names, used with `CSVHeaderLocation: 'GIVEN'`. */
    CSVHeaders?: string[];
    /** Known values: `CSV`, `JSON`, `JSONL`, `PARQUET`, `MANIFEST`. */
    InputType?: string;
    /** JSON only: a JSON Pointer to the array inside the document. */
    ItemsPointer?: string;
    /** Known values: `ATHENA_DATA`, `S3_INVENTORY`. */
    ManifestType?: string;
    /** Maximum items to read; can be a JSONata expression. Exclusive with `MaxItemsPath`. */
    MaxItems?: number | string;
    /** JSONPath only: reference path resolving to `MaxItems`. */
    MaxItemsPath?: string;
    /** Known values: `NONE`, `LOAD_AND_FLATTEN`. */
    Transformation?: string;
}

/**
 * A Distributed Map `ItemReader` (dataset source) or `ResultWriter` (result sink).
 * Both point at an AWS resource — typically S3, or Athena for `ItemReader` — via
 * the same `Resource` ARN shape used by Task states.
 */
export interface ItemIo {
    /** JSONata only: counterpart to `Parameters`. Must be an object, not an expression string. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Arguments?: Record<string, any>; // AWS ASL spec - arbitrary JSON values
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Parameters?: Record<string, any>; // AWS ASL spec - arbitrary JSON values
    ReaderConfig?: ReaderConfig;
    Resource?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    WriterConfig?: Record<string, any>; // AWS ASL spec - arbitrary JSON values
}

/**
 * A Task's `Credentials`: the IAM role assumed before invoking `Resource`.
 * Set exactly one field.
 */
export interface TaskCredentials {
    /** The role ARN; in JSONata mode it can be an expression. */
    RoleArn?: string;
    /** JSONPath only: a reference path or intrinsic resolving to the role ARN. */
    'RoleArn.$'?: string;
}

/** A single state within an ASL definition, covering fields for every state type. */
export interface AslState {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Arguments?: Record<string, any> | string; // JSONata-mode counterpart to Parameters; an object or a whole-field expression
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Assign?: Record<string, any>; // AWS ASL spec - arbitrary JSON values
    Branches?: AslDefinition[]; // Parallel/Map-specific
    Catch?: CatchBlock[]; // Task-specific
    Cause?: string; // Fail-specific; can be a JSONata expression
    CausePath?: string; // Fail-specific; reference path resolving to Cause
    Choices?: ChoiceRule[]; // Choice-specific
    Comment?: string;
    /** Task-specific: the IAM role assumed before invoking `Resource`. */
    Credentials?: TaskCredentials;
    Default?: string; // Choice-specific
    End?: boolean;
    Error?: string; // Fail-specific; can be a JSONata expression
    ErrorPath?: string; // Fail-specific; reference path resolving to Error
    HeartbeatSeconds?: number | string; // Task-specific; can be a JSONata expression
    HeartbeatSecondsPath?: string; // Task-specific; reference path resolving to HeartbeatSeconds
    /** JSONPath only: selects the part of the state input to process; `null` passes `{}`. */
    InputPath?: string | null;
    ItemBatcher?: ItemBatcher; // Distributed Map-specific; batching config
    ItemProcessor?: AslDefinition; // Map-specific; modern replacement for Iterator (incl. Distributed Map)
    ItemReader?: ItemIo; // Distributed Map-specific; dataset source (S3, Athena)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ItemSelector?: Record<string, any> | string; // Map-specific; per-item input shaping, an object or (JSONata) a whole-field expression
    /** JSONata only: the Map's items — an array, an expression, or (Distributed Map only) an object. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Items?: any[] | Record<string, any> | string; // AWS ASL spec - arbitrary JSON values
    ItemsPath?: string; // Map-specific; reference path to the array to iterate (JSONPath mode)
    Iterator?: AslDefinition; // Map-specific; legacy (pre-2022) inline map processor
    Label?: string; // Distributed Map-specific; prefix for child execution names
    MaxConcurrency?: number | string; // Map-specific; can be a JSONata expression
    /** JSONPath only: reference path resolving to `MaxConcurrency`. */
    MaxConcurrencyPath?: string;
    Next?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Output?: any; // AWS ASL spec - arbitrary JSON values
    /** JSONPath only: filters the state output; `null` passes `{}`. */
    OutputPath?: string | null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Parameters?: Record<string, any>; // AWS ASL spec - arbitrary JSON values
    QueryLanguage?: QueryLanguage; // Per-state override of the top-level query language
    Resource?: string; // Task-specific
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Result?: any; // AWS ASL spec - arbitrary JSON values
    ResultPath?: string | null; // Task-specific; null discards the result
    /** JSONPath only: reshapes a Task's result before `ResultPath` applies. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ResultSelector?: Record<string, any>; // AWS ASL spec - arbitrary JSON values
    ResultWriter?: ItemIo; // Distributed Map-specific; result sink (S3)
    Retry?: RetryBlock[]; // Task-specific
    Seconds?: number | string; // Wait-specific; Can be JSONata expression
    SecondsPath?: string; // Wait-specific
    TimeoutSeconds?: number | string; // Task-specific; can be a JSONata expression
    TimeoutSecondsPath?: string; // Task-specific; reference path resolving to TimeoutSeconds
    Timestamp?: string; // Wait-specific
    TimestampPath?: string; // Wait-specific
    ToleratedFailureCount?: number | string; // Distributed Map-specific; can be a JSONata expression
    /** JSONPath only: reference path resolving to `ToleratedFailureCount`. */
    ToleratedFailureCountPath?: string;
    ToleratedFailurePercentage?: number | string; // Distributed Map-specific; can be a JSONata expression
    /** JSONPath only: reference path resolving to `ToleratedFailurePercentage`. */
    ToleratedFailurePercentagePath?: string;
    Type: StateType;
}

/** A complete Amazon States Language state machine definition. */
export interface AslDefinition {
    Comment?: string;
    /**
     * Map-specific, and only valid on an `ItemProcessor` sub-definition rather
     * than on the Map state itself — this is where the ASL spec places it.
     * Selects inline vs distributed execution.
     */
    ProcessorConfig?: ProcessorConfig;
    QueryLanguage?: QueryLanguage;
    StartAt: string;
    States: Record<string, AslState>;
    TimeoutSeconds?: number;
    Version?: string;
}

// Internal Graph Types
/** A positioned graph node in the internal diagram model, produced from an ASL state. */
export interface StateNode {
    /**
     * Names of the variables a state assigns via ASL `Assign`, in declaration
     * order. Empty/absent when the state assigns nothing.
     */
    assignedVariables?: string[];
    /** Child node IDs (for container nodes like Parallel/Map) */
    children?: string[];
    /** Whether this container node is a collapse placeholder (its subgraph was removed). */
    collapsed?: boolean;
    /** Number of real descendant states hidden behind a collapsed container placeholder. */
    collapsedCount?: number;
    /**
     * A Fail state's cause, pre-formatted for display (e.g. `cause: Payment declined`,
     * or the path or JSONata expression it is read from). Absent for other state types.
     */
    failCause?: string;
    /**
     * A Fail state's error name, pre-formatted for display (e.g. `error: PaymentFailed`,
     * or the path or JSONata expression it is read from). Absent for other state types.
     */
    failError?: string;
    height?: number;
    /** URL to AWS service icon (CDN path for Task states) */
    iconUrl?: string;
    id: string;
    /**
     * The `Arguments` a JSONata-mode state passes to its integration, pre-formatted
     * for display (e.g. `args FunctionName, Payload`). Absent when not set. Not named
     * `arguments`, which cannot be destructured in strict-mode code.
     */
    inputArguments?: string;
    /**
     * A Task state's service integration pattern, pre-formatted for display: `sync`
     * for a `.sync` / `.sync:2` resource, `callback` for `.waitForTaskToken`.
     * Absent for a request-response Task.
     */
    integrationPattern?: string;
    /**
     * Whether this node is a container (a Parallel or Map state) with nested states
     * drawn inside it. A Parallel with no branches or a Map with no processor has
     * nothing to contain and is a plain node instead.
     */
    isContainer?: boolean;
    /** Whether this Map state runs in distributed mode (`ProcessorConfig.Mode: 'DISTRIBUTED'`) */
    isDistributedMap?: boolean;
    /**
     * Whether this state ends its enclosing scope (the machine, a Parallel branch or a
     * Map processor): ASL `End: true`, or a Succeed or Fail state, which are terminal by
     * type. Absent otherwise.
     */
    isEnd?: boolean;
    /**
     * Whether this Distributed Map runs its child workflows as Express executions
     * (`ProcessorConfig.ExecutionType: 'EXPRESS'`). Absent for `STANDARD` and for inline
     * Maps, where `ExecutionType` has no effect.
     */
    isExpressMap?: boolean;
    /**
     * A Map state's `ItemBatcher` sizing, pre-formatted for display (e.g. `batches of 50`).
     * Absent when the Map does not batch.
     */
    itemBatching?: string;
    /**
     * How a Map state shapes each item for its processor, pre-formatted for display
     * (e.g. `selector item, index`). Absent when the Map sets no `ItemSelector`.
     */
    itemSelector?: string;
    /**
     * The JSONata `Items` a Map state iterates, pre-formatted for display
     * (e.g. `items $states.input.orders`). Absent when the Map sets no `Items`.
     */
    items?: string;
    /**
     * The array a Map state iterates, pre-formatted for display (e.g. `items $.orders`).
     * Absent when the Map sets no `ItemsPath`.
     */
    itemsPath?: string;
    label: string;
    /**
     * A Distributed Map's child-execution name prefix, pre-formatted for display
     * (e.g. `label OrderBatch`). Absent when the Map sets no `Label`.
     */
    mapLabel?: string;
    /**
     * A Map state's `MaxConcurrency`, when set. Displayed on the container header.
     * A JSONata expression is stored unwrapped (`$limit`, not `{% $limit %}`). Without a
     * `MaxConcurrency`, holds the `MaxConcurrencyPath` reference path as written.
     */
    maxConcurrency?: number | string;
    /**
     * The `Output` a JSONata-mode state produces, pre-formatted for display
     * (e.g. `output orderId, total`). Absent when not set.
     */
    output?: string;
    /** Parent node ID (for nodes inside Parallel/Map containers) */
    parent?: string;
    /** AWS service identifier for Task states (e.g., 'lambda', 's3') */
    serviceType?: string;
    style?: NodeStyle;
    /**
     * A Task state's heartbeat interval, pre-formatted for display (e.g. `heartbeat 10s`,
     * or the path or JSONata expression it is read from). Absent when not set.
     */
    taskHeartbeat?: string;
    /**
     * A Task state's timeout, pre-formatted for display (e.g. `timeout 30s`, or the
     * path or JSONata expression it is read from). Absent when not set.
     */
    taskTimeout?: string;
    /**
     * A Map state's failure tolerance, pre-formatted for display (e.g. `tolerate 5%`).
     * Absent when no tolerance is configured.
     */
    toleratedFailure?: string;
    type: NodeType;
    /**
     * How long a Wait state waits, pre-formatted for display (e.g. `5s`, or the path
     * or JSONata expression the duration is read from). Absent for other state types.
     */
    waitDuration?: string;
    width?: number;
    x?: number;
    y?: number;
}

/** Edge types for state transitions */
export type EdgeType = 'normal' | 'error' | 'choice' | 'default' | 'retry';

/** Diff status of a state between two ASL definitions */
export type DiffStatus = 'added' | 'modified' | 'removed';

/** A directed transition between two graph nodes in the internal diagram model. */
export interface GraphEdge {
    condition?: string;
    /**
     * A longer description than `label`, shown in the edge's tooltip and the viewer's
     * edge panel but never drawn on the diagram. Set on retry self-loops, where it
     * spells out each retrier's backoff policy.
     */
    detail?: string;
    from: string;
    /**
     * Stable identity for this edge, unique across the whole graph:
     * `${from}->${to}#${type}#${ordinal}` — e.g. `Route->Work#choice#1`.
     * Assigned once by `parseAsl` and never renumbered, so it stays valid as a
     * `DiagramOptions.edgeOverrides` key even after a collapse removes sibling edges.
     * That stability is against graph *transforms*, not against ASL *edits*: the
     * `ordinal` segment is assigned in parser order, so inserting a new Choice rule
     * ahead of an existing one that shares the same `Next` shifts the existing rule's
     * ordinal — and therefore its id. A caller hand-writing `edgeOverrides` keys
     * should expect them to need updating when the ASL's rule order changes.
     */
    id: string;
    label?: string;
    to: string;
    type: EdgeType;
    visualOnly?: boolean; // If true, edge is for rendering only and doesn't participate in layout
}

/** Node shape types for rendering state nodes */
export type NodeShape = 'rect' | 'diamond' | 'circle';

/** Visual styling (fill, stroke, shape) applied to a rendered state node. */
export interface NodeStyle {
    fill: string;
    stroke: string;
    strokeWidth: number;
    shape: NodeShape;
}

/**
 * Per-edge visual override applied on top of an edge's computed style.
 * Used by the execution overlay to emphasize taken transitions and dim untaken ones.
 * All fields are optional — only specified fields are overridden.
 *
 * The SVG renderer applies `strokeOpacity` as element `opacity` on the edge path, so
 * the arrowhead dims with the line rather than staying at full strength.
 */
export interface EdgeStyleOverride {
    /** Colour for the edge's path, arrowhead and label */
    stroke?: string;
    /** Opacity (0-1) of the edge's path, arrowhead and label; used to dim transitions the run did not take */
    strokeOpacity?: number;
    /** Stroke width in pixels */
    strokeWidth?: number;
}

// Theme Types
/**
 * A theme with every field present: what the built-in `AWS_LIGHT_THEME` /
 * `AWS_DARK_THEME` are, and what `getTheme` hands to the renderers after merging a
 * {@link CustomTheme} onto its base.
 */
export interface ResolvedTheme {
    background: string;
    edgeColors: {
        choice: string;
        default: string;
        error: string;
        normal: string;
        /** Colour for Retry self-loops; falls back to the error colour when omitted */
        retry?: string;
    };
    fontFamily: string;
    fontSize: number;
    nodeColors: Record<StateType, { fill: string; stroke: string }>;
    textColor: string;
}

/**
 * A colour/typography theme for diagram rendering.
 *
 * Every field is optional. Whatever is omitted comes from the built-in theme named
 * by `base` (`'light'` unless set), so a theme that only changes `fontSize`, or one
 * state type's fill, is a one-line object. A fully specified theme still works as
 * before.
 *
 * @example
 * ```typescript
 * const bigDark: CustomTheme = { base: 'dark', fontSize: 18 };
 * const greenTasks: CustomTheme = { nodeColors: { Task: { fill: '#e8f5e9' } } };
 * ```
 */
export interface CustomTheme {
    background?: string;
    /** Built-in theme the omitted fields are taken from. Defaults to `'light'`. */
    base?: 'dark' | 'light';
    edgeColors?: Partial<ResolvedTheme['edgeColors']>;
    fontFamily?: string;
    fontSize?: number;
    /**
     * Per-state-type fill and stroke. Mermaid output rewrites comma-separated
     * `rgb()`/`hsl()` colours to the space-separated form and leaves out, with a `%%`
     * comment, any value it can't draw on one style line.
     */
    nodeColors?: Partial<Record<StateType, Partial<{ fill: string; stroke: string }>>>;
    textColor?: string;
}

// Lint Types
/** How serious a {@link LintDiagnostic} is. `error` fails `sfn-diagram --check`. */
export type LintSeverity = 'error' | 'warning';

/** Stable identifier of the rule a {@link LintDiagnostic} comes from. */
export type LintCode =
    /** A Choice state has no `Choices`, or an empty array. */
    | 'choice-without-choices'
    /** A Choice state has no `Default`, so an unmatched input fails the execution. */
    | 'choice-without-default'
    /** `StartAt`, `Next`, `Default`, `Choices[].Next` or `Catch[].Next` names a state that does not exist in its scope. */
    | 'dangling-transition'
    /** The same state name is used in more than one `States` block. */
    | 'duplicate-state-name'
    /** A state sets both `End: true` and `Next`. */
    | 'end-with-next'
    /** A Fail state sets both `Error` and `ErrorPath`, or both `Cause` and `CausePath`. */
    | 'fail-conflicting-fields'
    /** A `Catch[]` entry is an array, or its `ErrorEquals` is mistyped. */
    | 'invalid-catch-field'
    /** A field has the wrong type (`Next` not a string, `Choices` not an array, …). */
    | 'invalid-field'
    /** The definition string is not valid JSON. */
    | 'invalid-json'
    /** A `Retry[]` entry is an array, or one of its fields is mistyped. */
    | 'invalid-retry-field'
    /** A state's `Type` is missing or not one of the eight ASL state types. */
    | 'invalid-state-type'
    /** The definition or a nested scope is not an object, or lacks `StartAt` / `States`. */
    | 'invalid-structure'
    /** A non-terminal state has neither `Next` nor `End: true`, or a `Choices[]` rule or `Catch[]` entry has no `Next`. */
    | 'missing-transition'
    /** A JSONPath-only field in a JSONata state, or a JSONata-only field in a JSONPath state. */
    | 'query-language-mismatch'
    /** A state name is longer than 80 characters. */
    | 'state-name-too-long'
    /** No path from the scope's `StartAt` leads to the state. */
    | 'unreachable-state'
    /** `Retry` or `Catch` on a state type other than Task, Parallel or Map. */
    | 'unsupported-retry-catch'
    /** `Next` or `End` on a Choice, Succeed or Fail state. */
    | 'unsupported-transition'
    /** A Wait state sets more than one of `Seconds`, `SecondsPath`, `Timestamp`, `TimestampPath`. */
    | 'wait-multiple-durations'
    /** A Wait state sets none of `Seconds`, `SecondsPath`, `Timestamp`, `TimestampPath`. */
    | 'wait-without-duration';

/** One finding from {@link lintAsl}. */
export interface LintDiagnostic {
    /** Which rule produced the finding. */
    code: LintCode;
    /** Human-readable description, qualified by scope for nested states. */
    message: string;
    /**
     * JSON Pointer (RFC 6901) to the offending value, e.g. `/States/Fanout/Branches/0/States/Validate/Next`.
     * Empty for the definition as a whole.
     */
    path: string;
    severity: LintSeverity;
}

// Diagram Configuration Union Types
/** Supported output formats for diagram generation */
export type DiagramFormat = 'html' | 'mermaid' | 'png' | 'svg';

/**
 * Theme options: a built-in theme or a custom theme object.
 *
 * `'auto'` follows the reader's colour scheme: it draws the light palette inline plus
 * an embedded `@media (prefers-color-scheme: dark)` stylesheet that repaints it in the
 * dark palette. PNG and Mermaid output render it as light, and `customColors` and
 * override colours stay fixed in both schemes.
 */
export type ThemeOption = 'light' | 'dark' | 'auto' | CustomTheme;

/** Graph layout direction */
export type LayoutDirection = 'TB' | 'LR' | 'RL' | 'BT';

/** Edge path rendering style */
export type EdgePathStyle = 'straight' | 'curved' | 'orthogonal';

/** Catch/Retry label display style */
export type CatchLabelStyle = 'error-type' | 'catch-number';

/** How per-state Catch (error-handler) branches are treated in the diagram. */
export type CatchHandling = 'hide' | 'show';

/** Position of AWS service icons relative to the node label. */
export type IconPosition = 'left' | 'right' | 'top';

/** Visual style preset for node shapes */
export type StylePreset = 'aws-standard' | 'enhanced';

// Configuration Types
/** Shared configuration options accepted by every diagram-generation function. */
export interface DiagramOptions {
    /**
     * Background color for PNG export
     * @default 'transparent'
     */
    backgroundColor?: string | 'transparent';

    /**
     * How to treat per-state Catch (error-handler) branches.
     * 'show' (default) renders them; 'hide' drops error edges and handler-only
     * nodes so the happy path reads clearly on large machines.
     * @default 'show'
     */
    catchHandling?: CatchHandling;

    /**
     * Style for Catch block edge labels: 'error-type' shows error names, 'catch-number' shows "Catch #N"
     * @default 'error-type'
     */
    catchLabelStyle?: CatchLabelStyle;

    /**
     * Collapse Parallel/Map containers into a placeholder node so dagre lays out a
     * smaller graph — hiding a container's children shrinks the diagram instead of
     * leaving an empty bounding box behind. `true` collapses every container; a
     * string array collapses only the named containers (names that don't resolve to
     * an existing container are ignored).
     * @default undefined (no collapsing)
     */
    collapse?: string[] | boolean;

    /**
     * Draw a collapse control in every open container's header and an expand control
     * on every collapsed placeholder, each tagged `data-sfn-collapse-target="<id>"`,
     * for the interactive viewer's per-container collapse.
     *
     * Only useful for interactive output — `generateHtml` sets it for itself when it
     * embeds the in-browser relayout. It stays off by default so static SVG and PNG
     * export carry no controls.
     * @default false
     */
    collapseControls?: boolean;

    /**
     * Per-state-type fill and stroke, applied on top of the theme. Only `fill` and
     * `stroke` are drawn; `shape` and `strokeWidth` here have no effect (use
     * `nodeOverrides`). In Mermaid output a value that can't be drawn on one style line
     * (a line break, `;`, `{`, `}`, or a comma outside `rgb()`/`hsl()` syntax) is left
     * out with a `%%` comment, and the theme's colour shows instead.
     */
    customColors?: Partial<Record<StateType, Partial<NodeStyle>>>;

    /**
     * Accessible description for the diagram, rendered as the root `<svg>`'s `<desc>`.
     * Falls back to a state/transition count summary when omitted.
     */
    diagramDescription?: string;

    /**
     * Accessible name for the diagram, rendered as the root `<svg>`'s `<title>` and
     * `aria-label`. `generateSvg` defaults it from the ASL definition's top-level
     * `Comment` when omitted.
     * @default 'AWS Step Functions state machine diagram'
     */
    diagramTitle?: string;

    /**
     * Render an invisible, thicker hit area beneath every edge so pointer events land
     * on a comfortable target rather than on the drawn stroke, which is 1.5–2px wide.
     *
     * Only useful for interactive output — `generateHtml` and the `sfn-diagram/element`
     * custom element set it themselves so edges are clickable in the viewer. It stays
     * off by default so static SVG and PNG export carry no extra paths.
     * @default false
     */
    edgeHitAreas?: boolean;

    /**
     * Style of edge paths: straight, curved, or orthogonal
     * @default 'curved'
     */
    edgeStyle?: EdgePathStyle;

    /** Output format for the diagram */
    format?: DiagramFormat;

    /**
     * Position of AWS service icons relative to node label
     * @default 'left'
     */
    iconPosition?: IconPosition;

    /** Custom function to resolve icon URLs for services */
    iconResolver?: (service: string) => string | null;

    /**
     * Size of AWS service icons in pixels
     * @default 24
     */
    iconSize?: number;

    /**
     * String prepended to every id the SVG emits (the arrowhead `<marker>` ids) and to
     * every `url(#...)` reference to one. Ids are document-global, so two SVGs inlined
     * in one HTML page must not share them, or the second diagram's edges resolve to
     * the first diagram's markers.
     *
     * By default each render prefixes its marker ids with `sfn-` and eight hex digits
     * hashed from the rest of its output (`sfn-1a2b3c4d-arrowhead-normal`), so different
     * diagrams on one page never share ids and re-rendering the same input gives the
     * same ids. Two renders of the same definition with the same options get the same
     * prefix, so pass your own to tell such copies apart. `''` gives bare ids.
     *
     * Letters, digits, `_`, `-`, `.`, `:` and non-whitespace non-ASCII characters only,
     * so React's `useId()` values work as-is; anything else throws. The prefix is
     * prepended verbatim, so end it with a separator (`'orders-'`). Has no effect on
     * Mermaid output or on layout.
     *
     * @default a hash-derived `sfn-xxxxxxxx-` prefix
     * @example
     * generateSvg({ aslDefinition, idPrefix: 'orders-' }); // id="orders-arrowhead-normal"
     * generateSvg({ aslDefinition, idPrefix: '' }); // id="arrowhead-normal"
     */
    idPrefix?: string;

    /**
     * Whether to use state comments as node labels. In SVG and PNG output a label wider
     * than its node is cut short with `…`; the full text stays in the node's `<title>`
     * tooltip.
     * @default true
     */
    includeComments?: boolean;

    /** Graph layout direction: TB (top-bottom), LR (left-right), RL (right-left), BT (bottom-top) */
    layout?: LayoutDirection;

    /**
     * Height of each state node in pixels
     * @default 60
     */
    nodeHeight?: number;

    /**
     * Horizontal separation between nodes in pixels
     * @default 50
     */
    nodeSeparation?: number;

    /**
     * Width of each state node in pixels. Names and Comments wider than this are
     * truncated with `…`, so widen nodes for long labels.
     * @default 120
     */
    nodeWidth?: number;

    /**
     * Padding around the diagram in pixels
     * @default 20
     */
    padding?: number;

    /**
     * Vertical separation between ranks in pixels
     * @default 50
     */
    rankSeparation?: number;

    /**
     * Whether to display AWS service icons on Task state nodes
     * @default false
     */
    showIcons?: boolean;

    /**
     * Whether to display state type labels on nodes
     * @default false
     */
    showStateTypes?: boolean;

    /**
     * Whether to annotate nodes with the variables they assign via ASL `Assign`.
     * Shown as `$var1, $var2` beneath the node label. States that assign nothing
     * are unaffected.
     * @default true
     */
    showVariables?: boolean;

    /**
     * Visual style preset: 'aws-standard' uses rectangles (AWS parity), 'enhanced' uses shapes for visual distinction
     * @default 'aws-standard'
     */
    stylePreset?: StylePreset;

    /**
     * Color theme: 'light', 'dark', 'auto', or a custom theme object. `'auto'` repaints
     * in the dark palette under `prefers-color-scheme: dark` and renders as light in
     * PNG and Mermaid output; see {@link ThemeOption}.
     */
    theme?: ThemeOption;

    /**
     * Per-node style overrides keyed by graph node id, which is the state name for
     * every state whose name is unique across the machine. For a nested state whose name repeats elsewhere in the machine the id is qualified by its scope, so read it off the rendered `data-state-id` rather than assuming the bare name. A character XML 1.0 forbids in a name becomes U+FFFD in its id, so read those off `data-state-id` too.
     * Merged on top of the node's computed style — only specified fields are overridden.
     */
    nodeOverrides?: Record<string, Partial<NodeStyle>>;

    /**
     * Per-edge style overrides. Merged on top of the edge's computed style — only
     * specified fields are overridden. Used by the execution overlay to highlight
     * taken transitions and dim untaken ones.
     *
     * Two key shapes are accepted:
     * - `GraphEdge.id` — `${from}->${to}#${type}#${ordinal}`, e.g. `Route->Work#choice#1`.
     *   Targets exactly one edge. Prefer this.
     * - `${from}->${to}` — legacy, broad-matches *every* edge between that pair. Kept
     *   for backwards compatibility; 2.0 keeps it too.
     *
     * When both match an edge, the qualified key is merged on top of the bare one.
     * `from` and `to` are node ids, so a state name holding a character XML 1.0 forbids
     * appears with U+FFFD in its place; read the key off the rendered `data-edge-id`.
     *
     * @example
     * ```typescript
     * {
     *     'Route->Work': { strokeWidth: 2 },            // both branches
     *     'Route->Work#choice#1': { stroke: '#d13212' }, // only the second rule
     * }
     * ```
     */
    edgeOverrides?: Record<string, EdgeStyleOverride>;

    /**
     * Extra annotation text rendered below a node's label, keyed by graph node id -
     * the state name for every state whose name is unique across the machine. For a nested state whose name repeats elsewhere in the machine the id is qualified by its scope, so read it off the rendered `data-state-id` rather than assuming the bare name. A character XML 1.0 forbids in a name becomes U+FFFD in its id, so read those off `data-state-id` too.
     * Used by the execution overlay to show per-state duration and retry counts.
     */
    nodeAnnotations?: Record<string, string>;
}

// Output Types

/** SVG diagram output */
export interface SvgOutput {
    /** Height of the diagram in pixels */
    height: number;

    /** Metadata about the generated diagram */
    metadata: {
        /** Number of edges (transitions) in the diagram */
        edgeCount: number;

        /** Number of state nodes in the diagram */
        nodeCount: number;
    };

    /** Complete SVG markup as a string */
    svg: string;

    /** Width of the diagram in pixels */
    width: number;
}

/** Self-contained interactive HTML diagram output. */
export interface HtmlOutput {
    /** Height of the diagram in pixels. */
    height: number;

    /** Complete, self-contained HTML document with an inline pan/zoom viewer. */
    html: string;

    /** Metadata about the generated diagram. */
    metadata: {
        /** Change summary, present when the document was rendered with a `diff` overlay. */
        diff?: DiffStateSummary;

        /** Number of edges (transitions) in the diagram. */
        edgeCount: number;

        /** Execution summary, present when the document was rendered with a `history` overlay. */
        execution?: ExecutionSummary;

        /** Number of state nodes in the diagram. */
        nodeCount: number;
    };

    /** Width of the diagram in pixels. */
    width: number;
}

/** Mermaid diagram code output */
export interface MermaidOutput {
    /** Mermaid state diagram syntax */
    code: string;

    /** Metadata about the generated diagram */
    metadata: {
        /** Number of transitions in the diagram */
        edgeCount: number;

        /** Number of states in the diagram */
        stateCount: number;
    };
}

/** Engine used to rasterize the SVG to PNG. `'resvg'` is the only engine. */
export type PngEngine = 'resvg';

/** Node-only PNG rasterization options (the `sfn-diagram/png` subpath). */
export interface PngExportOptions {
    /**
     * Rasterization engine: `resvg`, a native, browser-free renderer and the
     * only engine.
     * @default 'resvg'
     */
    engine?: PngEngine;

    /**
     * Directories to search for font files.
     */
    fontDirs?: string[];

    /**
     * Default font family for text that names none of its own, which is what
     * resvg's `defaultFontFamily` means.
     *
     * Note this does *not* restyle a generated diagram: `SvgRenderer` writes
     * `theme.fontFamily` onto every `<text>`, so an export is byte-identical
     * with and without this option. Set `theme.fontFamily` to change a
     * diagram's font; use this for a hand-authored SVG passed to
     * {@link PngExporter} that leaves `font-family` out. Naming a family the
     * resolved font is not does keep the system font scan on, so it is not free
     * even where it is invisible.
     */
    fontFamily?: string;

    /**
     * Explicit font files to load.
     */
    fontFiles?: string[];

    /**
     * Whether resvg should also parse every installed system font, which costs
     * ~250ms per export.
     *
     * Defaults to `false` only when a readable font *file* is known — an entry
     * of `fontFiles`, or a hit in the built-in per-platform probe table — and
     * `true` otherwise, including for `fontDirs`/`fontFamily` and
     * `SFN_DIAGRAM_PNG_FONT_DIRS`, since neither a directory nor a family name
     * proves a loadable font and resvg renders blank text without one. Three
     * more things keep it on: any family the resolved font is not, since one
     * file cannot satisfy another; text needing glyphs outside the ranges every
     * probed font covers - CJK, emoji, or the U+21BB in this package's own
     * retry-count label - which would otherwise render as tofu; and, for a font
     * supplied through `fontFiles`, anything beyond ASCII and the marks this
     * package emits, since a caller's font may be script-specific.
     *
     * Set it to `true` to keep resvg's own fallback for what that leaves: a
     * `font-weight="bold"` run renders at regular weight rather than being
     * synthesized, which no SVG this package generates asks for but a
     * hand-rolled one might. The
     * `SFN_DIAGRAM_PNG_LOAD_SYSTEM_FONTS` env var sets it for callers that
     * cannot pass options; an explicit value here, or the CLI's
     * `--load-system-fonts` / `--no-load-system-fonts`, wins over it. Setting it to `false` with no font
     * file or directory to load from throws rather than rendering blank text.
     */
    loadSystemFonts?: boolean;

    /**
     * Multiplier applied to the diagram's rendered size. Must be a positive
     * finite number; anything else throws. Also throws when the resulting
     * image would need more memory than the process can have (the machine's, or a
     * container's limit), since resvg would otherwise abort the process.
     * @default 1
     */
    scale?: number;
}

/** PNG image output */
export interface PngOutput {
    /** PNG image data as a Buffer */
    buffer: Buffer;

    /** Height of the image in pixels */
    height: number;

    /** Metadata about the generated image */
    metadata: {
        /** Image format (always 'png') */
        format: 'png';
    };

    /** Width of the image in pixels */
    width: number;
}

/** Any diagram-generation result: SVG, Mermaid, or PNG output. */
export type DiagramOutput = SvgOutput | MermaidOutput | PngOutput;

// Function Parameter Types (object-based API)
/** Parameters for {@link SvgOutput}-producing `generateSvg`. */
export interface GenerateSvgParams extends DiagramOptions {
    /** ASL definition as object or JSON string */
    aslDefinition: AslDefinition | string;
    /**
     * Optional layout cache from `createLayoutCache`. When passed, a definition already
     * laid out under the same layout-affecting options reuses that layout instead of
     * re-running dagre - so switching to a theme with the same font size on an
     * unchanged definition skips the dominant cost. Omitted, nothing is cached.
     */
    cache?: LayoutCache;
}

/** Parameters for `generateMermaid`. */
export interface GenerateMermaidParams extends DiagramOptions {
    /** ASL definition as object or JSON string */
    aslDefinition: AslDefinition | string;
}

/**
 * A diff overlay for `generateHtml`: the earlier definition to compare `aslDefinition`
 * against. The document then shows the merged diagram with added states green,
 * modified states amber and removed states red, exactly as `generateDiff` draws it.
 */
export interface HtmlDiffOverlay {
    /** The old (base) ASL definition; `aslDefinition` is the new (head) one. */
    before: AslDefinition | string;
}

/** What a {@link RedactCallback} is being asked about. */
export interface RedactParams {
    /**
     * Which of the two inlined blobs the value came from: `'state'` for a state's raw
     * ASL in `#sfn-state-data`, `'payload'` for a run's input, output, failure cause or
     * error name on `#sfn-timeline-data`.
     */
    kind: 'payload' | 'state';
    /**
     * Where the value sits. For a state, the node id followed by the dotted path
     * within its ASL - `'ProcessOrder'` for the state itself, then
     * `'ProcessOrder.Parameters'`, `'ProcessOrder.Retry[0].MaxAttempts'`. For a
     * payload, `'<stateId>.'` and one of `input`, `output`, `cause` or `error`.
     *
     * For matching, not identity: the path is built by concatenation, so a key that
     * itself contains a dot or a bracket - `'Payload.$'`, which ASL uses constantly -
     * produces a path indistinguishable from one more level of nesting.
     */
    path: string;
    /**
     * The entry the value is inlined *under*, as the node id the renderer stamps as
     * `data-state-id`. Always present when the hook is called from a generator.
     *
     * Not always the state the value describes: a Parallel or Map container's own ASL
     * contains its children whole, so a nested state's ASL is offered twice - once
     * under its own scoped id, and again inside its container's entry under the
     * container's id. A hook that must catch every copy keys on `path` or on the
     * value, not on `stateId` alone.
     */
    stateId?: string;
    /**
     * The value as it would otherwise be inlined: any JSON value for a state, the
     * payload text (already capped) for a payload.
     */
    value: unknown;
}

/**
 * Decide what a generated document inlines for one value.
 *
 * Return `params.value` to keep it - which is also what lets the walk descend into it
 * - any other value to inline that instead, or `undefined` to redact, which inlines
 * `'[redacted]'` in its place. Runs at generate time, on the server, so it may do
 * whatever a synchronous function can.
 *
 * Governs the two data blobs only. State names, choice conditions and variable
 * annotations are drawn into the SVG itself, so they are not offered here: redacting
 * them would change the diagram rather than the data travelling beside it.
 *
 * @example
 * ```typescript
 * // Drop every Parameters block, and every execution payload.
 * const redact: RedactCallback = ({ kind, path, value }) =>
 *     kind === 'payload' || path.endsWith('.Parameters') ? undefined : value;
 * ```
 */
export type RedactCallback = (params: RedactParams) => unknown;

/** Parameters for `generateHtml`. */
export interface GenerateHtmlParams extends DiagramOptions {
    /** ASL definition as object or JSON string. */
    aslDefinition: AslDefinition | string;
    /**
     * Optional layout cache from `createLayoutCache`. When passed, a definition already
     * laid out under the same layout-affecting options reuses that layout instead of
     * re-running dagre - so switching to a theme with the same font size on an
     * unchanged definition skips the dominant cost. Omitted, nothing is cached.
     */
    cache?: LayoutCache;
    /**
     * Render as a diff against an earlier definition. Composes with `history`: a state
     * that ran takes its execution colour, one the execution never reached keeps its
     * diff colour, and a changed state that ran carries its diff status in its
     * annotation (`modified · 1.2s`).
     */
    diff?: HtmlDiffOverlay;
    /**
     * Execution history to overlay (events array, GetExecutionHistory response, or
     * JSON string): states coloured by outcome, the taken path emphasized, per-state
     * duration and retry annotations — what `generateExecutionHtml` produces. A
     * collapsed container's placeholder takes the status rolled up from the states
     * it hides and a `3/4 succeeded` summary.
     */
    history?: ExecutionHistoryInput;
    /**
     * Embed each run's input, output and failure cause so the detail panel can show
     * them per attempt. Requires `history`, and each payload is cut to 4096 characters
     * with a visible truncation notice.
     *
     * Off by default, deliberately: a history's payloads are the most sensitive content
     * it carries — request bodies, tokens, ARNs, anything a Task was handed — and the
     * default document is something people paste into an issue or a chat. Turning this
     * on means the payloads travel with the file.
     */
    includeExecutionPayloads?: boolean;
    /**
     * Content-Security-Policy nonce to stamp on every embedded `<style>`/`<script>`
     * tag, so the document runs under a host with a strict `script-src 'nonce-…'`
     * policy (e.g. a VS Code webview). Must match `/^[A-Za-z0-9+/=_-]+$/` or an
     * error is thrown. Omit for a document with no nonce attributes at all - the
     * default, byte-identical to output produced before nonce support existed.
     */
    nonce?: string;
    /**
     * Decide what the document inlines beyond the drawn diagram: the raw ASL in
     * `#sfn-state-data`, and the text each execution run carries. Called once per
     * state, then once per field at every depth, and once per payload; return the
     * value to keep it, another value to substitute, or `undefined` to inline
     * `'[redacted]'`. A run's input, output and cause are only reached when
     * `includeExecutionPayloads` is on; its error name is inlined either way, so it is
     * always offered.
     *
     * Without it nothing is redacted - the raw ASL is inlined whole, as it always has
     * been. See {@link RedactCallback}.
     */
    redact?: RedactCallback;
}

/** Parameters for `generateViewerUpdate`. */
export interface GenerateViewerUpdateParams extends DiagramOptions {
    /** ASL definition as object or JSON string. */
    aslDefinition: AslDefinition | string;
    /**
     * Optional layout cache from `createLayoutCache`. When passed, a definition already
     * laid out under the same layout-affecting options reuses that layout instead of
     * re-running dagre - so switching to a theme with the same font size on an
     * unchanged definition skips the dominant cost. Omitted, nothing is cached.
     */
    cache?: LayoutCache;
    /**
     * Render for per-container collapse: one view with collapse controls plus a
     * `relayoutModel`, instead of the expanded and fully-collapsed views the toggle
     * swaps between. Only for a viewer whose document `generateHtml` produced for a
     * diagram with a container, since that is what ships the relayout bundle the
     * model needs; the viewer strips the controls otherwise.
     * @default false
     */
    relayout?: boolean;
    /**
     * Decide what the document inlines beyond the drawn diagram: the raw ASL in
     * `#sfn-state-data`, and the text each execution run carries. Called once per
     * state, then once per field at every depth, and once per payload; return the
     * value to keep it, another value to substitute, or `undefined` to inline
     * `'[redacted]'`. A run's input, output and cause are only reached when
     * `includeExecutionPayloads` is on; its error name is inlined either way, so it is
     * always offered.
     *
     * Without it nothing is redacted - the raw ASL is inlined whole, as it always has
     * been. See {@link RedactCallback}.
     */
    redact?: RedactCallback;
}

/**
 * Diagram content a running interactive viewer can swap in, without rebuilding the
 * surrounding document. Produced by `generateViewerUpdate`. Hand it to the viewer
 * whole; its fields mirror what the viewer's content swap reads.
 */
export interface ViewerUpdate {
    /** Markup for the viewer's `data-sfn="content"` node. */
    contentHtml: string;

    /** Viewer-facing detail for each edge, keyed by edge id. */
    edgeData: Record<string, ViewerEdge>;

    /** Whether `contentHtml` embeds a second, collapsed view behind a toggle. */
    hasCollapsedView: boolean;

    /**
     * Mermaid source for the same diagram, for the viewer toolbar's copy button. Pass
     * it to the viewer alongside `contentHtml`, or the button would go on handing out
     * the Mermaid of the diagram that was just replaced.
     *
     * `generateViewerUpdate` always sets it. Optional only so that adding it could not
     * break anyone who *builds* a `ViewerUpdate` themselves - an adapter or a test
     * double - since release-please ships this as a MINOR and a type-level break there
     * would look like an ordinary upgrade.
     */
    mermaid?: string;

    /** Metadata about the rendered diagram (the expanded view's, when both are shipped). */
    metadata: SvgOutput['metadata'];

    /**
     * The model for per-container collapse, present when rendered with
     * `relayout: true` and the diagram has something to collapse. Opaque: pass it
     * through unchanged alongside `contentHtml`, including across `postMessage` or
     * JSON. Its contents are a viewer internal that can change in any release (see
     * the compatibility policy).
     */
    relayoutModel?: unknown;

    /** Raw ASL for each state, keyed by state name. */
    stateData: Record<string, AslState>;
}

/** Parameters for the format-dispatching `generateDiagram`. */
export interface GenerateDiagramParams extends DiagramOptions {
    /** ASL definition as object or JSON string */
    aslDefinition: AslDefinition | string;
    /**
     * Optional layout cache from `createLayoutCache`. Skips re-running dagre for a definition
     * already laid out under the same layout-affecting options. Ignored for `mermaid` output,
     * which does no layout. Omitted, nothing is cached.
     */
    cache?: LayoutCache;
}

/** Constructor options for `SfnDiagramGenerator`. */
export interface SfnDiagramGeneratorOptions extends DiagramOptions {
    /**
     * Optional layout cache from `createLayoutCache`, shared by every SVG render this
     * generator makes. Omitted, the generator caches nothing.
     */
    cache?: LayoutCache;
}

/** Parameters for `exportPng` (from the `sfn-diagram/png` subpath). */
export interface ExportPngParams extends DiagramOptions, PngExportOptions {
    /** ASL definition as object or JSON string */
    aslDefinition: AslDefinition | string;
    /**
     * Optional layout cache from `createLayoutCache`. Skips re-running dagre for a definition
     * already laid out under the same layout-affecting options. Ignored for `mermaid` output,
     * which does no layout. Omitted, nothing is cached.
     */
    cache?: LayoutCache;
}

/** Constructor options for {@link PngExporter}. */
export type PngExporterOptions = DiagramOptions & PngExportOptions;

/** Parameters for the `readFile` callback of `extractAslFromTemplate`. */
export interface ReadFileParams {
    /**
     * A path relative to the template's directory, as the template writes it (a SAM
     * `DefinitionUri` such as `statemachine/order.asl.json`) or as CDK names it
     * (`Stack.assets.json`, then the asset's `source.path`). For a nested stack template,
     * CDK's paths start with `manifest.json`, then each stack's `<stack>.assets.json` until
     * one lists the template. Resolve it against the directory the template was read from.
     */
    path: string;
}

/** Parameters for `extractAslFromTemplate` (from the `sfn-diagram/cfn` subpath). */
export interface ExtractAslFromTemplateParams {
    /** Input format. 'auto' (default) sniffs JSON vs YAML. */
    format?: 'auto' | 'json' | 'yaml';
    /**
     * Reads a file the template points at, for a SAM `DefinitionUri` that is a local path.
     * Synchronous: return the file's text (for example with `readFileSync`), or throw to
     * report it unreadable; the thrown message is appended to the error, so name the path
     * in it, never the contents. Omitted, a `DefinitionUri` is reported instead of read,
     * which is what browsers and edge runtimes get. A CDK `DefinitionS3Location` is read
     * from the cloud assembly too, when `templateFileName` names a `<stack>.template.json`
     * or a `*.nested.template.json` and the `Key` has CDK's asset-hash shape: `readFile` is
     * asked for `<stack>.assets.json`, then for the asset file it lists. For a nested stack
     * template it is first asked for `manifest.json`, then for each stack's asset manifest
     * until one lists the template. `s3://` URIs, S3Location objects and any other
     * `DefinitionS3Location` are never read, and a value starting with two slashes or
     * backslashes (a network or device path) is refused before `readFile` is called.
     */
    readFile?: (params: ReadFileParams) => string;
    /**
     * State machine to extract when the template has more than one: its logical id, or for a CDK
     * template its construct path, either the full `aws:cdk:path` (`OrdersStack/OrderWorkflow`),
     * the path relative to the stack (`OrderWorkflow`, `Orders/Workflow`) or a trailing part of
     * it. An exact logical id wins; a value that matches more than one state machine throws.
     */
    resourceId?: string;
    /** Raw template string (JSON or YAML) or an already-parsed template object. */
    template: string | Record<string, unknown>;
    /**
     * The template's file name as `cdk synth` wrote it (`OrdersStack.template.json`); a
     * path works too, only its last segment is used. With `readFile`, a CDK
     * `DefinitionBody.fromFile` definition is read from the `<stack>.assets.json` beside
     * the template. For a `*.nested.template.json`, the asset manifest of the stack that
     * holds it is found through the cloud assembly `manifest.json` beside it.
     */
    templateFileName?: string;
}

/** Parameters for `extractAslFromTerraform` (from the `sfn-diagram/terraform` subpath). */
export interface ExtractAslFromTerraformParams {
    /**
     * Raw Terraform configuration: HCL (`.tf`) text, `.tf.json` text, or an already-parsed
     * `.tf.json` object.
     */
    config: string | Record<string, unknown>;
    /** Input format. 'auto' (default) treats text starting with `{` as `.tf.json` and anything else as HCL. */
    format?: 'auto' | 'hcl' | 'json';
    /**
     * Name of the `aws_sfn_state_machine` resource to extract when the configuration has more
     * than one: the bare name (`orders`) or the address (`aws_sfn_state_machine.orders`).
     */
    resourceId?: string;
}

/** Result of extracting an ASL definition from a CloudFormation/SAM template or Terraform configuration. */
export interface ExtractAslResult {
    /** The recovered ASL definition, ready for generateSvg/generateMermaid/etc. */
    aslDefinition: AslDefinition;
    /**
     * The CloudFormation logical id (even when `resourceId` was a CDK construct path), or the
     * Terraform resource name, of the state machine that was extracted.
     */
    resourceId: string;
    /** Non-fatal notes (e.g. unresolved intrinsics replaced with placeholders). */
    warnings: string[];
}

/** Parameters for `generateFromAwsResponse`, which accepts a raw AWS SDK response. */
export interface GenerateFromAwsParams extends DiagramOptions {
    /**
     * Optional layout cache from `createLayoutCache`, forwarded to `generateDiagram`. Ignored
     * for `mermaid` output. Omitted, nothing is cached.
     */
    cache?: LayoutCache;
    /** A `DescribeStateMachine` response, e.g. the SDK's `DescribeStateMachineCommandOutput` */
    response: StateMachineDescription;
}

/**
 * A `DescribeStateMachine` response. Declared structurally rather than as the
 * SDK's `DescribeStateMachineCommandOutput`, so the core declarations don't
 * import the optional `@aws-sdk/client-sfn` peer; an SDK response is assignable
 * as is. Every SDK field is declared so an object literal written against the
 * SDK type still type-checks. Only `definition` is read.
 */
export interface StateMachineDescription {
    $metadata?: unknown;
    creationDate?: unknown;
    /** The ASL definition as a JSON string; the only field read */
    definition?: string | undefined;
    description?: unknown;
    encryptionConfiguration?: unknown;
    label?: unknown;
    loggingConfiguration?: unknown;
    name?: unknown;
    revisionId?: unknown;
    roleArn?: unknown;
    stateMachineArn?: unknown;
    status?: unknown;
    tracingConfiguration?: unknown;
    type?: unknown;
    variableReferences?: unknown;
}

/** Per-category state names of a diff, as every diff output reports them. */
export interface DiffStateSummary {
    /** State names present in `after` but not `before` */
    added: string[];

    /** State names modified between `before` and `after` */
    modified: string[];

    /** State names present in `before` but not `after` */
    removed: string[];

    /** State names that did not change */
    unchanged: string[];
}

/** Diff diagram output */
export interface DiffOutput {
    /** Height of the diagram in pixels */
    height: number;

    /** Change summary metadata */
    metadata: {
        /** State names present in `after` but not `before` */
        added: string[];

        /** Number of edges in the rendered diagram */
        edgeCount: number;

        /** State names modified between `before` and `after` */
        modified: string[];

        /** Number of nodes in the rendered diagram */
        nodeCount: number;

        /** State names present in `before` but not `after` */
        removed: string[];

        /** State names that did not change */
        unchanged: string[];
    };

    /** Complete SVG markup as a string */
    svg: string;

    /** Width of the diagram in pixels */
    width: number;
}

/** Parameters for `generateDiff`, comparing two ASL definitions into an SVG diff. */
export interface GenerateDiffParams extends DiagramOptions {
    /** The new (head) ASL definition */
    after: AslDefinition | string;

    /** The old (base) ASL definition */
    before: AslDefinition | string;

    /**
     * Optional layout cache from `createLayoutCache`. When passed, a definition already
     * laid out under the same layout-affecting options reuses that layout instead of
     * re-running dagre. The diff's colours are not part of the key, so a re-render of
     * the same pair hits. Omitted, nothing is cached.
     */
    cache?: LayoutCache;
}

/** Mermaid diff output with added/modified/removed states highlighted */
export interface MermaidDiffOutput {
    /** Mermaid state diagram syntax with diff highlighting classes */
    code: string;

    /** Change summary metadata */
    metadata: {
        /** State names present in `after` but not `before` */
        added: string[];

        /** Number of transitions in the diagram */
        edgeCount: number;

        /** State names modified between `before` and `after` */
        modified: string[];

        /** State names present in `before` but not `after` */
        removed: string[];

        /** Number of states in the diagram */
        stateCount: number;

        /** State names that did not change */
        unchanged: string[];
    };
}

/**
 * Parameters for `generateMermaidDiff`, comparing two ASL definitions into a Mermaid diff.
 *
 * Takes the diagram options plain `generateMermaid` honours: `catchHandling`,
 * `catchLabelStyle`, `collapse`, `customColors`, `includeComments`, `layout`,
 * `showVariables` and `theme`. The rest of `DiagramOptions` has no meaning in Mermaid
 * output. A state the diff marks added, modified or removed keeps its diff class, so
 * `customColors` shows only on unchanged states.
 */
export interface GenerateMermaidDiffParams extends Pick<
    DiagramOptions,
    | 'catchHandling'
    | 'catchLabelStyle'
    | 'collapse'
    | 'customColors'
    | 'includeComments'
    | 'layout'
    | 'showVariables'
    | 'theme'
> {
    /** The new (head) ASL definition */
    after: AslDefinition | string;

    /** The old (base) ASL definition */
    before: AslDefinition | string;
}

// Execution Overlay Types

/**
 * Outcome of a single state within an execution.
 * - `aborted`    — entered, but abandoned before it finished: another branch's or
 *                  iteration's failure stopped it, AWS aborted its container, or the
 *                  execution was stopped
 * - `succeeded`  — entered and completed normally (possibly after retries)
 * - `failed`     — errored terminally, or a Fail state that was reached
 * - `caught`     — errored but a Catch handled it and the run continued
 * - `running`    — entered but not yet exited (in-progress execution)
 * - `notReached` — never entered by this execution
 */
export type ExecutionStateStatus =
    | 'aborted'
    | 'caught'
    | 'failed'
    | 'notReached'
    | 'running'
    | 'succeeded';

/** Per-state result derived from an execution's event history. */
export interface ExecutionStateResult {
    /** Number of attempts (1 + retries, and one more for each redrive that resumed the state); always ≥ 1 for states that were entered */
    attempts: number;
    /** Total time spent in the state in milliseconds (summed across re-entries) */
    durationMs?: number;
    /** Error name associated with a failed, caught or aborted state */
    error?: string;
    /** Outcome of the state */
    status: ExecutionStateStatus;
}

/** Overall terminal status of an execution. */
export type ExecutionStatus =
    | 'aborted'
    | 'failed'
    | 'running'
    | 'succeeded'
    | 'timedOut';

/** A transition (edge) the execution actually followed. */
export interface TakenEdge {
    from: string;
    to: string;
}

/**
 * Outcome of one timeline entry — one run of one state.
 *
 * Unlike {@link ExecutionStateStatus} there is no `notReached`: an entry exists only
 * because the execution entered the state. `running` means the entry never closed,
 * which on a finished execution only happens to a state the run was still inside.
 */
export type TimelineEntryStatus = 'aborted' | 'caught' | 'failed' | 'running' | 'succeeded';

/**
 * One captured execution payload — a state's input, its output, or a failure's cause.
 *
 * Truncated rather than embedded whole: these are the largest and the most sensitive
 * content a history carries, and one oversized Map input would otherwise dominate a
 * document. `truncatedFrom` is the original's length, so a reader can tell how much of
 * it they are looking at.
 */
export interface TimelinePayload {
    /** The payload, cut to the embedding cap. */
    text: string;
    /** Length of the original in characters; present only when `text` is a prefix of it. */
    truncatedFrom?: number;
}

/**
 * One ordered run of one state: a single attempt, a single Map iteration, a single
 * pass through a Parallel branch. Retries and re-entries are separate entries rather
 * than being summed the way {@link ExecutionStateResult} sums them.
 */
export interface TimelineEntry {
    /** 1-based attempt number within this entry of the state; a `Retry` increments it, and so does a redrive that resumes the state. */
    attempt: number;
    /** Branches this Parallel started, from the history. Absent for any other state. */
    branchCount?: number;
    /** The failure's `cause`, when payloads were captured and this run failed. */
    cause?: TimelinePayload;
    /** Epoch ms the state was entered, or the attempt began. */
    enteredMs: number;
    /** Error name for a `failed` or `caught` entry, when the history records one. */
    error?: string;
    /** Epoch ms the entry ended; absent while it is still open. */
    exitedMs?: number;
    /** Node id of the state this entry was transitioned from, when the history records one. */
    fromNodeId?: string;
    /** The state's input, when payloads were captured and the history recorded one. */
    input?: TimelinePayload;
    /** Iterations this Map started, from the history. Absent for any other state. */
    iterationCount?: number;
    /** Graph node id, matching the renderer's `data-state-id`. */
    nodeId: string;
    /** The state's output, when payloads were captured and this run exited normally. */
    output?: TimelinePayload;
    /** ASL state name, as the history records it. */
    stateName: string;
    /** How this run of the state ended. */
    status: TimelineEntryStatus;
}

/**
 * An execution replayed as an ordered list of state runs, produced by
 * {@link buildExecutionTimeline}. The foundation for a scrubber, a Gantt view, or a
 * "what ran when" report.
 */
export interface ExecutionTimeline {
    /** Epoch ms of the last event in the history. */
    endMs: number;
    /** Every run of every state, in the order the execution entered them. */
    entries: TimelineEntry[];
    /** Epoch ms of the first event in the history. */
    startMs: number;
    /** Overall execution status. */
    status: ExecutionStatus;
}

/**
 * The computed execution model produced by {@link parseExecutionHistory}.
 * A pure, render-agnostic summary that any surface can consume.
 */
export interface ExecutionOverlay {
    /** Overall execution status */
    executionStatus: ExecutionStatus;
    /** Name of the state the execution started at, if determinable */
    startState?: string;
    /** Per-state results keyed by state name */
    states: Record<string, ExecutionStateResult>;
    /** Transitions the execution followed, deduplicated */
    takenEdges: TakenEdge[];
}

/**
 * The details every failure event carries. sfn-diagram reads only `error` and
 * `cause`; the rest are declared so an SDK-shaped object literal passes the
 * excess-property check.
 */
export interface ExecutionFailureDetails {
    /** A more detailed explanation of the failure */
    cause?: string | undefined;
    /** The error code of the failure */
    error?: string | undefined;
    /** Carried by `EvaluationFailed` only */
    location?: unknown;
    /** Carried by the `Task*` failure events only */
    resource?: unknown;
    /** Carried by the `Task*` failure events only */
    resourceType?: unknown;
    /** Carried by `EvaluationFailed` only */
    state?: unknown;
}

/**
 * One event as `GetExecutionHistory` returns it. Declared structurally rather
 * than as the SDK's `HistoryEvent`, so the core declarations don't import the
 * optional `@aws-sdk/client-sfn` peer; an SDK `HistoryEvent` is assignable as
 * is. Every SDK field is declared so an object literal written against the SDK
 * type still type-checks. Only the fields sfn-diagram reads are typed
 * precisely; the rest are `unknown`.
 */
export interface ExecutionHistoryEvent {
    /** Failure details of an `ActivityFailed` event */
    activityFailedEventDetails?: ExecutionFailureDetails | undefined;
    activityScheduledEventDetails?: unknown;
    /** Failure details of an `ActivityScheduleFailed` event */
    activityScheduleFailedEventDetails?: ExecutionFailureDetails | undefined;
    activityStartedEventDetails?: unknown;
    activitySucceededEventDetails?: unknown;
    /** Failure details of an `ActivityTimedOut` event */
    activityTimedOutEventDetails?: ExecutionFailureDetails | undefined;
    /** Failure details of an `EvaluationFailed` event */
    evaluationFailedEventDetails?: ExecutionFailureDetails | undefined;
    /** Failure details of an `ExecutionAborted` event */
    executionAbortedEventDetails?: ExecutionFailureDetails | undefined;
    /** Failure details of an `ExecutionFailed` event */
    executionFailedEventDetails?: ExecutionFailureDetails | undefined;
    executionRedrivenEventDetails?: unknown;
    executionStartedEventDetails?: unknown;
    executionSucceededEventDetails?: unknown;
    /** Failure details of an `ExecutionTimedOut` event */
    executionTimedOutEventDetails?: ExecutionFailureDetails | undefined;
    /** The event's id, in the order events occurred */
    id?: number | undefined;
    /** Failure details of a `LambdaFunctionFailed` event */
    lambdaFunctionFailedEventDetails?: ExecutionFailureDetails | undefined;
    lambdaFunctionScheduledEventDetails?: unknown;
    /** Failure details of a `LambdaFunctionScheduleFailed` event */
    lambdaFunctionScheduleFailedEventDetails?:
        | ExecutionFailureDetails
        | undefined;
    /** Failure details of a `LambdaFunctionStartFailed` event */
    lambdaFunctionStartFailedEventDetails?: ExecutionFailureDetails | undefined;
    lambdaFunctionSucceededEventDetails?: unknown;
    /** Failure details of a `LambdaFunctionTimedOut` event */
    lambdaFunctionTimedOutEventDetails?: ExecutionFailureDetails | undefined;
    mapIterationAbortedEventDetails?: unknown;
    mapIterationFailedEventDetails?: unknown;
    mapIterationStartedEventDetails?: unknown;
    mapIterationSucceededEventDetails?: unknown;
    /** Failure details of a `MapRunFailed` event */
    mapRunFailedEventDetails?: ExecutionFailureDetails | undefined;
    mapRunRedrivenEventDetails?: unknown;
    mapRunStartedEventDetails?: unknown;
    mapStateStartedEventDetails?: unknown;
    /** The id of the previous event */
    previousEventId?: number | undefined;
    /** Details of a `*StateEntered` event */
    stateEnteredEventDetails?:
        | {
              /** The state's input, as a JSON string */
              input?: string | undefined;
              inputDetails?: unknown;
              /** The state's name */
              name?: string | undefined;
          }
        | undefined;
    /** Details of a `*StateExited` event */
    stateExitedEventDetails?:
        | {
              assignedVariables?: unknown;
              assignedVariablesDetails?: unknown;
              /** The state's name */
              name?: string | undefined;
              /** The state's output, as a JSON string */
              output?: string | undefined;
              outputDetails?: unknown;
          }
        | undefined;
    /** Failure details of a `TaskFailed` event */
    taskFailedEventDetails?: ExecutionFailureDetails | undefined;
    taskScheduledEventDetails?: unknown;
    taskStartedEventDetails?: unknown;
    /** Failure details of a `TaskStartFailed` event */
    taskStartFailedEventDetails?: ExecutionFailureDetails | undefined;
    /** Failure details of a `TaskSubmitFailed` event */
    taskSubmitFailedEventDetails?: ExecutionFailureDetails | undefined;
    taskSubmittedEventDetails?: unknown;
    taskSucceededEventDetails?: unknown;
    /** Failure details of a `TaskTimedOut` event */
    taskTimedOutEventDetails?: ExecutionFailureDetails | undefined;
    /** When the event occurred; a JSON history carries an ISO string */
    timestamp?: Date | number | string | undefined;
    /** The event type, e.g. `TaskStateEntered` */
    type?: string | undefined;
}

/**
 * A `GetExecutionHistory` response, or one page of it. The SDK's
 * `GetExecutionHistoryCommandOutput` is assignable as is.
 */
export interface ExecutionHistoryPage {
    $metadata?: unknown;
    /** The page's events. Required, as in the SDK, so an object without it is not taken for a page */
    events: ExecutionHistoryEvent[] | undefined;
    /** Token for the next page, if any */
    nextToken?: string | undefined;
}

/**
 * Accepted forms of execution history input:
 * an events array, a raw GetExecutionHistory response, or a JSON string of either.
 */
export type ExecutionHistoryInput =
    | ExecutionHistoryEvent[]
    | ExecutionHistoryPage
    | string;

/** Parameters for `generateExecution`, overlaying an execution's outcome onto an SVG diagram. */
export interface GenerateExecutionParams extends DiagramOptions {
    /** ASL definition as object or JSON string */
    aslDefinition: AslDefinition | string;
    /**
     * Optional layout cache from `createLayoutCache`. When passed, a definition already
     * laid out under the same layout-affecting options reuses that layout instead of
     * re-running dagre. The overlay's colours are not part of the key, so re-rendering
     * the same definition with new statuses hits as long as no annotation changed.
     * Annotations are keyed by their text, so a state completing or retrying, or a
     * collapsed container's `3/4 succeeded` summary moving on, misses even though the
     * geometry is the same; each miss stores another layout up to the cache's
     * `maxEntries`. Omitted, nothing is cached.
     */
    cache?: LayoutCache;
    /** Execution history (events array, GetExecutionHistory response, or JSON string) */
    history: ExecutionHistoryInput;
}

/**
 * Parameters for `generateMermaidExecution`, overlaying an execution's outcome onto a Mermaid diagram.
 *
 * Takes the diagram options plain `generateMermaid` honours: `catchHandling`,
 * `catchLabelStyle`, `collapse`, `customColors`, `includeComments`, `layout`,
 * `showVariables` and `theme`. The rest of `DiagramOptions` has no meaning in Mermaid
 * output. Every state takes its run-status class, so `customColors` changes the emitted
 * state-type `classDef`s but colours no state, as in the SVG overlay.
 */
export interface GenerateMermaidExecutionParams extends Pick<
    DiagramOptions,
    | 'catchHandling'
    | 'catchLabelStyle'
    | 'collapse'
    | 'customColors'
    | 'includeComments'
    | 'layout'
    | 'showVariables'
    | 'theme'
> {
    /** ASL definition as object or JSON string */
    aslDefinition: AslDefinition | string;
    /** Execution history (events array, GetExecutionHistory response, or JSON string) */
    history: ExecutionHistoryInput;
}

/** Status summary shared by execution overlay outputs. */
export interface ExecutionMetadataSummary {
    /** State names whose run was abandoned before it finished */
    aborted: string[];
    /** State names that were caught */
    caught: string[];
    /** State names that failed */
    failed: string[];
    /** State names never reached */
    notReached: string[];
    /** State names still running */
    running: string[];
    /** State names that succeeded */
    succeeded: string[];
    /** Number of transitions the execution followed */
    takenEdgeCount: number;
}

/** Per-status state names plus the overall outcome, as every execution output reports them. */
export interface ExecutionSummary extends ExecutionMetadataSummary {
    /** Overall execution status */
    executionStatus: ExecutionStatus;
    /** The same run as an ordered list of state runs, for a scrubber or a Gantt view */
    timeline: ExecutionTimeline;
}

/** SVG execution overlay output. */
export interface ExecutionOutput {
    /** Height of the diagram in pixels */
    height: number;
    /** Execution summary metadata */
    metadata: ExecutionSummary & {
        /** Number of edges in the rendered diagram */
        edgeCount: number;
        /** Number of nodes in the rendered diagram */
        nodeCount: number;
    };
    /** Complete SVG markup as a string */
    svg: string;
    /** Width of the diagram in pixels */
    width: number;
}

/** Parameters for `generateExecutionHtml`/`generateExecutionHtmlAsync`. */
export interface GenerateExecutionHtmlParams extends GenerateExecutionParams {
    /**
     * Embed each run's input, output and failure cause for the detail panel, each cut
     * to 4096 characters. Off by default — see
     * {@link GenerateHtmlParams.includeExecutionPayloads}.
     */
    includeExecutionPayloads?: boolean;
    /**
     * Content-Security-Policy nonce to stamp on every embedded `<style>`/`<script>`
     * tag, so the document runs under a host with a strict `script-src 'nonce-…'`
     * policy (e.g. a VS Code webview). Must match `/^[A-Za-z0-9+/=_-]+$/` or an
     * error is thrown. Omit for a document with no nonce attributes at all.
     */
    nonce?: string;
    /**
     * Decide what the document inlines beyond the drawn diagram: the raw ASL in
     * `#sfn-state-data`, and the text each execution run carries. Called once per
     * state, then once per field at every depth, and once per payload; return the
     * value to keep it, another value to substitute, or `undefined` to inline
     * `'[redacted]'`. A run's input, output and cause are only reached when
     * `includeExecutionPayloads` is on; its error name is inlined either way, so it is
     * always offered.
     *
     * Without it nothing is redacted - the raw ASL is inlined whole, as it always has
     * been. See {@link RedactCallback}.
     */
    redact?: RedactCallback;
}

/** Self-contained interactive HTML execution overlay output. */
export interface ExecutionHtmlOutput {
    /** Height of the diagram in pixels. */
    height: number;
    /** Complete, self-contained HTML document with an inline pan/zoom viewer. */
    html: string;
    /** Execution summary metadata. */
    metadata: ExecutionOutput['metadata'];
    /** Width of the diagram in pixels. */
    width: number;
}

/** Mermaid execution overlay output. */
export interface MermaidExecutionOutput {
    /** Mermaid state diagram syntax with execution highlighting */
    code: string;
    /** Execution summary metadata */
    metadata: ExecutionSummary & {
        /** Number of transitions in the diagram */
        edgeCount: number;
        /** Number of states in the diagram */
        stateCount: number;
    };
}
