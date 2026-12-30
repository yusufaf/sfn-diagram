import type { AslDefinition, AslState, LintDiagnostic, QueryLanguage } from './types';
import { escapePointerToken, parseAslSource, runValidation } from './AslParser';
import type { ScopeContext, StateContext } from './AslParser';
import { resolveQueryLanguage } from './utils/jsonata';

/** Parameters for {@link lintAsl}. */
export interface LintAslParams {
    /** The ASL definition to lint, as an object or a JSON string. */
    definition: AslDefinition | string;
}

/** State types that accept `Retry` and `Catch`. */
const RETRY_CATCH_TYPES: ReadonlySet<string> = new Set(['Map', 'Parallel', 'Task']);

/** State types that take neither `Next` nor `End`: Choice transitions through its rules, Succeed and Fail are terminal. */
const TRANSITIONLESS_TYPES: ReadonlySet<string> = new Set(['Choice', 'Fail', 'Succeed']);

/** Wait fields that set the duration; exactly one must be present. */
const WAIT_DURATION_FIELDS = ['Seconds', 'SecondsPath', 'Timestamp', 'TimestampPath'] as const;

/** Fail fields that are mutually exclusive, as [literal, path] pairs. */
const FAIL_EXCLUSIVE_FIELDS = [
    ['Error', 'ErrorPath'],
    ['Cause', 'CausePath'],
] as const;

/** Retry fields that hold a number; a substituted template may deliver it as a string. */
const RETRY_NUMBER_FIELDS = ['BackoffRate', 'IntervalSeconds', 'MaxAttempts', 'MaxDelaySeconds'] as const;

/** Step Functions' limit on a state name, in Unicode code points. */
const MAX_STATE_NAME_LENGTH = 80;

/** Top-level state fields that only exist in JSONPath mode. */
const JSONPATH_ONLY_FIELDS = [
    'CausePath',
    'ErrorPath',
    'HeartbeatSecondsPath',
    'InputPath',
    'ItemsPath',
    'MaxConcurrencyPath',
    'OutputPath',
    'Parameters',
    'ResultPath',
    'ResultSelector',
    'SecondsPath',
    'TimeoutSecondsPath',
    'TimestampPath',
    'ToleratedFailureCountPath',
    'ToleratedFailurePercentagePath',
] as const;

/** Top-level state fields that only exist in JSONata mode. */
const JSONATA_ONLY_FIELDS = ['Arguments', 'Items', 'Output'] as const;

/** Choice-rule fields that only exist in one mode. */
const RULE_FIELDS: Record<QueryLanguage, readonly string[]> = {
    JSONPath: ['Variable', 'And', 'Or', 'Not'].concat(
        // Every JSONPath comparison operator: `StringEquals`, `NumericLessThanPath`, …
        ['String', 'Numeric', 'Boolean', 'Timestamp'].flatMap((kind) =>
            ['Equals', 'LessThan', 'GreaterThan', 'LessThanEquals', 'GreaterThanEquals', 'Matches'].flatMap(
                (operator) => [`${kind}${operator}`, `${kind}${operator}Path`],
            ),
        ),
        ['IsPresent', 'IsNull', 'IsNumeric', 'IsString', 'IsBoolean', 'IsTimestamp'],
    ),
    JSONata: ['Condition'],
};

/** Every transition target a state can reach directly, for the reachability walk. */
function transitionTargets(state: Record<string, unknown>): string[] {
    const targets: string[] = [];
    if (typeof state.Next === 'string') targets.push(state.Next);
    if (typeof state.Default === 'string') targets.push(state.Default);
    for (const field of ['Choices', 'Catch'] as const) {
        const entries = state[field];
        if (!Array.isArray(entries)) continue;
        for (const entry of entries as unknown[]) {
            if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).Next === 'string') {
                targets.push((entry as Record<string, unknown>).Next as string);
            }
        }
    }
    return targets;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value !== '';

/**
 * Whether a value holds a placeholder that is filled in before Step Functions sees it:
 * `${…}` from a template or Terraform, or the `<Ref:Id>` / `<Res.Attr>` that stands in
 * for a CloudFormation intrinsic. The real value, and so its type, is unknown.
 */
const isPlaceholder = (value: unknown): boolean => typeof value === 'string' && /\$\{|<[^<>]+>/.test(value);

/** Parameters for {@link findRetryCatchFaults}. */
interface FindRetryCatchFaultsParams {
    /** The `Retry` or `Catch` array of one state. */
    entries: unknown[];
    /** Which of the two it is. */
    field: 'Catch' | 'Retry';
}

/** A mistyped field in one `Retry` or `Catch` entry. */
interface RetryCatchFault {
    /** Pointer of the fault, relative to the state. */
    path: string;
    /** What is wrong, starting with the entry, as in `Retry[0].MaxAttempts must be …`. */
    text: string;
}

/**
 * Mistyped fields that Step Functions rejects but that still render, because the label
 * falls back to a default. An entry that is not an object at all is an `invalid-field`.
 */
function findRetryCatchFaults(params: FindRetryCatchFaultsParams): RetryCatchFault[] {
    const { entries, field } = params;
    const faults: RetryCatchFault[] = [];

    for (const [index, entry] of entries.entries()) {
        if (!entry || typeof entry !== 'object') continue;
        const path = `/${field}/${index}`;
        const label = `${field}[${index}]`;
        if (Array.isArray(entry)) {
            faults.push({ path, text: `${label} must be an object, not an array` });
            continue;
        }

        const { ErrorEquals: errorEquals, ...rest } = entry as Record<string, unknown>;
        if (isPlaceholder(errorEquals)) {
            // May well be a list once it is filled in.
        } else if (!Array.isArray(errorEquals) || errorEquals.length === 0) {
            faults.push({
                path: errorEquals === undefined ? path : `${path}/ErrorEquals`,
                text: `${label}.ErrorEquals must be a non-empty array of error names`,
            });
        } else {
            for (const [nameIndex, name] of errorEquals.entries()) {
                if (isNonEmptyString(name)) continue;
                faults.push({
                    path: `${path}/ErrorEquals/${nameIndex}`,
                    text: `${label}.ErrorEquals[${nameIndex}] must be a non-empty string`,
                });
            }
        }
        if (field === 'Catch') continue;

        for (const numberField of RETRY_NUMBER_FIELDS) {
            const value = rest[numberField];
            if (value === undefined || typeof value === 'number' || isNonEmptyString(value)) continue;
            faults.push({ path: `${path}/${numberField}`, text: `${label}.${numberField} must be a number` });
        }
        const jitter = rest.JitterStrategy;
        if (jitter !== undefined && jitter !== 'FULL' && jitter !== 'NONE' && !isPlaceholder(jitter)) {
            faults.push({ path: `${path}/JitterStrategy`, text: `${label}.JitterStrategy must be "FULL" or "NONE"` });
        }
    }

    return faults;
}

/** Lint-only rules that look at one state. */
function lintState(context: StateContext, diagnostics: LintDiagnostic[]): void {
    const { machineQueryLanguage, pointer, scope, state, stateName } = context;
    const qualify = (text: string): string => (scope === '' ? text : `${scope}: ${text}`);
    const push = (diagnostic: LintDiagnostic): void => {
        diagnostics.push({ ...diagnostic, message: qualify(diagnostic.message) });
    };
    const stateType = state.Type as string;

    // Choice, Succeed and Fail get one `unsupported-transition` per field instead.
    if (
        state.End === true &&
        'Next' in state &&
        state.Next !== undefined &&
        !TRANSITIONLESS_TYPES.has(stateType)
    ) {
        push({
            code: 'end-with-next',
            message: `State "${stateName}" sets both "End: true" and "Next"`,
            path: `${pointer}/Next`,
            severity: 'error',
        });
    }

    if (TRANSITIONLESS_TYPES.has(stateType)) {
        const reason = stateType === 'Choice' ? 'it transitions through Choices and Default' : 'it is a terminal state';
        for (const field of ['Next', 'End'] as const) {
            if (state[field] === undefined) continue;
            push({
                code: 'unsupported-transition',
                message: `State "${stateName}" (Type: ${stateType}) does not support "${field}"; ${reason}`,
                path: `${pointer}/${field}`,
                severity: 'error',
            });
        }
    }

    for (const field of ['Retry', 'Catch'] as const) {
        if (state[field] !== undefined && !RETRY_CATCH_TYPES.has(stateType)) {
            push({
                code: 'unsupported-retry-catch',
                message: `State "${stateName}" (Type: ${stateType}) does not support ${field}; only Task, Parallel and Map do`,
                path: `${pointer}/${field}`,
                severity: 'error',
            });
        } else if (Array.isArray(state[field])) {
            for (const { path, text } of findRetryCatchFaults({ entries: state[field], field })) {
                push({
                    code: field === 'Retry' ? 'invalid-retry-field' : 'invalid-catch-field',
                    message: `State "${stateName}": ${text}`,
                    path: `${pointer}${path}`,
                    severity: 'warning',
                });
            }
        }
    }

    // A non-array `Choices` is already an `invalid-field`.
    if (stateType === 'Choice' && (state.Choices === undefined || (Array.isArray(state.Choices) && state.Choices.length === 0))) {
        push({
            code: 'choice-without-choices',
            message: `Choice state "${stateName}" must have a non-empty "Choices" array`,
            path: state.Choices === undefined ? pointer : `${pointer}/Choices`,
            severity: 'error',
        });
    }

    if (stateType === 'Wait') {
        const durationFields = WAIT_DURATION_FIELDS.filter((field) => state[field] !== undefined);
        if (durationFields.length === 0) {
            push({
                code: 'wait-without-duration',
                message: `Wait state "${stateName}" must set exactly one of Seconds, SecondsPath, Timestamp or TimestampPath`,
                path: pointer,
                severity: 'error',
            });
        } else if (durationFields.length > 1) {
            push({
                code: 'wait-multiple-durations',
                message: `Wait state "${stateName}" sets ${durationFields.join(', ')}; exactly one duration field is allowed`,
                path: `${pointer}/${durationFields[1]}`,
                severity: 'error',
            });
        }
    }

    if (stateType === 'Fail') {
        for (const [literalField, pathField] of FAIL_EXCLUSIVE_FIELDS) {
            if (state[literalField] !== undefined && state[pathField] !== undefined) {
                push({
                    code: 'fail-conflicting-fields',
                    message: `Fail state "${stateName}" sets both "${literalField}" and "${pathField}"`,
                    path: `${pointer}/${pathField}`,
                    severity: 'error',
                });
            }
        }
    }

    if (stateType === 'Choice' && state.Default === undefined) {
        push({
            code: 'choice-without-default',
            message: `Choice state "${stateName}" has no Default; an input matching no rule fails the execution`,
            path: pointer,
            severity: 'warning',
        });
    }

    // A state may opt into JSONata inside a JSONPath machine, not the other way round:
    // Step Functions rejects a JSONPath override under a top-level JSONata.
    if (machineQueryLanguage === 'JSONata' && state.QueryLanguage === 'JSONPath') {
        push({
            code: 'query-language-mismatch',
            message: `State "${stateName}" sets QueryLanguage to JSONPath inside a JSONata state machine; only JSONPath machines may override per state`,
            path: `${pointer}/QueryLanguage`,
            severity: 'error',
        });
    }

    // Field mixing is judged by the declared mode (#233), never by the shape of a value.
    const queryLanguage = resolveQueryLanguage({
        machineQueryLanguage,
        state: state as unknown as AslState,
    });
    const otherLanguage: QueryLanguage = queryLanguage === 'JSONata' ? 'JSONPath' : 'JSONata';
    const foreignFields: readonly string[] = queryLanguage === 'JSONata' ? JSONPATH_ONLY_FIELDS : JSONATA_ONLY_FIELDS;
    for (const field of foreignFields) {
        if (state[field] !== undefined) {
            push({
                code: 'query-language-mismatch',
                message: `State "${stateName}" is in ${queryLanguage} mode but uses the ${otherLanguage}-only field "${field}"`,
                path: `${pointer}/${field}`,
                severity: 'error',
            });
        }
    }
    if (stateType === 'Choice' && Array.isArray(state.Choices)) {
        for (const [index, rule] of (state.Choices as unknown[]).entries()) {
            if (!rule || typeof rule !== 'object') continue;
            const foreign = RULE_FIELDS[otherLanguage].find(
                (field) => (rule as Record<string, unknown>)[field] !== undefined,
            );
            if (foreign !== undefined) {
                push({
                    code: 'query-language-mismatch',
                    message: `State "${stateName}" is in ${queryLanguage} mode but Choices[${index}] uses the ${otherLanguage}-only field "${foreign}"`,
                    path: `${pointer}/Choices/${index}/${foreign}`,
                    severity: 'error',
                });
            }
        }
    }
}

/** Lint-only rules that look at a whole `States` block. */
function lintScope(context: ScopeContext, diagnostics: LintDiagnostic[]): void {
    const { pointer, scope, startAt, states } = context;
    // A missing or dangling StartAt is already an error; flagging every state as
    // unreachable on top would bury it.
    if (startAt === undefined) return;

    const reached = new Set<string>();
    const queue = [startAt];
    while (queue.length > 0) {
        const name = queue.pop()!;
        if (reached.has(name) || !Object.hasOwn(states, name)) continue;
        reached.add(name);
        const state = states[name];
        if (state && typeof state === 'object') {
            queue.push(...transitionTargets(state as Record<string, unknown>));
        }
    }

    for (const name of Object.keys(states)) {
        if (reached.has(name)) continue;
        const text = `State "${name}" is unreachable from StartAt "${startAt}"`;
        diagnostics.push({
            code: 'unreachable-state',
            message: scope === '' ? text : `${scope}: ${text}`,
            path: `${pointer}/States/${escapePointerToken(name)}`,
            severity: 'warning',
        });
    }
}

/**
 * Lint an ASL definition and return every finding, instead of throwing on the first.
 *
 * Runs the same structural traversal as `validateAsl` (every fault that would
 * make the render path throw comes back as an `error`), plus rules a definition
 * can violate while still rendering (most of them also rejected by Step Functions itself):
 *
 * | code | severity | rule |
 * | --- | --- | --- |
 * | `unreachable-state` | warning | no path from the scope's `StartAt` reaches the state |
 * | `missing-transition` | error | a non-terminal state has neither `Next` nor `End: true`, or a `Choices[]` rule or `Catch[]` entry has no `Next` |
 * | `dangling-transition` | error | `StartAt` / `Next` / `Default` / `Choices[].Next` / `Catch[].Next` names a state missing from its scope |
 * | `choice-without-choices` | error | a Choice has no `Choices`, or an empty array |
 * | `choice-without-default` | warning | a Choice has no `Default` |
 * | `duplicate-state-name` | warning | a state name is reused in another `States` block |
 * | `end-with-next` | error | `End: true` together with `Next` |
 * | `unsupported-transition` | error | `Next` or `End` on a Choice, Succeed or Fail state |
 * | `wait-without-duration` | error | a Wait sets none of `Seconds`, `SecondsPath`, `Timestamp`, `TimestampPath` |
 * | `wait-multiple-durations` | error | a Wait sets more than one of those four fields |
 * | `fail-conflicting-fields` | error | a Fail sets both `Error` and `ErrorPath`, or both `Cause` and `CausePath` |
 * | `state-name-too-long` | error | a state name is longer than 80 characters (counted in Unicode code points) |
 * | `unsupported-retry-catch` | error | `Retry` / `Catch` on a Pass, Wait, Choice, Succeed or Fail state |
 * | `invalid-retry-field` | warning | a `Retry[]` entry is an array, its `ErrorEquals`, `MaxAttempts`, `IntervalSeconds`, `BackoffRate` or `MaxDelaySeconds` has the wrong type, or its `JitterStrategy` is not `FULL` or `NONE` |
 * | `invalid-catch-field` | warning | a `Catch[]` entry is an array, or its `ErrorEquals` is not a non-empty array of non-empty strings |
 * | `query-language-mismatch` | error | a JSONPath-only field (`InputPath`, `Parameters`, `ResultPath`, …) in a JSONata state, or `Arguments` / `Output` / `Items` in a JSONPath state, judged by the resolved `QueryLanguage` |
 *
 * Structural codes (`invalid-structure`, `invalid-state-type`, `invalid-field`,
 * `missing-transition`) mirror `validateAsl`'s messages one to one. A string that is
 * not valid JSON yields a single `invalid-json` error.
 *
 * @param params - Object parameters
 * @param params.definition - The ASL definition, as an object or a JSON string
 * @returns Diagnostics in traversal order; empty when the definition is clean
 *
 * @example
 * ```typescript
 * const diagnostics = lintAsl({ definition: asl });
 * const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
 * for (const { path, code, message } of diagnostics) {
 *     console.log(`${path} [${code}] ${message}`);
 * }
 * ```
 */
export function lintAsl(params: LintAslParams): LintDiagnostic[] {
    const diagnostics: LintDiagnostic[] = [];

    let definition: AslDefinition;
    try {
        definition = parseAslSource({ source: params.definition });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return [{ code: 'invalid-json', message, path: '', severity: 'error' }];
    }

    // Name -> pointer of the first scope that used it, for the duplicate rule.
    const firstUse = new Map<string, string>();

    runValidation({
        definition,
        sink: {
            onScope: (context) => {
                lintScope(context, diagnostics);
                for (const name of Object.keys(context.states)) {
                    const path = `${context.pointer}/States/${escapePointerToken(name)}`;
                    // The UTF-16 length is never below the code-point count, so most names skip the allocation.
                    const nameLength = name.length > MAX_STATE_NAME_LENGTH ? Array.from(name).length : 0;
                    if (nameLength > MAX_STATE_NAME_LENGTH) {
                        const text = `State name "${name}" is ${nameLength} characters long; Step Functions allows at most ${MAX_STATE_NAME_LENGTH}`;
                        diagnostics.push({
                            code: 'state-name-too-long',
                            message: context.scope === '' ? text : `${context.scope}: ${text}`,
                            path,
                            severity: 'error',
                        });
                    }
                    const previous = firstUse.get(name);
                    if (previous === undefined) {
                        firstUse.set(name, path);
                        continue;
                    }
                    const text = `State name "${name}" is also used at ${previous}`;
                    diagnostics.push({
                        code: 'duplicate-state-name',
                        message: context.scope === '' ? text : `${context.scope}: ${text}`,
                        path,
                        severity: 'warning',
                    });
                }
            },
            onState: (context) => lintState(context, diagnostics),
            report: (diagnostic) => diagnostics.push(diagnostic),
        },
    });

    return diagnostics;
}
