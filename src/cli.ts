import {
    existsSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs as parseArgsFromNode } from 'node:util';
import type { SFNClient } from '@aws-sdk/client-sfn';
import {
    CliAwsError,
    createSfnClient,
    fetchExecutionHistoryForArn,
    fetchStateMachineDefinition,
    isStateMachineArn,
    parseExecutionArn,
    parseStateMachineArn,
} from './cliAws';
import type { ParsedExecutionArn, ParsedStateMachineArn } from './cliAws';
import { expandCloudAssembly } from './cliCdkAssembly';
import type { CloudAssemblyMachine } from './cliCdkAssembly';
import { createAbortableSleep, followExecution } from './cliFollow';
import { createFsWatchFactory, watchPaths } from './cliWatch';
import type { CliConfig } from './cliConfig';
import {
    CliConfigError,
    discoverConfigPath,
    isValidPngScale,
    loadCliConfig,
    loadCommentGitlabConfig,
    MAX_PNG_SCALE,
} from './cliConfig';
import type { PlannedOutput } from './cliInputs';
import {
    CliInputError,
    commonInputRoot,
    expandInputs,
    hasGlobMagic,
    patternRoot,
    planOutputPaths,
    toPosix,
} from './cliInputs';
import { runMcp } from './cliMcp';
import type { ResolvedCliOptions } from './cliOptions';
import { resolveCliOptions, resolveCommentGitlabOptions } from './cliOptions';
import { OVERLAY_FORMATS, handleRenderRequest } from './cliRender';
import { createTemplateFileReader } from './cliTemplateFiles';
import type { RenderErrorResponse, RenderLintResponse } from './cliRender';
import { runServe } from './cliServe';
import type { ParseServeQueryParams, ServeQueryResult } from './cliServe';
import { DEFAULT_ASL_GLOB } from './ci/buildReport';
import { runGitlabComment } from './ci/gitlab';
import type { ExecutionMode } from './ci/execution';
import { renameSync, rmSync } from 'node:fs';
import { createLayoutCache } from './layout';
import type { LayoutCache } from './layout';
import { stripBom } from './utils/bom';
import type {
    CatchHandling,
    CatchLabelStyle,
    CustomTheme,
    DiagramFormat,
    DiffStateSummary,
    EdgePathStyle,
    ExecutionStateStatus,
    ExecutionSummary,
    IconPosition,
    LayoutDirection,
    LintDiagnostic,
    StylePreset,
    ThemeOption,
} from './types';

export interface CliArgs {
    backgroundColor: string | null;
    /**
     * `'hide'` from `--hide-catch`, `'show'` from `--show-catch`, and `null` when
     * neither was given so a config file's `catchHandling` can supply it.
     */
    catchHandling: CatchHandling | null;
    catchLabelStyle: CatchLabelStyle | null;
    check: boolean;
    /** `--check-format`, or `null` when absent (text). Only valid with `--check`. */
    checkFormat: CheckFormat | null;
    collapse: string[] | boolean | null;
    /** Path from `--config`, or `null` to search for a config file. */
    config: string | null;
    diagramDescription: string | null;
    diagramTitle: string | null;
    diff: string | null;
    edgeStyle: EdgePathStyle | null;
    execution: string | null;
    /**
     * `null` when `--format` was absent; the default is applied by `resolveCliOptions`
     * so that `--format svg` can still override a config file asking for something else.
     */
    format: DiagramFormat | null;
    /**
     * `--follow`: keep polling `--execution`'s ARN and re-rendering until the run
     * reaches a terminal status. Requires an execution ARN and an output destination.
     */
    follow: boolean;
    /** `--follow-timeout` in seconds, or `null` for no wall-clock budget. */
    followTimeout: number | null;
    /**
     * Every `--from-aws` value, in the order given, each already validated as a
     * state machine ARN. Empty when the flag was absent. These stand in for
     * positional inputs: the two cannot be combined, because one run reads from
     * one kind of source.
     */
    fromAws: string[];
    iconPosition: IconPosition | null;
    iconSize: number | null;
    /** `false` from `--hide-comments`, `true` from `--show-comments`, `null` if neither. */
    includeComments: boolean | null;
    /** `false` from `--no-raw-state`, `null` otherwise. */
    includeRawState: boolean | null;
    /**
     * Every positional, in the order given, before glob expansion. Empty when none was
     * given, which means stdin. A single `'-'` also means stdin.
     */
    inputs: string[];
    /** `null` when `--layout` was absent; the default is applied by `resolveCliOptions`. */
    layout: LayoutDirection | null;
    /**
     * `true` from `--load-system-fonts`, `false` from `--no-load-system-fonts`, `null` if
     * neither, so the config, then `SFN_DIAGRAM_PNG_LOAD_SYSTEM_FONTS`, then the library
     * default decide.
     */
    loadSystemFonts: boolean | null;
    nodeHeight: number | null;
    nodeSeparation: number | null;
    nodeWidth: number | null;
    /** Directory for one output file per input, from `--out-dir`, or `null`. */
    outDir: string | null;
    output: string | null;
    padding: number | null;
    /** `--poll-interval` in seconds, or `null` to use the default. */
    pollInterval: number | null;
    /**
     * `--preserve-tree`: under `--out-dir`, mirror each input's directory relative to
     * the positionals' common root instead of writing flat.
     */
    preserveTree: boolean;
    rankSeparation: number | null;
    /** Every `--redact-fields` name, across commas and repeats, or `null` if absent. */
    redactFields: string[] | null;
    resolveCfn: boolean;
    resource: string | null;
    /** PNG resolution multiplier from `--scale`, or `null`. */
    scale: number | null;
    showHelp: boolean;
    /** `true` from `--show-icons`, `false` from `--hide-icons`, `null` if neither. */
    showIcons: boolean | null;
    /**
     * `true` from `--show-state-types`, `false` from `--hide-state-types`, `null` if
     * neither.
     */
    showStateTypes: boolean | null;
    /** `false` from `--hide-variables`, `true` from `--show-variables`, `null` if neither. */
    showVariables: boolean | null;
    showVersion: boolean;
    stylePreset: StylePreset | null;
    /**
     * `'light'`, `'dark'` or `'auto'` when `--theme` named a built-in, and `null` when
     * `--theme` was absent *or* named a file - see {@link CliArgs.themeFile}. The default
     * is applied by `resolveCliOptions`.
     */
    theme: 'auto' | 'dark' | 'light' | null;
    /**
     * Path to a custom theme JSON file, set when `--theme` was given anything other than
     * `light` or `dark`. When non-null it supersedes {@link CliArgs.theme} entirely, and
     * `theme` keeps its default — `run()` reads the file and resolves the two into one
     * value. Splitting it this way keeps `parseArgs` free of filesystem access, the same
     * way `diff` and `execution` carry a path rather than its contents.
     */
    themeFile: string | null;
    /**
     * `--watch`: re-render whenever a watched file changes, until interrupted.
     *
     * Needs file inputs: there is nothing to watch about stdin, a live state machine
     * or a live execution. Always exits 0 when interrupted, so it is a development
     * loop rather than a CI gate.
     */
    watch: boolean;
}

const HELP_TEXT = `sfn-diagram — generate diagrams from AWS Step Functions ASL definitions

Usage:
  sfn-diagram <input> [options]
  sfn-diagram <input>... --out-dir <dir> [options]
  sfn-diagram '<glob>' --out-dir <dir> [options]
  sfn-diagram <cdk.out> --out-dir <dir> [options]
                                     (every state machine in a CDK cloud assembly)
  sfn-diagram - [options]            (read ASL from stdin)
  sfn-diagram comment gitlab [options]   (post a diagram/diff to a GitLab merge
                                          request from CI — see --help there)
  sfn-diagram mcp [--config <path>]      (serve render/diff/lint to AI agents over
                                          MCP on stdio — see --help there)
  sfn-diagram serve [--port <n>] [--host <addr>] [--config <path>]
                                         (render over HTTP: POST /render, POST /lint,
                                          GET /healthz — see --help there)

Options:
  --format <svg|mermaid|png|html>  Output format (default: svg)
  -o, --output <path>              Output file path (required for png; stdout otherwise)
  --out-dir <dir>                  Write one output file per input into this directory,
                                   named after each input (required for several inputs)
  --preserve-tree                  With --out-dir, mirror each input's directory
                                   (relative to the inputs' common root) instead
                                   of writing every output side by side
  --from-aws <arn>                 Fetch the definition live from AWS instead of
                                   reading a file: pass a state machine ARN.
                                   Repeatable, with --out-dir, for several machines.
                                   Needs @aws-sdk/client-sfn installed; region comes
                                   from the ARN and credentials from the AWS SDK's
                                   default chain (AWS_PROFILE, SSO, instance role).
  --config <path>                  Read defaults from this config file instead of
                                   searching for one
  --theme <light|dark|auto|path>   Color theme for SVG/PNG/HTML: a built-in name, or a
                                   path to a custom theme JSON file (default: light).
                                   auto follows the reader's colour scheme (PNG: light)
  --layout <TB|LR|RL|BT>           Graph layout direction (default: TB)
  --hide-catch                     Drop error-handler (Catch) branches from the diagram
  --show-catch                     Draw them (overrides a config file's catchHandling)
  --hide-variables                 Drop the "$var" annotations for ASL Assign blocks
  --show-variables                 Draw them (overrides a config file's showVariables)
  --collapse[=names]               Collapse Parallel/Map containers into placeholders
                                   (bare flag collapses all; --collapse=Name1,Name2
                                   collapses only those states; write \\, for a
                                   comma inside a state name)
  --no-collapse                    Do not collapse containers (overrides a config file)
  --show-icons                     Draw AWS service icons on Task states
  --hide-icons                     Do not draw them (overrides a config file)
  --icon-position <left|top|right> Icon placement relative to the label (default: left)
  --icon-size <pixels>             Icon size in pixels (default: 24)
  --edge-style <straight|curved|orthogonal>
                                   Edge path style (default: curved)
  --style-preset <aws-standard|enhanced>
                                   Node shapes: AWS parity, or a distinct shape per
                                   state type (default: aws-standard)
  --catch-label-style <error-type|catch-number>
                                   Label on Catch edges: the error name, or "Catch #N"
                                   (default: error-type)
  --show-state-types               Draw each state's type as a label on the node
  --hide-state-types               Do not draw them (overrides a config file)
  --hide-comments                  Don't use a state's Comment as its node label
  --show-comments                  Use it (overrides a config file's includeComments)
  --node-width <pixels>            Width of each state node (default: 120)
  --node-height <pixels>           Height of each state node (default: 60)
  --node-separation <pixels>       Separation between nodes in a rank (default: 50)
  --rank-separation <pixels>       Separation between ranks (default: 50)
  --padding <pixels>               Padding around the diagram (default: 20)
  --diagram-title <text>           Accessible name; the SVG's <title> and aria-label
  --diagram-description <text>     Accessible description; the SVG's <desc>
  --background-color <color>       PNG background (default: transparent). Only shows
                                   through when the theme's own background is
                                   transparent; light and dark paint over it.
  --scale <n>                      PNG resolution multiplier (default: 1, at most 10):
                                   2 doubles the pixel width and height
  --load-system-fonts              PNG: also parse every installed font (~250ms per
                                   export). Overrides SFN_DIAGRAM_PNG_LOAD_SYSTEM_FONTS
  --no-load-system-fonts           PNG: load only the one resolved font file
  --redact-fields <names>          HTML: inline '[redacted]' for these ASL fields at
                                   any depth (comma-separated, repeatable), e.g.
                                   Parameters,Arguments,Credentials
  --no-raw-state                   HTML: inline no state's raw ASL; the state detail
                                   panel shows '[redacted]'
  --diff <baseline>                Compare the input (head) against a baseline definition;
                                   added/modified/removed states are highlighted
  --execution <history.json|arn>   Overlay a run on the diagram: a saved
                                   GetExecutionHistory result, or an execution ARN
                                   fetched live (needs @aws-sdk/client-sfn)
  --follow                         With --execution <arn>, keep polling and rewriting
                                   the output file until the run reaches a terminal
                                   status. Needs -o or --out-dir; Ctrl-C to stop.
  --poll-interval <seconds>        How often --follow polls (default: 2)
  --follow-timeout <seconds>       Give up after this long and exit 1, so a CI job
                                   cannot wait forever on a run that never ends
  --resolve-cfn                    Treat the input as a CloudFormation/SAM/CDK template
                                   (JSON and YAML templates are detected automatically;
                                   Terraform .tf and .tf.json files too)
  --resource <id>                  State machine to extract when a template or Terraform
                                   config has several (CloudFormation logical id, CDK
                                   construct path, or Terraform resource name). With
                                   a cdk.out directory, only the machines it matches
                                   in each stack
  --watch                          Re-render whenever a watched file changes, until
                                   interrupted. Watches the inputs (a glob's whole
                                   directory, so new files count), the config file,
                                   any --theme, --diff or --execution file, and any
                                   DefinitionUri file or CDK asset a template reads.
                                   Always exits 0: a development loop, not a CI gate.
  --check                          Lint the definition instead of drawing it: print every
                                   diagnostic and exit 1 if any is an error
  --check-format <text|json>       With --check: json prints one JSON document to
                                   stdout; text (default) prints lines to stderr
  -h, --help                       Show this help and exit
  -v, --version                    Show version and exit

Notes:
  --diff and --execution support --format svg, mermaid and html (not png), and can
  be combined only with --format html, where the viewer paints the run onto the diff.
  Their change/status summaries are written to stderr, so the diagram itself still
  pipes cleanly on stdout.

  --format html produces a self-contained interactive viewer: drag to pan, wheel to
  zoom, "/" to search states, and click a state to inspect its raw ASL. AWS service
  icons are inlined, so the file works offline.

  Defaults can come from sfn-diagram.config.json (or .yaml/.yml, or .sfn-diagramrc),
  searched upward from the working directory and stopping at the repository root.
  --config <path> reads that file instead of searching. Any explicit flag overrides
  the file. "comment gitlab" reads only the file's commentGitlab block.

  --execution takes a saved history file or an execution ARN
  (arn:aws:states:<region>:<account>:execution:<state-machine>:<execution>). An ARN
  is fetched live; Express workflow ARNs are refused, since GetExecutionHistory
  serves Standard workflows only. --follow needs an ARN — a file on disk does not
  progress - use --watch to re-render when one changes. Each tick
  re-fetches the whole history and rewrites the one output file atomically, so a
  reader never sees a partial document and Ctrl-C leaves the last complete render in
  place. The definition, including a DefinitionUri file or CDK asset, is read once
  for the whole follow. A browser showing the HTML needs a manual reload; there is
  no live push.

  --watch needs file inputs: there is nothing to watch about stdin, --from-aws or an
  execution ARN, and it cannot be combined with --follow since both re-render on
  their own schedule. A change to an input re-renders that input, and so does a
  change to a file its template reads (a SAM DefinitionUri, a CDK manifest.json,
  .assets.json or asset); a change to the config, a --theme file, a --diff baseline
  or an --execution history re-resolves and re-renders everything, since those feed
  every output. A deleted file is not an error, and a render that fails leaves the
  watch running - the file you are editing is briefly invalid every time you save.
  --watch --check re-lints on change and still exits 0.

  --from-aws takes a state machine, version or alias ARN, never a bare name, and
  replaces the file input rather than adding to it. It cannot be combined with
  --resolve-cfn or --resource, since a live definition is already ASL. It does work
  with --diff (whose baseline may itself be an ARN), --execution, --check and
  --out-dir. It is unavailable in the standalone binary.

  Several inputs can be given as separate arguments or as a quoted glob
  ("machines/**/*.asl.json"), which is expanded even where the shell does not.
  Outputs are flat: <out-dir>/<input basename>.<ext>. Two inputs that would produce
  the same filename, ignoring case, are refused before anything is written.
  With --preserve-tree they are
  <out-dir>/<directory relative to the inputs' common root>/<basename>.<ext>;
  a glob contributes its non-glob prefix, not its matches, so adding a file never
  moves the others. Inputs on different drives are refused. --diff and --execution
  take a single input. A failing input does not stop the batch; the run exits 1 if
  any failed.

  A file ending .yaml or .yml is read as YAML ASL unless it is a CloudFormation/SAM
  template, as the GitHub Action and comment gitlab read it; other ASL files and
  stdin are read as JSON.

  A directory with a manifest.json is read as a CDK cloud assembly (cdk.out): every
  state machine in its stacks, its Stages and their nested stacks becomes one input,
  written to <out-dir>/<construct path, with / as .>.<ext>, such as
  Prod.OrdersStack.OrderWorkflow.svg. A full construct path or logical ID given to
  --resource picks just the machines it names; a shorter path keeps each stack's
  match. One machine left can go to -o. --watch watches the whole directory. Not
  with --diff, --execution or --preserve-tree.

  Exit codes: 0 success, 1 runtime failure (unreadable or invalid input, a failed
  render or write), 2 usage error (unknown flag, invalid value, a combination that
  cannot work, or a required flag left out). --check exits 1 when it finds an
  error-severity diagnostic and 0 when it finds nothing worse than a warning.

  --collapse and --hide-catch apply to every format, including the --diff and
  --execution overlays. A Mermaid overlay (--diff or --execution with --format
  mermaid) honours the same options as plain --format mermaid: --collapse,
  --hide-catch, --hide-comments, --catch-label-style, --show-variables and
  --hide-variables, and the customColors config key. Mermaid output draws neither
  nodeOverrides nor edgeOverrides.

  --scale, --load-system-fonts and --no-load-system-fonts apply to --format png only;
  given with another format they exit 2 (--check ignores them). Set in the config
  file, they apply to PNG runs and are ignored otherwise.

  --redact-fields and --no-raw-state apply to --format html only, the same way
  (redactFields and includeRawState in the config). Config and flags add up: a flag
  never re-exposes what the config redacts. They cover the state detail panel's ASL
  only; anything the diagram derives from the ASL (state names, comments, error
  names, conditions) still travels in the document, even where it is not drawn.

Examples:
  sfn-diagram state.asl.json --format svg -o diagram.svg
  sfn-diagram state.asl.json --format mermaid > diagram.mmd
  cat state.asl.json | sfn-diagram - --format png -o diagram.png
  sfn-diagram state.asl.json --format html -o diagram.html
  sfn-diagram state.asl.yaml -o diagram.svg
  sfn-diagram state.asl.json --show-icons --icon-position top -o diagram.svg
  sfn-diagram head.asl.json --diff base.asl.json --format mermaid > diff.mmd
  sfn-diagram state.asl.json --execution history.json -o run.svg
  sfn-diagram head.asl.json --diff base.asl.json --execution history.json --format html -o run.html
  sfn-diagram state.asl.json --execution arn:...:execution:Orders:run-1 -o run.svg
  sfn-diagram state.asl.json --execution arn:...:execution:Orders:run-1 --follow -o run.svg
  cdk synth --quiet && sfn-diagram cdk.out/MyStack.template.json --format mermaid
  cdk synth --quiet && sfn-diagram cdk.out --out-dir diagrams
  sfn-diagram cdk.out --check
  sfn-diagram template.yaml --resource MyMachine -o diagram.svg
  sfn-diagram main.tf --resource orders -o orders.svg
  sfn-diagram state.asl.json --check
  sfn-diagram state.asl.json --watch -o diagram.svg
  sfn-diagram 'machines/**/*.asl.json' --watch --out-dir diagrams
  sfn-diagram --from-aws arn:aws:states:us-east-1:111122223333:stateMachine:Orders -o live.svg
  sfn-diagram --from-aws arn:...:stateMachine:Orders --diff local.asl.json --format mermaid
`;

const COMMENT_GITLAB_HELP_TEXT = `sfn-diagram comment gitlab — post a Step Functions diagram/diff to a GitLab merge request

Run from a GitLab CI job on a merge request pipeline. Reads GitLab's predefined
CI/CD variables, diffs the ASL files changed since the merge request's base
commit via git (no API token needed for that), and — when GITLAB_TOKEN or
SFN_DIAGRAM_GITLAB_TOKEN is set — posts (or updates) one merge request note.
With no token, it still renders and writes artifacts, then exits 0; set one of
those CI/CD variables (masked, scope "api") to enable commenting.

Requires "GIT_DEPTH: 0" (or a sufficiently deep clone) in the job, so the
merge request's base commit is reachable.

GitLab renders Mermaid natively, but caps it at roughly 2000 characters shared
across the whole page. Once the combined diagrams exceed that budget, this
command drops the inline Mermaid and writes SVG files to --out-dir instead
— expose them with "artifacts: expose_as" in the job so they show up on the
merge request widget.

Value flags also accept the --flag=value form.

Defaults for --theme, --layout, --hide-catch/--show-catch and --collapse can come
from a commentGitlab block in sfn-diagram.config.* (found as for the main command).
Top-level fields are not read, and a key the block does not support is an error.
A flag overrides the block.

Options:
  --asl-glob <patterns>             Comma-separated globs matching ASL files
                                     (default: **/*.asl.json,**/*.asl.yaml,
                                     **/*.asl.yml,**/*.asl)
  --comment-tag <tag>                Marker used to find/update this run's note
                                     on later pushes (default: sfn-diagram-preview)
  --theme <light|dark|auto>          Theme for the diagrams (default: light)
  --layout <TB|LR|RL|BT>             Layout direction, diff diagrams included (default: TB)
  --collapse[=<names>]               Collapse Parallel/Map containers into one node: bare
                                     collapses every container, --collapse=A,B only those
                                     states (write a comma inside a name as \\,)
  --no-collapse                      Collapse nothing (overrides the config's
                                     commentGitlab.collapse)
  --hide-catch                       Drop error-handler (Catch) branches from added/deleted
                                     diagrams. --collapse and --hide-catch leave a diff
                                     diagram unaffected — see the docs
  --show-catch                       Draw Catch branches (overrides the config's
                                     commentGitlab.catchHandling)
  --config <path>                    Read the commentGitlab block from this file instead
                                     of searching; the file must have one
  --out-dir <path>                   Where SVG fallback artifacts are written
                                     (default: sfn-diagram-artifacts; alias: --output-dir)
  --execution-mode <off|latest|latest-failed>
                                     Optionally overlay a real execution (default: off)
                                     (latest/latest-failed: not in the standalone binary)
  --state-machine-arn <arn>          Required when --execution-mode is not off
  --aws-region <region>              AWS region for the Step Functions client
  -h, --help                         Show this help and exit

Example .gitlab-ci.yml (needs git, so use the full node image, not -slim or
-alpine; the sfn-diagram Docker image has no git and no shell entrypoint):
  sfn-preview:
    stage: test
    image: node:24
    variables:
      GIT_DEPTH: 0
    rules:
      - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    script:
      - npx --yes sfn-diagram@2 comment gitlab
    artifacts:
      expose_as: 'Step Functions diagram'
      paths: [sfn-diagram-artifacts/]
      when: on_success
`;

/**
 * Success. Also the graceful outcome for a `comment gitlab` run with nothing to do
 * (not a merge request pipeline, no changed ASL files, no token configured), and for
 * `--check` when it finds nothing worse than a warning.
 */
const EXIT_OK = 0;

/**
 * Something went wrong while running an invocation that was itself valid: an input
 * that could not be read or parsed, a template with no extractable state machine, a
 * missing optional peer dependency, a failed write. Also `--check` reporting at least
 * one error-severity diagnostic, which is a finding rather than a malfunction — the
 * same code a linter uses for the same reason.
 */
const EXIT_FAILURE = 1;

/**
 * The invocation itself was wrong: an unknown flag, an invalid value, a combination
 * that cannot work, or a required flag left out. Nothing about the input file would
 * change the outcome. Every `CliError` carries this, and so does every semantic check
 * in {@link run} before the first file is read.
 */
const EXIT_USAGE = 2;

/** `node:util.parseArgs` option spec backing {@link parseArgs}. */
const OPTION_SPEC = {
    'background-color': { type: 'string' },
    'catch-label-style': { type: 'string' },
    check: { type: 'boolean' },
    'check-format': { type: 'string' },
    collapse: { type: 'string' },
    config: { type: 'string' },
    'diagram-description': { type: 'string' },
    'diagram-title': { type: 'string' },
    diff: { type: 'string' },
    'edge-style': { type: 'string' },
    execution: { type: 'string' },
    follow: { type: 'boolean' },
    'follow-timeout': { type: 'string' },
    format: { type: 'string' },
    'from-aws': { multiple: true, type: 'string' },
    help: { short: 'h', type: 'boolean' },
    'hide-catch': { type: 'boolean' },
    'hide-comments': { type: 'boolean' },
    'hide-icons': { type: 'boolean' },
    'hide-state-types': { type: 'boolean' },
    'hide-variables': { type: 'boolean' },
    'icon-position': { type: 'string' },
    'icon-size': { type: 'string' },
    layout: { type: 'string' },
    'load-system-fonts': { type: 'boolean' },
    'node-height': { type: 'string' },
    'node-separation': { type: 'string' },
    'no-collapse': { type: 'boolean' },
    'no-load-system-fonts': { type: 'boolean' },
    'no-raw-state': { type: 'boolean' },
    'node-width': { type: 'string' },
    'out-dir': { type: 'string' },
    output: { short: 'o', type: 'string' },
    padding: { type: 'string' },
    'poll-interval': { type: 'string' },
    'preserve-tree': { type: 'boolean' },
    'rank-separation': { type: 'string' },
    'redact-fields': { multiple: true, type: 'string' },
    'resolve-cfn': { type: 'boolean' },
    resource: { type: 'string' },
    scale: { type: 'string' },
    'show-catch': { type: 'boolean' },
    'show-comments': { type: 'boolean' },
    'show-icons': { type: 'boolean' },
    'show-state-types': { type: 'boolean' },
    'show-variables': { type: 'boolean' },
    'style-preset': { type: 'string' },
    theme: { type: 'string' },
    version: { short: 'v', type: 'boolean' },
    watch: { type: 'boolean' },
} as const;

/** How `--check` reports: human-readable lines on stderr, or one JSON document on stdout. */
type CheckFormat = 'json' | 'text';

const VALID_CATCH_LABEL_STYLES: readonly CatchLabelStyle[] = [
    'error-type',
    'catch-number',
];
const VALID_CHECK_FORMATS: readonly CheckFormat[] = ['text', 'json'];
const VALID_EDGE_STYLES: readonly EdgePathStyle[] = [
    'straight',
    'curved',
    'orthogonal',
];
const VALID_FORMATS: readonly DiagramFormat[] = [
    'svg',
    'mermaid',
    'png',
    'html',
];
const VALID_ICON_POSITIONS: readonly IconPosition[] = ['left', 'top', 'right'];
const VALID_LAYOUTS: readonly LayoutDirection[] = ['TB', 'LR', 'RL', 'BT'];
const VALID_STYLE_PRESETS: readonly StylePreset[] = [
    'aws-standard',
    'enhanced',
];

/**
 * The built-in theme names `--theme` accepts before falling back to reading its value
 * as a path to a custom theme JSON file.
 */
const BUILT_IN_THEMES: readonly ['light', 'dark', 'auto'] = ['light', 'dark', 'auto'];

interface ExpectEnumParams<Value extends string> {
    allowed: readonly Value[];
    flag: string;
    value: string;
}

/** Validate a flag's value against a fixed set of choices, or throw a `CliError`. */
function expectEnum<Value extends string>(
    params: ExpectEnumParams<Value>,
): Value {
    const { allowed, flag, value } = params;
    if (!allowed.includes(value as Value)) {
        throw new CliError(
            `Invalid ${flag}: ${value}. Expected one of: ${allowed.join(', ')}`,
            EXIT_USAGE,
        );
    }
    return value as Value;
}

interface ExpectPixelsParams {
    /** Whether 0 is an acceptable value (true for separations and padding). */
    allowZero: boolean;
    flag: string;
    value: string;
}

/**
 * Validate a flag's value as a number of pixels, or throw a `CliError`.
 *
 * A dimension has to be positive to draw anything, while a separation or a padding of
 * zero is a meaningful request, so which side of that line a flag falls on is the
 * caller's to state.
 *
 * @param params - Validation parameters
 * @param params.allowZero - Whether `0` is acceptable: true for separations and padding,
 *   false for a dimension that has to be drawable
 * @param params.flag - Flag name, used in the error message (e.g. `--node-width`)
 * @param params.value - Raw flag value as it arrived on the command line
 *
 * @returns The value as a number.
 *
 * @throws {CliError} With exit code 2 if the value is blank, not a finite number,
 *   negative, or zero when `allowZero` is false.
 *
 * @example
 * ```typescript
 * expectPixels({ allowZero: false, flag: '--node-width', value: '240' }); // 240
 * expectPixels({ allowZero: true, flag: '--padding', value: '0' }); // 0
 * expectPixels({ allowZero: false, flag: '--node-width', value: '0' }); // throws
 * ```
 */
function expectPixels(params: ExpectPixelsParams): number {
    const { allowZero, flag, value } = params;
    // Number('') and Number(' ') are both 0, so a blank value would otherwise pass
    // wherever zero is allowed.
    const parsed = value.trim() === '' ? Number.NaN : Number(value);
    if (!Number.isFinite(parsed) || parsed < 0 || (!allowZero && parsed <= 0)) {
        throw new CliError(
            `Invalid ${flag}: ${value}. Expected a ${allowZero ? 'non-negative' : 'positive'} number of pixels`,
            EXIT_USAGE,
        );
    }
    return parsed;
}

interface ExpectScaleParams {
    flag: string;
    value: string;
}

/**
 * Validate a flag's value as a PNG scale, or throw a `CliError`.
 *
 * @param params - Validation parameters
 * @param params.flag - Flag name, used in the error message (e.g. `--scale`)
 * @param params.value - Raw flag value as it arrived on the command line
 *
 * @returns The value as a number.
 *
 * @throws {CliError} With exit code 2 if the value is blank, not a finite number, not
 *   above 0, or above {@link MAX_PNG_SCALE}.
 *
 * @example
 * ```typescript
 * expectScale({ flag: '--scale', value: '2' }); // 2
 * expectScale({ flag: '--scale', value: '300' }); // throws: above the cap
 * ```
 */
function expectScale(params: ExpectScaleParams): number {
    const { flag, value } = params;
    const parsed = value.trim() === '' ? Number.NaN : Number(value);
    if (!isValidPngScale(parsed)) {
        throw new CliError(
            `Invalid ${flag}: ${value}. Expected a number greater than 0 and at most ${MAX_PNG_SCALE}`,
            EXIT_USAGE,
        );
    }
    return parsed;
}

interface ExpectNonBlankParams {
    flag: string;
    value: string;
}

/**
 * Return a flag's value unchanged, or throw a `CliError` when it is blank.
 *
 * An empty value almost always means an unset shell variable (`--diagram-title
 * "$TITLE"`), and the alternatives are both worse than failing: an empty
 * `diagramTitle` replaces the accessible name with nothing, and an empty `--theme`
 * resolves to the working directory.
 *
 * @param params - Validation parameters
 * @param params.flag - Flag name, used in the error message (e.g. `--diagram-title`)
 * @param params.value - Raw flag value as it arrived on the command line
 *
 * @returns The value as given.
 *
 * @throws {CliError} With exit code 2 when the value is empty or only whitespace.
 *
 * @example
 * ```typescript
 * expectNonBlank({ flag: '--diagram-title', value: 'Order pipeline' }); // 'Order pipeline'
 * expectNonBlank({ flag: '--diagram-title', value: '' }); // throws
 * ```
 */
function expectNonBlank(params: ExpectNonBlankParams): string {
    const { flag, value } = params;
    if (value.trim() === '') {
        throw new CliError(
            `Invalid ${flag}: expected a non-empty value`,
            EXIT_USAGE,
        );
    }
    return value;
}

/**
 * Split a comma-separated `--collapse` or `--redact-fields` value into trimmed,
 * non-empty state or field names.
 *
 * A name may itself contain a comma (unusual, but valid ASL), so a comma
 * preceded by a backslash is kept as part of the name instead of ending it:
 * `--collapse='Fetch\, then merge'` targets the single state `Fetch, then merge`.
 */
function parseNameList(value: string): string[] {
    return value
        .split(/(?<!\\),/)
        .map((name) => name.replaceAll('\\,', ',').trim())
        .filter((name) => name.length > 0);
}

/** Parameters for {@link expectNameList}. */
interface ExpectNameListParams {
    /** The flag, for the error message. */
    flag: string;
    /** Every value given for a repeatable name-list flag. */
    values: string[];
}

/** Read a repeatable name-list flag, refusing a value that names nothing. */
function expectNameList(params: ExpectNameListParams): string[] {
    const { flag, values } = params;
    return values.flatMap((value) => {
        const names = parseNameList(value);
        if (names.length === 0) {
            throw new CliError(
                `Invalid ${flag}: expected at least one name`,
                EXIT_USAGE,
            );
        }
        return names;
    });
}

/**
 * Placeholder inline value for a bare `--collapse`, distinguishable from a genuinely
 * empty `--collapse=` (which means "collapse nothing", i.e. an empty name list —
 * see the `collapse` mapping below). Not a character a real flag value would contain.
 */
const BARE_COLLAPSE_SENTINEL = '\u0000';

/** Parameters for {@link rewriteBareCollapse}. */
interface RewriteBareCollapseParams {
    /** The raw command-line tokens. */
    argv: string[];
}

/**
 * Rewrite a bare `--collapse` to `--collapse=<sentinel>`.
 *
 * A bare `--collapse` declared as a string option would otherwise swallow the next
 * token — including the input path — as its value. An explicit sentinel inline value
 * keeps it non-greedy without colliding with an explicit `--collapse=` (empty string)
 * meaning something different.
 *
 * A `--collapse` after a literal `--` terminator is left alone: there it is a
 * positional value (e.g. a file named `--collapse`), not a flag.
 *
 * @returns A copy of `argv` with the same length and token positions.
 */
function rewriteBareCollapse(params: RewriteBareCollapseParams): string[] {
    const { argv } = params;
    const terminatorIndex = argv.indexOf('--');
    return argv.map((arg, index) =>
        arg === '--collapse' &&
        (terminatorIndex === -1 || index < terminatorIndex)
            ? `--collapse=${BARE_COLLAPSE_SENTINEL}`
            : arg,
    );
}

/** Parameters for {@link parseCollapseValue}. */
interface ParseCollapseValueParams {
    /** The value `node:util.parseArgs` produced for `--collapse` (after {@link rewriteBareCollapse}). */
    value: string;
}

/** Read a `--collapse` value: `true` for a bare flag, otherwise the named states. */
function parseCollapseValue(params: ParseCollapseValueParams): string[] | true {
    const { value } = params;
    return value === BARE_COLLAPSE_SENTINEL ? true : parseNameList(value);
}
/** How long `--follow` waits between polls when `--poll-interval` is absent. */
const DEFAULT_POLL_INTERVAL_SECONDS = 2;

/** Parameters for {@link expectSeconds}. */
interface ExpectSecondsParams {
    /** Flag name, used in the error message. */
    flag: string;
    /** Smallest value that makes sense for this flag. */
    minimum: number;
    /** Raw flag value as it arrived on the command line. */
    value: string;
}

/**
 * Read a whole number of seconds from a flag value.
 *
 * Sub-minimum and non-numeric values are usage errors rather than being clamped: a
 * `--poll-interval 0` that quietly became 2 would leave the caller believing they had
 * asked for something the tool never agreed to.
 *
 * @param params - The flag, its minimum, and the raw value.
 *
 * @returns The value as a number of seconds.
 *
 * @throws {CliError} With exit code 2 when the value is not an integer at or above
 *   the minimum.
 *
 * @example
 * ```typescript
 * expectSeconds({ flag: '--poll-interval', minimum: 1, value: '10' }); // 10
 * expectSeconds({ flag: '--poll-interval', minimum: 1, value: '0' });  // throws
 * ```
 */
function expectSeconds(params: ExpectSecondsParams): number {
    const { flag, minimum, value } = params;
    const seconds = Number(value);
    if (!Number.isInteger(seconds) || seconds < minimum) {
        throw new CliError(
            `Invalid ${flag}: expected a whole number of seconds >= ${minimum}, got ${JSON.stringify(value)}`,
            EXIT_USAGE,
        );
    }
    return seconds;
}

/**
 * Whether this invocation would reach AWS at all, by any flag.
 *
 * `--from-aws` is the obvious route; `--diff <arn>` and `--execution <arn>` are the
 * others, and a guard that only knows about the first is a guard with a hole in it.
 * `isStateMachineArn` is the right test for all three: it asks only whether the value
 * is an ARN at all, which is what decides whether AWS gets called.
 *
 * @param args - The parsed command line.
 *
 * @returns `true` when running this would call `DescribeStateMachine`.
 */
function readsFromAws(args: CliArgs): boolean {
    return (
        args.fromAws.length > 0 ||
        (args.diff !== null && isStateMachineArn(args.diff)) ||
        (args.execution !== null && isStateMachineArn(args.execution))
    );
}

/** Parameters for {@link readArn}. */
interface ReadArnParams {
    /** The parser for this flag's ARN kind; it throws {@link CliAwsError} on a bad one. */
    parse: (value: string) => unknown;
    /** A value already known to be an ARN. */
    value: string;
}

/** Parameters for {@link readArnOrPath}. */
interface ReadArnOrPathParams {
    /** The flag the value came from, kept for readability at the call site. */
    flag: string;
    /** The parser for this flag's ARN kind. */
    parse: (value: string) => unknown;
    /** The raw flag value, or `undefined` when the flag was absent. */
    value: string | undefined;
}

/**
 * Re-raise a {@link CliAwsError} from ARN parsing as a usage error.
 *
 * ARN parsing lives in cliAws.ts, which knows nothing about exit codes; a
 * malformed ARN is a mistake in the command line, so it exits 2 like every other
 * bad flag value rather than 1 like an unreadable file.
 *
 * @param params - The parser to run and the value to run it on.
 *
 * @returns The value as given.
 *
 * @throws {CliError} With exit code 2 when the ARN cannot be parsed.
 */
function readArn(params: ReadArnParams): string {
    const { parse, value } = params;
    try {
        parse(value);
    } catch (error) {
        if (!(error instanceof CliAwsError)) throw error;
        throw new CliError(error.message, EXIT_USAGE);
    }
    return value;
}

/**
 * Pass a flag value through, validating it only when it is an ARN rather than a path.
 *
 * Used for `--diff`, whose baseline may be either. The two are distinguishable with
 * no ambiguity: no path on any platform begins `arn:`.
 *
 * @param params - The parser to run, the value, and the flag it came from.
 *
 * @returns The value as given, or `null` when the flag was absent.
 *
 * @throws {CliError} With exit code 2 when an ARN-looking value cannot be parsed.
 */
function readArnOrPath(params: ReadArnOrPathParams): string | null {
    const { parse, value } = params;
    if (value === undefined) return null;
    return isStateMachineArn(value) ? readArn({ parse, value }) : value;
}

export function parseArgs(argv: string[]): CliArgs {
    const normalizedArgv = rewriteBareCollapse({ argv });

    let values: Partial<
        Record<keyof typeof OPTION_SPEC, string | boolean | string[]>
    >;
    let positionals: string[];
    try {
        ({ positionals, values } = parseArgsFromNode({
            allowPositionals: true,
            args: normalizedArgv,
            options: OPTION_SPEC,
            strict: true,
        }));
    } catch (error) {
        throw remapParseArgsError(error);
    }

    const collapseValue = values.collapse as string | undefined;

    /**
     * Read one pixel-valued flag, or `null` when it was not given. The flag name in the
     * error message is derived from the spec key, so the two cannot drift apart.
     */
    const readPixels = (
        key:
            | 'icon-size'
            | 'node-height'
            | 'node-separation'
            | 'node-width'
            | 'padding'
            | 'rank-separation',
        allowZero: boolean,
    ): number | null => {
        const raw = values[key] as string | undefined;
        return raw === undefined
            ? null
            : expectPixels({ allowZero, flag: `--${key}`, value: raw });
    };

    /**
     * Resolve one pair of opposing boolean flags into a tri-state, so a config file's
     * value can be overridden in either direction.
     *
     * @throws {CliError} With exit code 2 when both members of the pair were given.
     */
    const readToggle = <Value>(toggle: {
        onFalse: keyof typeof OPTION_SPEC;
        onTrue: keyof typeof OPTION_SPEC;
        whenFalse: Value;
        whenTrue: Value;
    }): Value | null => {
        const { onFalse, onTrue, whenFalse, whenTrue } = toggle;
        const sawTrue = values[onTrue] === true;
        const sawFalse = values[onFalse] === true;
        if (sawTrue && sawFalse) {
            throw new CliError(
                `--${onTrue} and --${onFalse} cannot be combined; pick one`,
                EXIT_USAGE,
            );
        }
        if (sawTrue) return whenTrue;
        if (sawFalse) return whenFalse;
        return null;
    };

    /**
     * Resolve `--collapse` and `--no-collapse` into one value, so a config file's
     * `collapse` can be switched off the way the boolean options can.
     *
     * @throws {CliError} With exit code 2 when both were given.
     */
    const readCollapse = (): string[] | boolean | null => {
        const sawNoCollapse = values['no-collapse'] === true;
        if (collapseValue !== undefined && sawNoCollapse) {
            throw new CliError(
                '--collapse and --no-collapse cannot be combined; pick one',
                EXIT_USAGE,
            );
        }
        if (sawNoCollapse) return false;
        if (collapseValue === undefined) return null;
        return parseCollapseValue({ value: collapseValue });
    };

    // `--theme` takes a built-in name or a path to a custom theme JSON file. The path is
    // carried through as-is and read in `run()`, the way `--diff` and `--execution` are,
    // so `parseArgs` stays free of filesystem access.
    const themeValue =
        values.theme === undefined
            ? undefined
            : expectNonBlank({
                  flag: '--theme',
                  value: values.theme as string,
              });
    const isBuiltInTheme = (value: string): value is 'auto' | 'dark' | 'light' =>
        (BUILT_IN_THEMES as readonly string[]).includes(value);

    return {
        backgroundColor:
            values['background-color'] === undefined
                ? null
                : expectNonBlank({
                      flag: '--background-color',
                      value: values['background-color'] as string,
                  }),
        catchHandling: readToggle({
            onFalse: 'show-catch',
            onTrue: 'hide-catch',
            whenFalse: 'show' as const,
            whenTrue: 'hide' as const,
        }),
        catchLabelStyle:
            values['catch-label-style'] === undefined
                ? null
                : expectEnum({
                      allowed: VALID_CATCH_LABEL_STYLES,
                      flag: '--catch-label-style',
                      value: values['catch-label-style'] as string,
                  }),
        check: values.check === true,
        checkFormat:
            values['check-format'] === undefined
                ? null
                : expectEnum({
                      allowed: VALID_CHECK_FORMATS,
                      flag: '--check-format',
                      value: values['check-format'] as string,
                  }),
        collapse: readCollapse(),
        config:
            values.config === undefined
                ? null
                : expectNonBlank({
                      flag: '--config',
                      value: values.config as string,
                  }),
        diagramDescription:
            values['diagram-description'] === undefined
                ? null
                : expectNonBlank({
                      flag: '--diagram-description',
                      value: values['diagram-description'] as string,
                  }),
        diagramTitle:
            values['diagram-title'] === undefined
                ? null
                : expectNonBlank({
                      flag: '--diagram-title',
                      value: values['diagram-title'] as string,
                  }),
        diff: readArnOrPath({
            flag: '--diff',
            parse: (value) => parseStateMachineArn({ flag: '--diff', value }),
            value: values.diff as string | undefined,
        }),
        edgeStyle:
            values['edge-style'] === undefined
                ? null
                : expectEnum({
                      allowed: VALID_EDGE_STYLES,
                      flag: '--edge-style',
                      value: values['edge-style'] as string,
                  }),
        execution: readArnOrPath({
            flag: '--execution',
            parse: (value) => parseExecutionArn({ flag: '--execution', value }),
            value: values.execution as string | undefined,
        }),
        follow: values.follow === true,
        followTimeout:
            values['follow-timeout'] === undefined
                ? null
                : expectSeconds({
                      flag: '--follow-timeout',
                      minimum: 1,
                      value: values['follow-timeout'] as string,
                  }),
        format:
            values.format === undefined
                ? null
                : expectEnum({
                      allowed: VALID_FORMATS,
                      flag: '--format',
                      value: values.format as string,
                  }),
        fromAws: ((values['from-aws'] as string[] | undefined) ?? []).map(
            (value) => {
                const arn = expectNonBlank({ flag: '--from-aws', value });
                return readArn({
                    parse: (candidate) =>
                        parseStateMachineArn({
                            flag: '--from-aws',
                            value: candidate,
                        }),
                    value: arn,
                });
            },
        ),
        iconPosition:
            values['icon-position'] === undefined
                ? null
                : expectEnum({
                      allowed: VALID_ICON_POSITIONS,
                      flag: '--icon-position',
                      value: values['icon-position'] as string,
                  }),
        iconSize: readPixels('icon-size', false),
        includeComments: readToggle({
            onFalse: 'hide-comments',
            onTrue: 'show-comments',
            whenFalse: false,
            whenTrue: true,
        }),
        includeRawState: values['no-raw-state'] === true ? false : null,
        inputs: positionals,
        layout:
            values.layout === undefined
                ? null
                : expectEnum({
                      allowed: VALID_LAYOUTS,
                      flag: '--layout',
                      value: values.layout as string,
                  }),
        loadSystemFonts: readToggle({
            onFalse: 'no-load-system-fonts',
            onTrue: 'load-system-fonts',
            whenFalse: false,
            whenTrue: true,
        }),
        nodeHeight: readPixels('node-height', false),
        nodeSeparation: readPixels('node-separation', true),
        nodeWidth: readPixels('node-width', false),
        outDir:
            values['out-dir'] === undefined
                ? null
                : expectNonBlank({
                      flag: '--out-dir',
                      value: values['out-dir'] as string,
                  }),
        output: (values.output as string | undefined) ?? null,
        padding: readPixels('padding', true),
        pollInterval:
            values['poll-interval'] === undefined
                ? null
                : expectSeconds({
                      flag: '--poll-interval',
                      minimum: 1,
                      value: values['poll-interval'] as string,
                  }),
        preserveTree: values['preserve-tree'] === true,
        rankSeparation: readPixels('rank-separation', true),
        redactFields:
            values['redact-fields'] === undefined
                ? null
                : expectNameList({
                      flag: '--redact-fields',
                      values: values['redact-fields'] as string[],
                  }),
        resolveCfn: values['resolve-cfn'] === true,
        resource: (values.resource as string | undefined) ?? null,
        scale:
            values.scale === undefined
                ? null
                : expectScale({
                      flag: '--scale',
                      value: values.scale as string,
                  }),
        showHelp: values.help === true,
        showIcons: readToggle({
            onFalse: 'hide-icons',
            onTrue: 'show-icons',
            whenFalse: false,
            whenTrue: true,
        }),
        showStateTypes: readToggle({
            onFalse: 'hide-state-types',
            onTrue: 'show-state-types',
            whenFalse: false,
            whenTrue: true,
        }),
        showVariables: readToggle({
            onFalse: 'hide-variables',
            onTrue: 'show-variables',
            whenFalse: false,
            whenTrue: true,
        }),
        showVersion: values.version === true,
        stylePreset:
            values['style-preset'] === undefined
                ? null
                : expectEnum({
                      allowed: VALID_STYLE_PRESETS,
                      flag: '--style-preset',
                      value: values['style-preset'] as string,
                  }),
        theme:
            themeValue !== undefined && isBuiltInTheme(themeValue)
                ? themeValue
                : null,
        watch: values.watch === true,
        themeFile:
            themeValue !== undefined && !isBuiltInTheme(themeValue)
                ? themeValue
                : null,
    };
}

/**
 * The flags `sfn-diagram serve` accepts as `POST /render` query parameters. Everything
 * else the CLI takes reads or writes the server's files, reaches AWS, scans system
 * fonts per request, or changes how the process runs, so a client cannot ask for it.
 */
const SERVE_RENDER_QUERY_FLAGS: readonly (keyof typeof OPTION_SPEC)[] = [
    'background-color',
    'catch-label-style',
    'collapse',
    'diagram-description',
    'diagram-title',
    'edge-style',
    'format',
    'hide-catch',
    'hide-comments',
    'hide-icons',
    'hide-state-types',
    'hide-variables',
    'icon-position',
    'icon-size',
    'layout',
    'no-collapse',
    'no-raw-state',
    'node-height',
    'node-separation',
    'node-width',
    'padding',
    'rank-separation',
    'redact-fields',
    'resolve-cfn',
    'resource',
    'scale',
    'show-catch',
    'show-comments',
    'show-icons',
    'show-state-types',
    'show-variables',
    'style-preset',
    'theme',
];

/** The `POST /lint` query parameters: only the flags that pick the definition. */
const SERVE_LINT_QUERY_FLAGS: readonly (keyof typeof OPTION_SPEC)[] = [
    'resolve-cfn',
    'resource',
];

/**
 * Parse one `sfn-diagram serve` request's query string with the CLI's own flag parser.
 *
 * Each parameter is a CLI flag without its `--`: `?layout=LR` is `--layout=LR`, and a
 * switch is `?hide-catch` or `?hide-catch=true`. Going through {@link parseArgs} and
 * {@link resolveCliOptions} keeps names, validation, error wording and the config-file
 * merge identical to the CLI's.
 *
 * @param params - The query, the request's mode and the server's config
 * @param params.config - The server's config file, applied under every request
 * @param params.mode - `render` for `POST /render`, `lint` for `POST /lint`
 * @param params.query - The request's query string
 *
 * @returns The resolved options, or the message for a 400.
 *
 * @example
 * ```typescript
 * parseServeQuery({ config: null, mode: 'render', query: new URLSearchParams('layout=LR') });
 * // { kind: 'ok', options: { layout: 'LR', ... }, resolveCfn: false, resource: null }
 * ```
 */
export function parseServeQuery(params: ParseServeQueryParams): ServeQueryResult {
    const { config, mode, query } = params;
    const allowed = mode === 'render' ? SERVE_RENDER_QUERY_FLAGS : SERVE_LINT_QUERY_FLAGS;

    const argv: string[] = [];
    for (const [key, value] of query) {
        if (!(allowed as readonly string[]).includes(key)) {
            return {
                kind: 'error',
                message: `Unknown query parameter: ${key}. Allowed: ${allowed.join(', ')}`,
            };
        }
        const spec = OPTION_SPEC[key as keyof typeof OPTION_SPEC];
        if (spec.type === 'boolean') {
            if (value !== '' && value !== 'true') {
                return {
                    kind: 'error',
                    message: `${key} is a switch: give it with no value or as ${key}=true`,
                };
            }
            argv.push(`--${key}`);
        } else {
            argv.push(value === '' ? `--${key}` : `--${key}=${value}`);
        }
    }

    let args: CliArgs;
    try {
        args = parseArgs(argv);
    } catch (error) {
        if (error instanceof CliError) return { kind: 'error', message: error.message };
        throw error;
    }
    if (args.themeFile !== null) {
        return {
            kind: 'error',
            message: "theme must be light, dark or auto; a custom theme comes from the server's config file",
        };
    }

    const options = resolveCliOptions({ args, config });
    if (mode === 'render') {
        for (const [flags, only] of [
            [pngOnlyFlagsGiven(args), 'png'],
            [htmlOnlyFlagsGiven(args), 'html'],
        ] as const) {
            if (flags.length > 0 && options.format !== only) {
                return {
                    kind: 'error',
                    message: formatOnlyRefusal({ flags, format: options.format, only }).trimEnd(),
                };
            }
        }
    }
    return { kind: 'ok', options, resolveCfn: args.resolveCfn, resource: args.resource };
}

/**
 * Translate `node:util.parseArgs`'s errors (thrown for an unrecognized flag or a
 * string flag with no value) into the `CliError` shape/wording this CLI has always
 * used, so `run()`'s error output and its tests don't need to know the parser changed.
 */
function remapParseArgsError(error: unknown): CliError {
    if (error instanceof CliError) return error;
    if (!(error instanceof Error) || !('code' in error)) throw error;

    if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
        const flag =
            /Unknown option '(.+?)'/.exec(error.message)?.[1] ?? error.message;
        return new CliError(`Unknown flag: ${flag}`, EXIT_USAGE);
    }
    if (error.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') {
        const flag =
            /Option '(?:-\w, )?(--[\w-]+)/.exec(error.message)?.[1] ??
            error.message;
        if (/does not take an argument/.test(error.message)) {
            return new CliError(
                `Flag ${flag} does not take a value`,
                EXIT_USAGE,
            );
        }
        return new CliError(`Flag ${flag} requires a value`, EXIT_USAGE);
    }
    throw error;
}

/**
 * Report an exception that escaped {@link run}, and give the exit code to use for it.
 *
 * `run` turns every anticipated problem into a return code, so reaching here means a
 * bug: the only path known to get here is `remapParseArgsError` rethrowing a
 * `node:util.parseArgs` error it does not recognise, which no argv shape currently
 * produces. It is defence rather than a live code path, and exists so that such a bug
 * reports as a runtime failure — keeping `1` meaning what the documented exit-code
 * convention says — instead of Node printing an unhandled rejection and choosing a
 * code itself.
 *
 * @param error - The value the rejected promise carried, which need not be an `Error`.
 *
 * @returns The exit code to assign to `process.exitCode`, always {@link EXIT_FAILURE}.
 *
 * @example
 * ```typescript
 * void run(process.argv.slice(2))
 *     .then((code) => { process.exitCode = code; })
 *     .catch((error: unknown) => { process.exitCode = reportUnexpectedError(error); });
 * ```
 */
export function reportUnexpectedError(error: unknown): number {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Error: ${message}\n`);
    return EXIT_FAILURE;
}

export class CliError extends Error {
    constructor(
        message: string,
        public exitCode: number,
    ) {
        super(message);
    }
}

async function readStdin(): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
        chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks).toString('utf-8');
}

/**
 * Build-time constant set by `scripts/build-binaries.mjs` for the standalone
 * (bun-compiled) executables. Undefined in the npm-published CLI, where the
 * version comes from package.json at runtime and PNG export is available.
 */
declare const __SFN_DIAGRAM_BUILD__:
    { standalone: boolean; version: string } | undefined;

function readBuildInfo(): { standalone: boolean; version: string } | undefined {
    return typeof __SFN_DIAGRAM_BUILD__ === 'undefined'
        ? undefined
        : __SFN_DIAGRAM_BUILD__;
}

function readPackageVersion(): string {
    const buildInfo = readBuildInfo();
    if (buildInfo) {
        return buildInfo.version;
    }
    try {
        const url = new URL('../package.json', import.meta.url);
        const packageJson = JSON.parse(readFileSync(url, 'utf-8')) as {
            version: string;
        };
        return packageJson.version;
    } catch {
        return 'unknown';
    }
}

/**
 * Where one render's ASL definition comes from.
 *
 * A discriminated union rather than a nullable path, because `--from-aws` adds a
 * third origin with its own failure wording: "could not read that file" and "could
 * not fetch that state machine" are different sentences, and a batch's stderr is
 * only useful if it says which.
 */
type CliInputSource =
    | { arn: ParsedStateMachineArn; kind: 'aws' }
    | { kind: 'file'; machine?: CloudAssemblyMachine; path: string }
    | { kind: 'stdin' };

/** Whether a path names an existing directory; `false` for anything that cannot be stat'd. */
function isDirectory(path: string): boolean {
    try {
        return statSync(resolve(path)).isDirectory();
    } catch {
        return false;
    }
}

/**
 * How a source is named in messages: its path, its ARN, or `stdin`.
 *
 * @param source - The source to describe.
 *
 * @returns A short label for stderr.
 */
function describeSource(source: CliInputSource): string {
    switch (source.kind) {
        case 'aws':
            return source.arn.arn;
        case 'file':
            return source.machine === undefined
                ? source.path
                : `${source.path} (${source.machine.name})`;
        case 'stdin':
            return 'stdin';
    }
}

/** Keep the original text for watch comparisons, before any parser strips a BOM. */
function readTextFile(path: string): string {
    return readFileSync(resolve(path), 'utf-8');
}

type LoadSourceParams = Pick<RenderOneInputParams, 'readText' | 'source'>;

/**
 * Read one source's raw definition: a file, stdin, or a live state machine.
 *
 * @param params - The source to load and an optional reader for local files.
 *
 * @returns The raw ASL (or CloudFormation template) text.
 *
 * @throws {CliAwsError} When an `aws` source could not be fetched.
 */
async function loadSource(params: LoadSourceParams): Promise<string> {
    const { readText = readTextFile, source } = params;
    switch (source.kind) {
        case 'aws':
            return fetchStateMachineDefinition({
                arn: source.arn,
                flag: '--from-aws',
            });
        // Stripped here as well as in the parsers, because the render service's
        // template detection (src/cliRender.ts) parses this text itself to decide
        // whether it is a template at all.
        case 'file':
            try {
                return stripBom(readText(source.path));
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'EISDIR') {
                    throw new Error(
                        `${source.path} is a directory but not a CDK cloud assembly (no manifest.json with an artifacts object). Pass a file, a quoted glob such as '${toPosix(source.path)}/**/*.asl.json', or a cdk.out directory.`,
                        { cause: error },
                    );
                }
                throw error;
            }
        case 'stdin':
            return stripBom(await readStdin());
    }
}

interface WriteExtractionWarningsParams {
    warnings: string[];
}

/** Extraction warnings go to stderr so stdout stays a clean diagram stream. */
function writeExtractionWarnings(params: WriteExtractionWarningsParams): void {
    for (const warning of params.warnings) {
        process.stderr.write(`warning: ${warning}\n`);
    }
}

/** Parameters for {@link combinedOverlayRefusal}. */
interface CombinedOverlayRefusalParams {
    /** The format the run would render. */
    format: DiagramFormat;
}

/**
 * The usage error for `--diff` with `--execution` in a format that cannot draw both.
 * Only the HTML viewer composes the two overlays on one document.
 */
function combinedOverlayRefusal(params: CombinedOverlayRefusalParams): string {
    return (
        `--diff and --execution can only be combined with --format html, not ` +
        `${params.format}: only the viewer draws both overlays at once\n`
    );
}

/**
 * The PNG-only flags given on the command line, spelled as given.
 *
 * Reads `args`, never the resolved options: a config file's `scale` or
 * `loadSystemFonts` is a project default that other formats ignore, while a flag typed
 * next to `--format svg` is a contradiction worth an exit 2. `--check` renders nothing
 * and ignores the format, so there is no contradiction to report under it.
 *
 * @param args - The parsed command line
 *
 * @returns The flags to name in a refusal, empty when none was given or under `--check`.
 */
function pngOnlyFlagsGiven(args: CliArgs): string[] {
    if (args.check) return [];
    const flags: string[] = [];
    if (args.scale !== null) flags.push('--scale');
    if (args.loadSystemFonts === true) flags.push('--load-system-fonts');
    if (args.loadSystemFonts === false) flags.push('--no-load-system-fonts');
    return flags;
}

/** As {@link pngOnlyFlagsGiven}, for the flags only `--format html` reads. */
function htmlOnlyFlagsGiven(args: CliArgs): string[] {
    if (args.check) return [];
    const flags: string[] = [];
    if (args.redactFields !== null) flags.push('--redact-fields');
    if (args.includeRawState === false) flags.push('--no-raw-state');
    return flags;
}

/** Parameters for {@link formatOnlyRefusal}. */
interface FormatOnlyRefusalParams {
    /** The format-only flags given, from {@link pngOnlyFlagsGiven} or {@link htmlOnlyFlagsGiven}. */
    flags: string[];
    /** The format the run would render. */
    format: DiagramFormat;
    /** The one format those flags apply to. */
    only: DiagramFormat;
}

/** The usage error for a format-only flag given with another format. */
function formatOnlyRefusal(params: FormatOnlyRefusalParams): string {
    const { flags, format, only } = params;
    return `${flags.join(' and ')} only appl${flags.length === 1 ? 'ies' : 'y'} to --format ${only}, not ${format}\n`;
}

/** Statuses printed in the `--execution` summary, worst outcome first. */
const EXECUTION_STATUS_ORDER: ExecutionStateStatus[] = [
    'failed',
    'aborted',
    'caught',
    'running',
    'succeeded',
    'notReached',
];

/**
 * Print `--check` diagnostics to stderr, one per line, followed by a count.
 * Nothing goes to stdout: a clean run is silent apart from the count, so the
 * command composes with `&&` the same way a linter does.
 */
function writeLintReport(diagnostics: LintDiagnostic[]): void {
    const lines = diagnostics.map(
        ({ code, message, path, severity }) =>
            `${severity.padEnd(7)} ${path || '/'}  ${message}  [${code}]`,
    );
    const errors = diagnostics.filter(
        (diagnostic) => diagnostic.severity === 'error',
    ).length;
    const warnings = diagnostics.length - errors;
    const plural = (count: number, noun: string): string =>
        `${count} ${noun}${count === 1 ? '' : 's'}`;
    lines.push(
        diagnostics.length === 0
            ? 'No problems found'
            : `${plural(errors, 'error')}, ${plural(warnings, 'warning')}`,
    );
    process.stderr.write(`${lines.join('\n')}\n`);
}

/**
 * One input's entry in the `--check-format json` document: the render service's lint
 * or error response, unchanged, with the input it came from. `file` is the path as
 * given (or as a glob expanded it), the ARN for `--from-aws`, and `null` for stdin.
 * `resource` is the logical ID of a machine from a cloud assembly, whose `file` is its
 * template: the two together select it again with `sfn-diagram <file> --resource <id>`.
 */
type CheckFileReport = (RenderErrorResponse | RenderLintResponse) & {
    file: string | null;
    resource?: string;
};

interface CheckEntrySourceParams {
    source: CliInputSource;
}

/** The `file` (and, for a cloud assembly machine, `resource`) a `--check-format json` entry starts with. */
function checkEntrySource(
    params: CheckEntrySourceParams,
): Pick<CheckFileReport, 'file' | 'resource'> {
    const { source } = params;
    switch (source.kind) {
        case 'aws':
            return { file: describeSource(source) };
        case 'file':
            return source.machine === undefined
                ? { file: source.path }
                : { file: source.path, resource: source.machine.logicalId };
        case 'stdin':
            return { file: null };
    }
}

interface LintExitCodeParams {
    diagnostics: LintDiagnostic[];
}

/**
 * The exit code for one input's lint findings: `EXIT_FAILURE` when any is an error.
 * A diagnostic is a finding, not a malfunction. Exiting 1 for one matches what a
 * linter does, and keeps `EXIT_USAGE` free to mean "the invocation itself was wrong".
 */
function lintExitCode(params: LintExitCodeParams): number {
    return params.diagnostics.some(
        (diagnostic) => diagnostic.severity === 'error',
    )
        ? EXIT_FAILURE
        : EXIT_OK;
}

/** Print the added/modified/removed breakdown of a `--diff` run to stderr. */
function writeDiffSummary(metadata: DiffStateSummary): void {
    const { added, modified, removed, unchanged } = metadata;
    const lines: string[] = [];
    if (added.length > 0) lines.push(`  Added:     ${added.join(', ')}`);
    if (modified.length > 0) lines.push(`  Modified:  ${modified.join(', ')}`);
    if (removed.length > 0) lines.push(`  Removed:   ${removed.join(', ')}`);
    if (lines.length === 0) {
        lines.push(
            `  No changes (${unchanged.length} state${unchanged.length === 1 ? '' : 's'})`,
        );
    } else {
        lines.push(`  Unchanged: ${unchanged.length}`);
    }
    process.stderr.write(`Diff summary:\n${lines.join('\n')}\n`);
}

/** Print the per-status state breakdown of an `--execution` run to stderr. */
function writeExecutionSummary(metadata: ExecutionSummary): void {
    const lines: string[] = [];
    for (const status of EXECUTION_STATUS_ORDER) {
        const names = metadata[status];
        if (names.length > 0) lines.push(`  ${status}: ${names.join(', ')}`);
    }
    process.stderr.write(
        `Execution summary (execution ${metadata.executionStatus}):\n${lines.join('\n')}\n`,
    );
}

/**
 * The parsed `comment gitlab` command line.
 *
 * The four render options are `null` when their flag was not given, as in `CliArgs`, so
 * {@link resolveCommentGitlabOptions} can tell "absent" from "set to the default" when
 * it merges them over the config file's `commentGitlab` block.
 */
export interface CommentGitlabArgs {
    aslGlob: string;
    awsRegion?: string;
    catchHandling: CatchHandling | null;
    collapse: string[] | boolean | null;
    commentTag: string;
    config: string | null;
    executionMode: ExecutionMode;
    layout: LayoutDirection | null;
    outputDir: string;
    showHelp: boolean;
    stateMachineArn: string;
    theme: 'auto' | 'dark' | 'light' | null;
}

const EXECUTION_MODES: ExecutionMode[] = ['off', 'latest', 'latest-failed'];

/** Flags `comment gitlab` accepts, in the shape `node:util.parseArgs` takes. */
const COMMENT_GITLAB_OPTION_SPEC = {
    'asl-glob': { type: 'string' },
    'aws-region': { type: 'string' },
    collapse: { type: 'string' },
    'comment-tag': { type: 'string' },
    config: { type: 'string' },
    'execution-mode': { type: 'string' },
    help: { short: 'h', type: 'boolean' },
    'hide-catch': { type: 'boolean' },
    layout: { type: 'string' },
    'no-collapse': { type: 'boolean' },
    'out-dir': { type: 'string' },
    'output-dir': { type: 'string' },
    'show-catch': { type: 'boolean' },
    'state-machine-arn': { type: 'string' },
    theme: { type: 'string' },
} as const;

/**
 * Parse the arguments after `sfn-diagram comment gitlab`.
 *
 * Built on the same `node:util.parseArgs` machinery as the main CLI parser, so it
 * shares its `--flag=value` form, bare `--collapse`, and error wording.
 *
 * @param argv - The tokens after `comment gitlab`
 *
 * @returns The parsed flags. The CI-shaped ones have their defaults applied;
 * `catchHandling`, `collapse`, `config`, `layout` and `theme` are `null` when not
 * given, and `awsRegion` is only present when given.
 *
 * @throws {CliError} With exit code 2 for an unknown flag, a missing or unexpected
 * value, an invalid `--theme`/`--layout`/`--execution-mode`, a blank `--out-dir` or
 * `--config`, both `--out-dir` and `--output-dir`, both halves of `--hide-catch`/
 * `--show-catch` or `--collapse`/`--no-collapse`, or a stray positional argument.
 *
 * @example
 * ```typescript
 * parseCommentGitlabArgs(['--theme=dark', '--layout', 'LR', '--collapse']);
 * // { theme: 'dark', layout: 'LR', collapse: true, catchHandling: null, ... }
 * ```
 */
export function parseCommentGitlabArgs(argv: string[]): CommentGitlabArgs {
    let parsed: ReturnType<
        typeof parseArgsFromNode<{
            allowPositionals: true;
            options: typeof COMMENT_GITLAB_OPTION_SPEC;
            strict: true;
            tokens: true;
        }>
    >;
    try {
        parsed = parseArgsFromNode({
            allowPositionals: true,
            args: rewriteBareCollapse({ argv }),
            options: COMMENT_GITLAB_OPTION_SPEC,
            strict: true,
            tokens: true,
        });
    } catch (error) {
        throw remapParseArgsError(error);
    }
    const { tokens, values } = parsed;

    // Positionals are allowed at the parser level and rejected here, because
    // `remapParseArgsError` would let a parser-level rejection escape as exit 1.
    const stray = tokens.find((token) => token.kind === 'positional');
    if (stray?.kind === 'positional') {
        const hint =
            argv[stray.index - 1] === '--collapse'
                ? ` (to collapse named states, use --collapse=${stray.value})`
                : '';
        throw new CliError(
            `Unexpected argument: ${stray.value}${hint}`,
            EXIT_USAGE,
        );
    }

    if (values['out-dir'] !== undefined && values['output-dir'] !== undefined) {
        throw new CliError(
            '--out-dir and --output-dir are the same flag; pick one',
            EXIT_USAGE,
        );
    }
    const outDirFlag =
        values['output-dir'] !== undefined ? '--output-dir' : '--out-dir';
    const outDirValue = values['out-dir'] ?? values['output-dir'];

    // Each render flag has an opposite so a commentGitlab config block's setting can
    // be undone from the job; the main CLI's wording, since it is the same mistake.
    const sawHideCatch = values['hide-catch'] === true;
    const sawShowCatch = values['show-catch'] === true;
    if (sawHideCatch && sawShowCatch) {
        throw new CliError(
            '--hide-catch and --show-catch cannot be combined; pick one',
            EXIT_USAGE,
        );
    }
    const sawNoCollapse = values['no-collapse'] === true;
    if (values.collapse !== undefined && sawNoCollapse) {
        throw new CliError(
            '--collapse and --no-collapse cannot be combined; pick one',
            EXIT_USAGE,
        );
    }

    const args: CommentGitlabArgs = {
        aslGlob: values['asl-glob'] ?? DEFAULT_ASL_GLOB,
        catchHandling: sawHideCatch ? 'hide' : sawShowCatch ? 'show' : null,
        collapse: sawNoCollapse
            ? false
            : values.collapse === undefined
              ? null
              : parseCollapseValue({ value: values.collapse }),
        commentTag: values['comment-tag'] ?? 'sfn-diagram-preview',
        config:
            values.config === undefined
                ? null
                : expectNonBlank({ flag: '--config', value: values.config }),
        executionMode:
            values['execution-mode'] === undefined
                ? 'off'
                : expectEnum({
                      allowed: EXECUTION_MODES,
                      flag: '--execution-mode',
                      value: values['execution-mode'],
                  }),
        layout:
            values.layout === undefined
                ? null
                : expectEnum({
                      allowed: VALID_LAYOUTS,
                      flag: '--layout',
                      value: values.layout,
                  }),
        outputDir:
            outDirValue === undefined
                ? 'sfn-diagram-artifacts'
                : expectNonBlank({ flag: outDirFlag, value: outDirValue }),
        showHelp: values.help === true,
        stateMachineArn: values['state-machine-arn'] ?? '',
        theme:
            values.theme === undefined
                ? null
                : expectEnum({
                      allowed: BUILT_IN_THEMES,
                      flag: '--theme',
                      value: values.theme,
                  }),
    };
    if (values['aws-region'] !== undefined) {
        args.awsRegion = values['aws-region'];
    }
    return args;
}

async function runCommentGitlab(argv: string[]): Promise<number> {
    let args: CommentGitlabArgs;
    try {
        args = parseCommentGitlabArgs(argv);
    } catch (error) {
        if (error instanceof CliError) {
            process.stderr.write(
                `${error.message}\n\n${COMMENT_GITLAB_HELP_TEXT}`,
            );
            return error.exitCode;
        }
        throw error;
    }

    if (args.showHelp) {
        process.stdout.write(COMMENT_GITLAB_HELP_TEXT);
        return 0;
    }

    // Same refusal as --from-aws in run(): the overlay needs the AWS SDK, and a
    // compiled binary has no node_modules to load it from. Without this the job
    // would exit 0 and silently post the note without its overlay.
    if (args.executionMode !== 'off' && readBuildInfo()?.standalone) {
        process.stderr.write(
            '--execution-mode latest/latest-failed is not available in the standalone ' +
                'binary: the AWS SDK it needs is not included in the single-file ' +
                'executable. Use --execution-mode off, or the npm package instead (npx ' +
                '--package sfn-diagram --package @aws-sdk/client-sfn sfn-diagram comment gitlab …).\n',
        );
        return EXIT_USAGE;
    }

    if (args.executionMode !== 'off' && !args.stateMachineArn) {
        process.stderr.write(
            '--state-machine-arn is required when --execution-mode is not off\n',
        );
        return EXIT_USAGE;
    }

    let loaded: ReturnType<typeof loadCommentGitlabConfig>;
    try {
        loaded = loadCommentGitlabConfig({
            explicitPath: args.config,
            startDir: process.cwd(),
        });
    } catch (error) {
        if (!(error instanceof CliConfigError)) throw error;
        process.stderr.write(`Error: ${error.message}\n`);
        return EXIT_FAILURE;
    }
    if (loaded !== null) {
        // Says where a setting came from, so a changed note can be traced in the CI log.
        process.stdout.write(
            `Read commentGitlab settings from ${loaded.path}\n`,
        );
    }
    const options = resolveCommentGitlabOptions({
        args,
        config: loaded?.config ?? null,
    });

    const { exitCode, logs } = await runGitlabComment({
        aslGlob: args.aslGlob,
        awsRegion: args.awsRegion,
        catchHandling: options.catchHandling,
        collapse: options.collapse,
        commentTag: args.commentTag,
        executionMode: args.executionMode,
        layout: options.layout,
        outputDir: args.outputDir,
        stateMachineArn: args.stateMachineArn,
        theme: options.theme,
    });

    for (const entry of logs) {
        const stream =
            entry.level === 'error' ? process.stderr : process.stdout;
        stream.write(`${entry.message}\n`);
    }

    return exitCode;
}

/** Parameters for {@link renderOneInput}. */
interface RenderOneInputParams {
    /** The parsed command line, for the flags that are not diagram options. */
    args: CliArgs;
    /**
     * The definition, already loaded, or `null` to load it from {@link
     * RenderOneInputParams.source}.
     *
     * `--follow` passes it so the definition is read **once** rather than once per
     * tick. That is not only waste: `source.kind === 'stdin'` can only be drained
     * once, so a second read returned `''` and the tick died on empty JSON, and
     * `source.kind === 'aws'` issued a `DescribeStateMachine` alongside every poll,
     * any one of which could throttle and end the run.
     */
    definitionText: string | null;
    /**
     * Whether the `--diff` baseline was fetched from AWS rather than read from disk.
     *
     * `--resolve-cfn` must not apply to it: a live definition is already ASL, and
     * `template.yaml --resolve-cfn --diff <arn>` — the natural "my template vs. what
     * is deployed" check — otherwise fed live ASL to the template extractor and
     * failed with a message about a missing CloudFormation resource.
     */
    baselineIsLive: boolean;
    /** Contents of `--diff`'s baseline, already read, or `null`. */
    baselineSource: string | null;
    /**
     * The process's layout cache. It must be the one shared by every render: a fresh
     * cache per call would never hit. Mermaid paths ignore it.
     */
    cache: LayoutCache;
    /**
     * Where `--check-format json` collects this input's entry instead of writing to
     * stderr, or `null` for text output.
     */
    checkReport: CheckFileReport[] | null;
    /** Contents of `--execution`'s history, already read, or `null`. */
    historySource: string | null;
    /**
     * Called for each file a template reads from disk (a SAM `DefinitionUri`, a CDK
     * `manifest.json`, `.assets.json` or asset), so `--watch` can watch it. `null` when
     * nobody asks.
     */
    onTemplateFileRead: ((read: TemplateFileRead) => void) | null;
    /**
     * Texts of the files templates read, shared across calls so each is read once.
     * `--follow` passes one for the whole follow; everything else passes `null` and reads
     * fresh.
     */
    templateFileCache: Map<string, string> | null;
    /**
     * Whether messages should name the input.
     *
     * True only for a batch of more than one: with a single input the reader
     * already knows which file they asked for, and naming it is noise.
     */
    labelInput: boolean;
    /** The effective diagram options for this run. */
    options: ResolvedCliOptions;
    /** Where this input's output goes, or `null` for stdout. */
    outputPath: string | null;
    /** Reader for local input files, shared with the rest of the batch. */
    readText?: (path: string) => string;
    /**
     * Whether to print what depends only on the definition and the `--diff` baseline:
     * template and Terraform extraction warnings, and the diff summary. `--follow`
     * prints them on its first tick only, since every tick would otherwise repeat them on
     * stderr. The template text, and any `DefinitionUri` file or CDK asset it reads, is
     * fixed for the whole follow, so later ticks would print the same thing.
     */
    reportStatic: boolean;
    /** Where this render's definition comes from. */
    source: CliInputSource;
    /**
     * Whether writes go through a temporary file and a rename. True under `--follow`,
     * which overwrites one path repeatedly while a reader may hold it open.
     */
    writeAtomically: boolean;
    /** The resolved theme, after any `--theme` file. */
    theme: ThemeOption;
}

/**
 * Read one input, hand it to the render service ({@link handleRenderRequest}) to lint or
 * render, then report to stderr and write the result. This is the CLI adapter over that
 * service: input detection, option building and the render dispatch live there. Under
 * `--check-format json` the lint or error response goes into
 * {@link RenderOneInputParams.checkReport} instead, and nothing about this input is
 * written to stderr.
 *
 * Split out of {@link run} so a batch can call it per input. Everything shared across a
 * batch — parsing, the config file, the option merge, the resolved theme, the `--diff`
 * baseline and the `--execution` history — is resolved by the caller and passed in, so
 * it happens once rather than once per input.
 *
 * @param params - Render parameters (see {@link RenderOneInputParams})
 *
 * @returns The exit code for this one input: `EXIT_OK`, or `EXIT_FAILURE` if it could
 *   not be read, parsed, rendered or written, or if `--check` found an error.
 */
async function renderOneInput(params: RenderOneInputParams): Promise<number> {
    const {
        args,
        baselineIsLive,
        baselineSource,
        cache,
        checkReport,
        definitionText,
        historySource,
        labelInput,
        onTemplateFileRead,
        options,
        outputPath,
        reportStatic,
        source,
        templateFileCache,
        theme,
        writeAtomically,
    } = params;
    /** A reader for the files a template at `templatePath` points at, reporting each read. */
    const templateFileReader = (templatePath: string, readBy: string | null) =>
        createTemplateFileReader({
            ...(templateFileCache === null ? {} : { cache: templateFileCache }),
            ...(onTemplateFileRead === null
                ? {}
                : {
                      onRead: ({ path, text }: { path: string; text: string }) =>
                          onTemplateFileRead({ path, readBy, text }),
                  }),
            templatePath,
        });
    /** Write this render's output, honouring the atomic-write choice once. */
    const emit = (content: string): void =>
        writeOutput({ atomic: writeAtomically, content, outputPath });
    /** The source's label when a batch needs it named, otherwise an empty string. */
    const inputLabel = labelInput ? describeSource(source) : '';

    let aslSource: string;
    try {
        aslSource = definitionText ?? (await loadSource(params));
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // An AWS failure already reads "Failed to fetch state machine <arn> from
        // AWS: ..." and names the ARN itself; prefixing it with "Failed to read
        // input" would contradict it. A batch's stderr is useless if a file failure
        // does not say which file; a JSON entry names it in `file` instead.
        const readFailure = (label: string): string =>
            source.kind === 'aws'
                ? message
                : `Failed to read input${label === '' ? '' : ` ${label}`}: ${message}`;
        if (checkReport !== null) {
            checkReport.push({
                ...checkEntrySource({ source }),
                kind: 'error',
                message: readFailure(''),
                warnings: [],
            });
        } else {
            process.stderr.write(`${readFailure(inputLabel)}\n`);
        }
        return EXIT_FAILURE;
    }

    const response = await handleRenderRequest({
        baseline:
            baselineSource === null
                ? null
                : {
                      path: baselineIsLive ? null : args.diff,
                      readFile:
                          baselineIsLive || args.diff === null
                              ? null
                              : templateFileReader(args.diff, null),
                      // A live baseline is already ASL; only the head can be a template.
                      resolveCfn: args.resolveCfn && !baselineIsLive,
                      resource: baselineIsLive ? null : args.resource,
                      source: baselineSource,
                  },
        cache,
        definition: {
            path: source.kind === 'file' ? source.path : null,
            readFile:
                source.kind === 'file'
                    ? templateFileReader(source.path, source.path)
                    : null,
            resolveCfn: args.resolveCfn,
            resource:
                source.kind === 'file' && source.machine !== undefined
                    ? source.machine.logicalId
                    : args.resource,
            source: aslSource,
        },
        history: historySource,
        mode: args.check ? 'lint' : 'render',
        options: { ...options, theme },
    });
    if (checkReport !== null && response.kind !== 'render') {
        checkReport.push({ ...checkEntrySource({ source }), ...response });
        return response.kind === 'error'
            ? EXIT_FAILURE
            : lintExitCode({ diagnostics: response.diagnostics });
    }
    if (reportStatic) writeExtractionWarnings({ warnings: response.warnings });

    /** Every per-input failure after the read is reported the same way. */
    const fail = (message: string): number => {
        process.stderr.write(
            `Error${inputLabel === '' ? '' : ` in ${inputLabel}`}: ${message}\n`,
        );
        return EXIT_FAILURE;
    };
    if (response.kind === 'error') return fail(response.message);

    if (response.kind === 'lint') {
        // A batch's lint output is unreadable without saying which file each
        // diagnostic came from.
        if (inputLabel !== '') process.stderr.write(`${inputLabel}:\n`);
        writeLintReport(response.diagnostics);
        return lintExitCode({ diagnostics: response.diagnostics });
    }

    try {
        if (response.diff !== null && reportStatic) writeDiffSummary(response.diff);
        if (response.execution !== null)
            writeExecutionSummary(response.execution);
        if (typeof response.output === 'string') emit(response.output);
        else writeFileSync(resolve(outputPath as string), response.output);
    } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
    }
    return EXIT_OK;
}

export async function run(argv: string[]): Promise<number> {
    if (argv[0] === 'mcp') {
        return runMcp({
            argv: argv.slice(1),
            standalone: readBuildInfo()?.standalone ?? false,
            version: readPackageVersion(),
        });
    }
    if (argv[0] === 'serve') {
        return runServe({
            argv: argv.slice(1),
            parseQuery: parseServeQuery,
            standalone: readBuildInfo()?.standalone ?? false,
            version: readPackageVersion(),
        });
    }
    if (argv[0] === 'comment' && argv[1] === 'gitlab') {
        return runCommentGitlab(argv.slice(2));
    }

    let args: CliArgs;
    try {
        args = parseArgs(argv);
    } catch (error) {
        if (error instanceof CliError) {
            process.stderr.write(`${error.message}\n\n${HELP_TEXT}`);
            return error.exitCode;
        }
        throw error;
    }

    if (args.showHelp) {
        process.stdout.write(HELP_TEXT);
        return 0;
    }
    if (args.showVersion) {
        process.stdout.write(`${readPackageVersion()}\n`);
        return 0;
    }

    // Everything from here to the first file read is a usage error: the invocation
    // itself cannot work, and no change to the input would help. They all exit
    // EXIT_USAGE so a caller can tell "you used it wrong" from "it broke while
    // running" without parsing stderr. See the Exit codes note in HELP_TEXT.
    // These read only the command line, so they belong above the config load: a
    // contradictory invocation is a usage error whether or not a config file nearby
    // happens to be broken, and reporting the file first would call an argv mistake a
    // runtime failure. A format that comes from the config or the default is not known
    // yet, so renderResolvedBatch checks --diff with --execution, and the PNG-only and
    // HTML-only flags, again once it is.
    if (
        args.diff !== null &&
        args.execution !== null &&
        args.format !== null &&
        args.format !== 'html'
    ) {
        process.stderr.write(combinedOverlayRefusal({ format: args.format }));
        return EXIT_USAGE;
    }
    const pngOnlyFlags = pngOnlyFlagsGiven(args);
    if (
        pngOnlyFlags.length > 0 &&
        args.format !== null &&
        args.format !== 'png'
    ) {
        process.stderr.write(
            formatOnlyRefusal({
                flags: pngOnlyFlags,
                format: args.format,
                only: 'png',
            }),
        );
        return EXIT_USAGE;
    }
    const htmlOnlyFlags = htmlOnlyFlagsGiven(args);
    if (
        htmlOnlyFlags.length > 0 &&
        args.format !== null &&
        args.format !== 'html'
    ) {
        process.stderr.write(
            formatOnlyRefusal({
                flags: htmlOnlyFlags,
                format: args.format,
                only: 'html',
            }),
        );
        return EXIT_USAGE;
    }
    // Both own the process until interrupted, and each wants to be the thing that
    // decides when to re-render. Combining them would mean one loop inside the other
    // with no sensible answer for which wins.
    if (args.watch && args.follow) {
        process.stderr.write(
            '--watch and --follow cannot be combined; each re-renders on its own ' +
                'schedule. --follow tracks a running execution, --watch tracks files ' +
                'on disk\n',
        );
        return EXIT_USAGE;
    }
    // Nothing on disk to watch. Each of these is refused with its own reason rather
    // than one vague message, because the fix differs: drop --watch, or pass a file.
    if (args.watch && args.fromAws.length > 0) {
        process.stderr.write(
            '--watch re-renders when a file changes, and --from-aws reads from AWS; ' +
                'pass a local definition to watch one\n',
        );
        return EXIT_USAGE;
    }
    if (
        args.watch &&
        args.execution !== null &&
        isStateMachineArn(args.execution)
    ) {
        process.stderr.write(
            '--watch would re-fetch that execution from AWS on every file change; ' +
                'use --follow to track a running execution\n',
        );
        return EXIT_USAGE;
    }
    // The same objection, by the third route. No input is cached between passes -
    // deliberately, so a config edit is always picked up - so a live baseline would
    // mean a DescribeStateMachine per keystroke-save.
    if (args.watch && args.diff !== null && isStateMachineArn(args.diff)) {
        process.stderr.write(
            '--watch would re-fetch that --diff baseline from AWS on every file ' +
                'change; pass a local baseline to watch against\n',
        );
        return EXIT_USAGE;
    }

    // Same objection --follow raises: re-rendering to stdout gives a pipe consumer
    // one diagram per save with no way to tell where one ended. `--check` is exempt
    // because it writes nothing to begin with.
    if (
        args.watch &&
        !args.check &&
        args.output === null &&
        args.outDir === null
    ) {
        process.stderr.write(
            '--watch needs --output or --out-dir: it rewrites a file as you edit, ' +
                'and stdout cannot be rewritten\n',
        );
        return EXIT_USAGE;
    }

    // stdin is consumed once and never changes afterwards, so there is nothing for
    // a watch to observe. An explicit `-` and a bare invocation both land here.
    if (args.watch && (args.inputs.length === 0 || args.inputs.includes('-'))) {
        process.stderr.write(
            '--watch needs a named input; stdin is read once and cannot change\n',
        );
        return EXIT_USAGE;
    }

    // `--follow` is meaningless without something that changes over time.
    if (args.follow && args.execution === null) {
        process.stderr.write(
            '--follow needs --execution <arn>: there is nothing to follow without one\n',
        );
        return EXIT_USAGE;
    }
    // A file on disk does not progress on its own, so there is nothing for a poll
    // loop to observe: a saved history is already whatever the run ended as.
    if (args.follow && args.execution !== null && !isStateMachineArn(args.execution)) {
        process.stderr.write(
            '--follow needs an execution ARN; a history file does not progress. ' +
                'Use --watch to re-render when a file changes\n',
        );
        return EXIT_USAGE;
    }
    // Both only pace or bound the loop, so without it they do nothing at all, and a
    // flag that silently does nothing is worse than one that is refused.
    if (!args.follow && (args.pollInterval !== null || args.followTimeout !== null)) {
        process.stderr.write(
            '--poll-interval and --follow-timeout only apply with --follow\n',
        );
        return EXIT_USAGE;
    }

    // `--from-aws` stands in for the positional inputs; one run reads from one kind
    // of source. Left unchecked, a file input plus an ARN rendered the file and
    // silently ignored the ARN.
    if (args.fromAws.length > 0 && args.inputs.length > 0) {
        process.stderr.write(
            '--from-aws replaces the file input; pass one or the other, not both\n',
        );
        return EXIT_USAGE;
    }
    // DescribeStateMachine returns an ASL definition, never a template, so both
    // template flags are contradictions rather than no-ops. Left unchecked,
    // --resolve-cfn sent live ASL through the template extractor and failed with a
    // message about templates that named nothing the caller typed.
    if (
        args.fromAws.length > 0 &&
        (args.resolveCfn || args.resource !== null)
    ) {
        process.stderr.write(
            '--resolve-cfn and --resource cannot be combined with --from-aws: ' +
                "a live state machine's definition is already ASL\n",
        );
        return EXIT_USAGE;
    }
    if (args.checkFormat !== null && !args.check) {
        process.stderr.write('--check-format only applies with --check\n');
        return EXIT_USAGE;
    }
    if (
        args.check &&
        (args.diff !== null || args.execution !== null || args.output !== null)
    ) {
        process.stderr.write(
            '--check lints the input only; it cannot be combined with --diff, --execution or --output\n',
        );
        return EXIT_USAGE;
    }

    if (args.watch) return runWatch({ args });
    const cache = createLayoutCache();
    return (
        await renderResolvedBatch({ args, cache, onTemplateFileRead: null, only: null })
    ).code;
}

/** One file a template read from disk, and which input's template read it. */
interface TemplateFileRead {
    /** The file's absolute path. */
    path: string;
    /** The input (`source.path`) whose template read it, or `null` for the `--diff` baseline. */
    readBy: string | null;
    /** What the file held when it was read. */
    text: string;
}

/** How long a burst of filesystem events is allowed to settle before re-rendering. */
const WATCH_DEBOUNCE_MS = 100;

/** A glob may report the destination of a symlink rather than the output named by -o. */
function watchOutputKey(path: string): string {
    const absolute = resolve(path);
    try {
        return realpathSync.native(absolute);
    } catch {
        // A new output need not exist yet, and a watch event can name a deleted file.
        return absolute;
    }
}

/**
 * The key `--watch` compares paths by, so two spellings of one file match.
 *
 * Windows folds case the way `path.relative()` does there. {@link isUnderAnyRoot} relies on
 * that to leave a file to its glob root's watch, whose events use the root's spelling. For
 * matching only: never print the key or open it.
 *
 * @param path - A path in any spelling, relative to the working directory or absolute.
 *
 * @returns The absolute path, lowercased on Windows.
 *
 * @example
 * ```typescript
 * watchPathKey('./Machines/b.json') === watchPathKey('machines/b.json');
 * // true on Windows, false elsewhere
 * ```
 */
export function watchPathKey(path: string): string {
    const absolute = resolve(toPosix(path));
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

/** Parameters for {@link runWatch}. */
interface RunWatchParams {
    /** The parsed command line. */
    args: CliArgs;
}

/**
 * Render once, then re-render whenever a watched file changes, until interrupted.
 *
 * Each pass re-runs {@link renderResolvedBatch} in full, so a change to the config or
 * a `--theme` file is picked up: `resolveCliOptions` folds those into the options once
 * at startup, and nothing short of re-resolving would notice an edit. A change to an
 * *input* re-renders only that input, by passing it as `only` — a save in a batch of
 * forty should not redraw forty diagrams.
 *
 * The layout cache outlives each pass, so a re-render whose layout cache key is
 * unchanged skips dagre. It holds the default 32 layouts, so a full pass that stores
 * more than that evicts each one before the next full pass can reuse it.
 *
 * Interrupting always exits 0. `--watch` is a development loop, not a gate: the file
 * you are editing is routinely invalid for a moment, and an exit code that depended on
 * when you happened to press Ctrl-C would be worse than useless. `--check` works the
 * same way, printing diagnostics each pass and still exiting 0.
 *
 * SIGINT aborts between passes rather than calling `process.exit()`, for the reason
 * `src/bin.ts` documents: tearing the process down mid-write risks a truncated output
 * file and, on Windows, a libuv assertion.
 *
 * @param params - The parsed command line.
 *
 * @returns `EXIT_OK` once interrupted, or `EXIT_USAGE` if the very first pass was
 *   refused as a usage error — a bad invocation does not become acceptable by adding
 *   `--watch`.
 */
async function runWatch(params: RunWatchParams): Promise<number> {
    const { args } = params;

    // Resolved from argv, before the first render, precisely so a file problem does
    // not cost the watch. `renderResolvedBatch` collects its targets only after the
    // config load, the theme read, the baseline read and the glob expansion, so a
    // broken config, an unreadable theme or a glob matching nothing all returned an
    // empty list - and `--watch` then exited 1 saying "nothing to watch", naming the
    // wrong cause and refusing to do the one thing it exists for. The config path is
    // discovered independently for the same reason: a config that fails to parse is
    // exactly the file you need watched.
    let configPath: string | null = null;
    try {
        configPath =
            args.config === null
                ? discoverConfigPath({ startDir: process.cwd() })
                : resolve(args.config);
    } catch {
        // Discovery is best-effort; a config that cannot even be located is simply
        // not watched, and the render below reports whatever the real problem is.
    }
    const plannedTargets = collectWatchTargets({
        args,
        configPath,
        sources: args.inputs
            .filter((pattern) => !hasGlobMagic(pattern) && pattern !== '-')
            .map((pattern) => ({ kind: 'file' as const, path: pattern })),
    });

    const cache = createLayoutCache();
    /** Which inputs' templates read each file, keyed by {@link watchPathKey}. */
    const templateFileReaders = new Map<string, Set<string | null>>();
    /**
     * Keep the first text in case a shared file changes between two templates' reads.
     * Both snapshot maps use native absolute paths. The directory startup check reopens them,
     * and converting a literal backslash to a slash on POSIX would name a different file.
     */
    const templateFileTexts = new Map<string, string>();
    const recordRead = ({ path, readBy, text }: TemplateFileRead): void => {
        if (!templateFileTexts.has(path)) templateFileTexts.set(path, text);
        const readersKey = watchPathKey(path);
        const readers = templateFileReaders.get(readersKey) ?? new Set<string | null>();
        readers.add(readBy);
        templateFileReaders.set(readersKey, readers);
    };
    // Direct files need a snapshot only on the first pass. Keep the spelling used
    // by expandInputs so a changed glob match can be re-rendered on its own.
    const startupReads = new Map<string, { path: string; text: string }>();
    /** Compare contents after opening the watch: two saves can share a timestamp. */
    const hasChangedSinceRead = ({ target }: { target: string }): boolean => {
        const path = resolve(target);
        const direct = startupReads.get(path);
        startupReads.delete(path);
        const firstText = templateFileTexts.get(path);
        try {
            if (direct !== undefined && readTextFile(direct.path) !== direct.text) return true;
            if (firstText === undefined) return false;
            return createTemplateFileReader({ templatePath: path })({ path }) !== firstText;
        } catch {
            // Gone or unreadable now, which the next render reports.
            return true;
        }
    };

    const globRoots = globWatchRoots(args);
    const outputs = new Set<string>();
    const batch = {
        args,
        cache,
        onTemplateFileRead: recordRead,
        watchOutputs: outputs,
    };
    const first = await renderResolvedBatch({
        ...batch,
        only: null,
        onAssemblyFileRead: ({ path, text }) => {
            if (!templateFileTexts.has(path)) templateFileTexts.set(path, text);
        },
        readText: (path) => {
            const text = readTextFile(path);
            const key = resolve(path);
            if (!startupReads.has(key)) startupReads.set(key, { path, text });
            return text;
        },
    });
    // A usage error is about the command line, which watching cannot change. Every
    // other failure is a file problem, and watching is how you fix those - so only
    // this one aborts.
    if (first.code === EXIT_USAGE) return EXIT_USAGE;

    // Whatever the pass resolved is additive: it knows the config file it actually
    // loaded and the files a glob matched, which the argv-only pass above cannot.
    const targets = [...new Set([...plannedTargets, ...first.watchTargets])];
    if (targets.length === 0) {
        process.stderr.write(
            'Nothing to watch: no input file was named\n',
        );
        return EXIT_FAILURE;
    }

    const controller = new AbortController();
    const onInterrupt = (): void => controller.abort();
    process.on('SIGINT', onInterrupt);

    process.stderr.write(`watching ${targets.length} path(s); Ctrl-C to stop\n`);

    const watch = createFsWatchFactory({
        onError: ({ target }) => {
            process.stderr.write(
                `  watch on ${target} failed; it will not report further ` +
                    'changes\n',
            );
        },
    });
    try {
        await watchPaths({
            debounceMs: WATCH_DEBOUNCE_MS,
            hasChanged: hasChangedSinceRead,
            onChange: async ({ addTargets, paths }) => {
                const only = inputsToRerender({
                    args,
                    configPath: first.configPath ?? configPath,
                    paths,
                    templateFileReaders,
                });
                for (const path of paths) {
                    process.stderr.write(`  ${path} changed\n`);
                }
                const pass = await renderResolvedBatch({ ...batch, only });
                // A template edited to point at a new DefinitionUri file read it just
                // now; watch it from here on. Targets already watched are skipped.
                addTargets({ targets: pass.watchTargets });
            },
            onWatchError: ({ retrying, target }) => {
                const action = retrying ? 'retrying' : 'skipping it';
                process.stderr.write(`  cannot watch ${target}; ${action}\n`);
            },
            signal: controller.signal,
            targets,
            watch: ({ onEvent, target }) => {
                if (!globRoots.includes(target) && !isDirectory(target)) {
                    return watch({ onEvent, target });
                }
                const handle = watch({
                    // A catch-up write inside the watched directory would trigger itself forever.
                    onEvent: ({ path }) => {
                        if (outputs.size === 0 || !outputs.has(watchOutputKey(path))) {
                            onEvent({ path });
                        }
                    },
                    target,
                });
                // A recursive watch never opens a separate watch for each covered file.
                // Report the changed files, not the root, to keep the batch selective.
                const roots = [resolve(target)];
                // A template's DefinitionUri or a CDK assembly read can be covered too, and
                // the same file can also be a direct input. Check it only once.
                const files = new Set([...startupReads.keys(), ...templateFileTexts.keys()]);
                for (const file of files) {
                    if (!isUnderAnyRoot({ path: file, roots })) continue;
                    const path = startupReads.get(file)?.path ?? file;
                    if (hasChangedSinceRead({ target: path })) onEvent({ path });
                }
                return handle;
            },
        });
    } finally {
        process.off('SIGINT', onInterrupt);
    }

    process.stderr.write('stopped watching\n');
    return EXIT_OK;
}

/** Parameters for {@link isBatchWideTarget}. */
interface IsBatchWideTargetParams {
    /** The parsed command line. */
    args: CliArgs;
    /** The loaded config path, when known. */
    configPath: string | null;
    /** The changed path to classify. */
    path: string;
}

/**
 * Whether a changed path is one whose edit invalidates the whole batch.
 *
 * The config file and a `--theme` file both feed `resolveCliOptions`, and a `--diff`
 * baseline or an `--execution` history is shared by every input, so a change to any of
 * them has to redraw everything rather than one file.
 *
 * @param params - The command line, the config path, and the changed path.
 *
 * @returns `true` when the whole batch must be re-rendered.
 */
function isBatchWideTarget(params: IsBatchWideTargetParams): boolean {
    const { args, configPath, path } = params;
    const batchWide = [
        configPath,
        args.themeFile,
        args.diff !== null && !isStateMachineArn(args.diff) ? args.diff : null,
        args.execution !== null && !isStateMachineArn(args.execution)
            ? args.execution
            : null,
    ].filter((candidate): candidate is string => candidate !== null);
    // The loaded config is absolute, but an event can name ./opt.json.
    const changed = watchPathKey(path);
    return batchWide.some((candidate) => watchPathKey(candidate) === changed);
}

/** Parameters for {@link inputsToRerender}. */
export interface InputsToRerenderParams {
    /** The parsed command line. */
    args: CliArgs;
    /** The loaded config path, when known. */
    configPath: string | null;
    /** The paths one burst reported as changed. */
    paths: string[];
    /**
     * Keyed by {@link watchPathKey} of a template file: the inputs (`source.path`)
     * whose templates read it, and `null` for the `--diff` baseline's template.
     */
    templateFileReaders: ReadonlyMap<string, ReadonlySet<string | null>>;
}

/**
 * Which inputs `--watch` re-renders for one burst of changes.
 *
 * A config, `--theme`, `--diff` or `--execution` change, or a file the `--diff` baseline's
 * template read, invalidates the whole batch. A file an input's template read (a SAM
 * `DefinitionUri`, a CDK `manifest.json`, `.assets.json` or asset) re-renders that input.
 * Anything else is taken to be an input itself; a path that turns out not to be one falls
 * back to a full pass in {@link renderResolvedBatch}, which re-expands the globs and sorts
 * it out.
 *
 * @param params - The command line, the config path, the changed paths and who read what.
 *
 * @returns The `only` list for {@link renderResolvedBatch}, or `null` for a full pass.
 *
 * @example
 * ```typescript
 * inputsToRerender({
 *     args: parseArgs(['template.yaml', '--watch']),
 *     configPath: null,
 *     paths: ['statemachine/order.asl.json'],
 *     templateFileReaders: new Map([
 *         [watchPathKey('statemachine/order.asl.json'), new Set(['template.yaml'])],
 *     ]),
 * });
 * // ['statemachine/order.asl.json', 'template.yaml']
 * ```
 */
export function inputsToRerender(params: InputsToRerenderParams): string[] | null {
    const { args, configPath, paths, templateFileReaders } = params;
    const only = new Set<string>();
    for (const path of paths) {
        if (isBatchWideTarget({ args, configPath, path })) return null;
        const readers = templateFileReaders.get(watchPathKey(path));
        if (readers?.has(null)) return null;
        // The path itself stays in: it may be an input as well, and an entry that matches
        // no input is ignored once another entry matches.
        only.add(path);
        for (const reader of readers ?? []) {
            if (reader !== null) only.add(reader);
        }
    }
    return only.size > 0 ? [...only] : null;
}

/** Parameters for {@link isUnderAnyRoot}. */
interface IsUnderAnyRootParams {
    /** The candidate path. */
    path: string;
    /** Directory roots already being watched recursively. */
    roots: string[];
}

/**
 * Whether a path is already covered by a directory being watched recursively.
 *
 * @param params - The path and the roots.
 *
 * @returns `true` when watching the path separately would be redundant.
 */
function isUnderAnyRoot(params: IsUnderAnyRootParams): boolean {
    const { path, roots } = params;
    const candidate = toPosix(path);
    return roots.some((root) => {
        const fromRoot = relative(toPosix(root), candidate);
        return fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot);
    });
}

/** A glob watches its non-glob prefix, including the working directory for *.json. */
function globWatchRoots(args: CliArgs): string[] {
    return args.inputs.filter(hasGlobMagic).map((pattern) => patternRoot(pattern) || '.');
}

/** Parameters for {@link collectWatchTargets}. */
export interface CollectWatchTargetsParams {
    /** The parsed command line, for the patterns and the auxiliary file flags. */
    args: CliArgs;
    /** The config file that was actually loaded, or `null` if there was none. */
    configPath: string | null;
    /** The expanded sources for this pass. */
    sources: CliInputSource[];
    /**
     * Absolute paths of the files templates pointed at (a SAM `DefinitionUri`, a CDK
     * `manifest.json`, `.assets.json` or asset), as read so far. Omitted before the first
     * render.
     */
    templateFiles?: string[];
}

/**
 * The files and directories `--watch` should watch.
 *
 * A glob contributes its **root directory** rather than the paths it matched: a watch
 * on the three files that matched at startup can never notice a fourth, and picking up
 * a newly added state machine is the obvious thing to want from a watch over a tree.
 * `patternRoot` already computes that prefix for `expandInputs`.
 *
 * The config and `--theme` files are included because `resolveCliOptions` folds them
 * into the options exactly once; without watching them, editing a config mid-watch
 * would silently do nothing. `--diff` and `--execution` are included when they name a
 * path, and skipped when they name an ARN. A file a template read is included unless a
 * glob root or cloud assembly already being watched recursively covers it.
 *
 * @param params - The command line, the loaded config path, the expanded sources, and the
 *   files templates read.
 *
 * @returns Targets to watch, de-duplicated, in a stable order.
 *
 * @example
 * ```typescript
 * collectWatchTargets({
 *     args: parseArgs(['machines/*.asl.json']),
 *     configPath: '/repo/sfn-diagram.config.json',
 *     sources: [{ kind: 'file', path: 'machines/a.asl.json' }],
 * });
 * // ['machines', '/repo/sfn-diagram.config.json']
 * ```
 */
export function collectWatchTargets(
    params: CollectWatchTargetsParams,
): string[] {
    const { args, configPath, sources, templateFiles = [] } = params;
    const targets: string[] = [];

    const roots = globWatchRoots(args);
    // A cloud assembly is watched whole: its manifests and assets change along with
    // its templates on every `cdk synth`.
    for (const source of sources) {
        if (source.kind === 'file' && source.machine !== undefined) {
            roots.push(source.machine.assembly);
        }
    }
    targets.push(...roots);

    // A source already covered by one of those roots is not listed again, or one save
    // would render twice. The test is per source rather than per batch: suppressing
    // every literal input because *some* pattern was a glob meant
    // `sfn-diagram 'machines/*.asl.json' extra/other.asl.json --watch` silently
    // stopped watching the literal.
    for (const source of sources) {
        if (source.kind !== 'file' || source.machine !== undefined) continue;
        if (!isUnderAnyRoot({ path: source.path, roots })) {
            targets.push(source.path);
        }
    }
    for (const file of templateFiles) {
        if (!isUnderAnyRoot({ path: file, roots })) {
            targets.push(file);
        }
    }

    if (configPath !== null) targets.push(configPath);
    if (args.themeFile !== null) targets.push(args.themeFile);
    if (args.diff !== null && !isStateMachineArn(args.diff)) {
        targets.push(args.diff);
    }
    if (args.execution !== null && !isStateMachineArn(args.execution)) {
        targets.push(args.execution);
    }

    return [...new Set(targets)];
}

/** Parameters for {@link renderResolvedBatch}. */
interface RenderResolvedBatchParams {
    /** The parsed command line. */
    args: CliArgs;
    /**
     * The layout cache for this process. Passed in rather than created here because
     * `--watch` calls this once per pass, and a cache per pass would never hit.
     */
    cache: LayoutCache;
    /** The first --watch pass also records the files read during CDK expansion. */
    onAssemblyFileRead?: (read: { path: string; text: string }) => void;
    /** Passed to every render: see {@link RenderOneInputParams.onTemplateFileRead}. */
    onTemplateFileRead: ((read: TemplateFileRead) => void) | null;
    /**
     * Render only these inputs, or `null` for all of them.
     *
     * `--watch` passes the one path that changed, so a save in a batch of forty
     * re-renders one file rather than forty. Everything batch-wide is still resolved
     * from scratch on each pass: a config file is a few hundred bytes, and re-reading
     * it is both cheaper than caching it and more robust, since a config edit is
     * picked up even if its own watch event was missed.
     */
    only: string[] | null;
    /** The first --watch pass records what it reads until the watches open. */
    readText?: (path: string) => string;
    /** Only files successfully written by this watch may be excluded from later globs. */
    watchOutputs?: Set<string>;
}

/** What one resolve-and-render pass produced. */
interface RenderResolvedBatchResult {
    /** The worst exit code across the inputs rendered. */
    code: number;
    /**
     * The config file this pass loaded, or `null`. Returned so `--watch` can tell a
     * config change (re-render everything) from an input change (re-render one).
     */
    configPath: string | null;
    /**
     * What `--watch` should watch: each literal input, each glob's root directory,
     * the config and theme files, and (once the pass has rendered) each file a template
     * read. Empty when nothing on disk is involved.
     */
    watchTargets: string[];
}

/**
 * Resolve everything that depends on the filesystem, then render.
 *
 * Split out of {@link run} so `--watch` can repeat it: a change to
 * `sfn-diagram.config.*` or a `--theme` file has to re-run the config load and the
 * option merge, which `resolveCliOptions` otherwise does exactly once at startup.
 * The argv-only guards stay in `run`, because nothing they check can change while
 * the process is alive.
 *
 * @param params - The command line, and which inputs to render.
 *
 * @returns The worst exit code, and the paths `--watch` should be watching.
 */
async function renderResolvedBatch(
    params: RenderResolvedBatchParams,
): Promise<RenderResolvedBatchResult> {
    const { args, cache, onTemplateFileRead, only, readText = readTextFile, watchOutputs } =
        params;
    /** Returned alongside every early exit so a failed pass still says what to watch. */
    const watchTargets: string[] = [];

    // Loaded before the remaining semantic checks, because a config file can set
    // `format` and those checks read it. A file's contents being wrong is a runtime
    // failure, not a usage error: EXIT_USAGE is reserved for the command line.
    let configFile: CliConfig | null = null;
    /** Where the config came from, so `--watch` can watch it. */
    let configPath: string | null = null;
    try {
        const loaded = loadCliConfig({
            explicitPath: args.config,
            onWarning: ({ message }) => {
                process.stderr.write(`warning: ${message}\n`);
            },
            readText,
            startDir: process.cwd(),
        });
        configFile = loaded?.config ?? null;
        configPath = loaded?.path ?? null;
    } catch (error) {
        if (!(error instanceof CliConfigError)) throw error;
        process.stderr.write(`Error: ${error.message}\n`);
        return { code: EXIT_FAILURE, configPath, watchTargets };
    }

    // Flags over config over defaults, once, here. Every option read below comes from
    // this object rather than from `args`, so a config value cannot be silently skipped
    // on one output path - `args` no longer carries a usable default to fall back to.
    const options = resolveCliOptions({ args, config: configFile });

    if (
        args.diff !== null &&
        args.execution !== null &&
        options.format !== 'html'
    ) {
        process.stderr.write(combinedOverlayRefusal({ format: options.format }));
        return { code: EXIT_USAGE, configPath, watchTargets };
    }
    if (args.diff !== null && !OVERLAY_FORMATS.includes(options.format)) {
        process.stderr.write(
            `--diff supports --format svg, mermaid or html, not ${options.format}\n`,
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }
    if (args.execution !== null && !OVERLAY_FORMATS.includes(options.format)) {
        process.stderr.write(
            `--execution supports --format svg, mermaid or html, not ${options.format}\n`,
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }
    const pngOnlyFlags = pngOnlyFlagsGiven(args);
    if (pngOnlyFlags.length > 0 && options.format !== 'png') {
        process.stderr.write(
            formatOnlyRefusal({
                flags: pngOnlyFlags,
                format: options.format,
                only: 'png',
            }),
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }
    const htmlOnlyFlags = htmlOnlyFlagsGiven(args);
    if (htmlOnlyFlags.length > 0 && options.format !== 'html') {
        process.stderr.write(
            formatOnlyRefusal({
                flags: htmlOnlyFlags,
                format: options.format,
                only: 'html',
            }),
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }
    // The flag is valid and the build cannot honour it, which still counts as usage:
    // the fix is to change the invocation (use the npm package), not the input.
    if (
        options.format === 'png' &&
        !args.check &&
        readBuildInfo()?.standalone
    ) {
        process.stderr.write(
            '--format png is not available in the standalone binary: the native ' +
                'rasterizer it needs cannot be bundled into a single-file executable. ' +
                'Use the npm package instead ' +
                '(npx --package sfn-diagram --package @resvg/resvg-js sfn-diagram …).\n',
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }
    // Same reasoning as --format png above: the flag is valid and this build cannot
    // honour it. A compiled binary has no node_modules to load an optional peer
    // from, and bundling the AWS SDK into all five platform binaries to serve one
    // flag is a cost every user pays and few would use.
    // `--diff <arn>` is the same AWS call by another flag, so it has to be refused
    // here too. Left out, the binary contradicted both its own --from-aws refusal and
    // the documented limitation.
    if (readsFromAws(args) && readBuildInfo()?.standalone) {
        process.stderr.write(
            '--from-aws is not available in the standalone binary: the AWS SDK it ' +
                'needs is not included in the single-file executable. Use the npm ' +
                'package instead (npx --package sfn-diagram --package ' +
                '@aws-sdk/client-sfn sfn-diagram --from-aws …).\n',
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }
    // `--out-dir` names the destination just as well as `-o` does, and PNG is one of
    // the formats OUTPUT_EXTENSIONS covers, so demanding `-o` here made batch PNG
    // impossible while the extension map, a unit test and the guide all offered it.
    if (
        options.format === 'png' &&
        !args.check &&
        !args.output &&
        args.outDir === null
    ) {
        process.stderr.write(
            '--output or --out-dir is required when --format is png\n',
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }

    // With no input argument, loadSource falls through to readStdin(). On a terminal
    // that stdin never ends, so a bare invocation would block forever - print usage
    // instead. An explicit `-` still reads stdin: the user asked for it, and
    // `--from-aws` means there is nothing to read from stdin at all.
    if (
        args.inputs.length === 0 &&
        args.fromAws.length === 0 &&
        process.stdin.isTTY
    ) {
        process.stderr.write(HELP_TEXT);
        return { code: EXIT_USAGE, configPath, watchTargets };
    }

    // There is no coherent "re-render to stdout": a pipe consumer would get one
    // diagram per tick concatenated, with no way to tell where one ended.
    if (args.follow && args.output === null && args.outDir === null) {
        process.stderr.write(
            '--follow needs --output or --out-dir: it rewrites one file as the ' +
                'execution progresses, and stdout cannot be rewritten\n',
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }

    if (args.output !== null && args.outDir !== null) {
        process.stderr.write(
            '-o and --out-dir cannot be combined; -o names one file, --out-dir a directory\n',
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }

    // `--check` lints and writes nothing, so a destination is as contradictory here
    // as `--output` already was. Left unchecked it exited 0 having produced neither
    // a diagram nor a complaint.
    if (args.check && args.outDir !== null) {
        process.stderr.write(
            '--check lints the input only; it cannot be combined with --out-dir\n',
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }

    if (args.preserveTree && args.outDir === null) {
        process.stderr.write(
            '--preserve-tree needs --out-dir: it mirrors the input directories inside it\n',
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }

    if (args.preserveTree && args.fromAws.length > 0) {
        process.stderr.write(
            '--preserve-tree mirrors input directories; --from-aws inputs have none\n',
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }

    // Globs are expanded before the count-dependent checks below, so a pattern matching
    // two files is treated the same as two positionals.
    let sources: CliInputSource[];
    if (args.fromAws.length > 0) {
        // Already validated in parseArgs, so this cannot throw here.
        sources = args.fromAws.map((value) => ({
            arn: parseStateMachineArn({ flag: '--from-aws', value }),
            kind: 'aws' as const,
        }));
    } else if (args.inputs.length === 0) {
        sources = [{ kind: 'stdin' as const }];
    } else {
        sources = [];
        try {
            const expanded = expandInputs({
                cwd: process.cwd(),
                excludeMatch: watchOutputs?.size
                    ? (path) => watchOutputs.has(watchOutputKey(path))
                    : undefined,
                patterns: args.inputs,
            });
            for (const path of expanded) {
                if (path === '-') {
                    sources.push({ kind: 'stdin' });
                    continue;
                }
                // A directory that is not a cloud assembly stays a plain path and fails
                // on its own, so one stray directory doesn't stop the rest of a batch.
                const machines = isDirectory(path)
                    ? expandCloudAssembly({
                          directory: path,
                          onRead: params.onAssemblyFileRead,
                          resource: args.resource,
                      })
                    : null;
                if (machines === null) {
                    sources.push({ kind: 'file', path });
                } else {
                    sources.push(
                        ...machines.map((machine) => ({
                            kind: 'file' as const,
                            machine,
                            path: machine.templatePath,
                        })),
                    );
                }
            }
        } catch (error) {
            if (!(error instanceof CliInputError)) throw error;
            // A pattern that matched nothing, or a cloud assembly that cannot be read,
            // is about the filesystem, not the command line.
            process.stderr.write(`Error: ${error.message}\n`);
            return { code: EXIT_FAILURE, configPath, watchTargets };
        }
    }

    const machines = sources.flatMap((source) =>
        source.kind === 'file' && source.machine !== undefined ? [source.machine] : [],
    );
    if (machines.length > 0) {
        const refusal =
            args.diff !== null
                ? "--diff takes one template or ASL file, not a cloud assembly directory; pass the stack's template with --resource\n"
                : args.execution !== null
                  ? "--execution takes one template or ASL file, not a cloud assembly directory; pass the stack's template with --resource\n"
                  : args.preserveTree
                    ? '--preserve-tree mirrors input directories; outputs from a cloud assembly are named by construct path instead\n'
                    : null;
        if (refusal !== null) {
            process.stderr.write(refusal);
            return { code: EXIT_USAGE, configPath, watchTargets };
        }
    }
    /** Turns a refusal of several inputs into advice on picking one machine of an assembly. */
    const withMachineHint = (message: string): string => {
        // With another input alongside, picking one machine would not make it one input.
        if (machines.length === 0 || machines.length !== sources.length) return `${message}\n`;
        if (args.resource === null) {
            return `${message}; pass --resource to pick one state machine from a cloud assembly\n`;
        }
        const names = machines.map((machine) => machine.name).join(', ');
        return `--resource '${args.resource}' matches ${machines.length} state machines in the cloud assembly: ${names}; pass --out-dir to render them all, or one of those names as --resource to pick one\n`;
    };

    // There is no filename to derive an output name from when the definition arrives
    // on stdin. Left unchecked, a bare `-` wrote a file called `-.svg` and a piped
    // invocation ignored --out-dir while still creating the directory. An ARN
    // satisfies this: its state machine name is the filename.
    if (
        args.outDir !== null &&
        sources.some((source) => source.kind === 'stdin')
    ) {
        process.stderr.write(
            '--out-dir needs a named input; stdin has no filename to derive one from\n',
        );
        return { code: EXIT_USAGE, configPath, watchTargets };
    }

    if (sources.length > 1) {
        if (sources.some((source) => source.kind === 'stdin')) {
            process.stderr.write(
                'stdin cannot be one of several inputs; there is only one stdin\n',
            );
            return { code: EXIT_USAGE, configPath, watchTargets };
        }
        if (args.output !== null) {
            process.stderr.write(
                withMachineHint(
                    '-o takes a single output file; use --out-dir for more than one input',
                ),
            );
            return { code: EXIT_USAGE, configPath, watchTargets };
        }
        if (args.outDir === null && !args.check) {
            process.stderr.write(
                withMachineHint('--out-dir is required for more than one input'),
            );
            return { code: EXIT_USAGE, configPath, watchTargets };
        }
        if (args.diff !== null) {
            process.stderr.write(
                '--diff compares one definition against one baseline; pass a single input\n',
            );
            return { code: EXIT_USAGE, configPath, watchTargets };
        }
        if (args.execution !== null) {
            process.stderr.write(
                '--execution overlays one run on one definition; pass a single input\n',
            );
            return { code: EXIT_USAGE, configPath, watchTargets };
        }
    }

    let planned: PlannedOutput[] | null = null;
    if (args.outDir !== null && !args.check) {
        if (existsSync(args.outDir) && !statSync(args.outDir).isDirectory()) {
            process.stderr.write(
                `--out-dir is not a directory: ${args.outDir}\n`,
            );
            return { code: EXIT_USAGE, configPath, watchTargets };
        }
        try {
            planned = planOutputPaths({
                format: options.format,
                outDir: args.outDir,
                sources: sources.map((source) =>
                    // A cloud assembly machine is named after its construct path.
                    source.kind === 'file' && source.machine !== undefined
                        ? {
                              label: describeSource(source),
                              nameSource: source.path,
                              stem: source.machine.outputStem,
                          }
                        : {
                              label: describeSource(source),
                              // A file names its output after its path; an ARN after the
                              // state machine, since an ARN's colons cannot be a filename.
                              nameSource:
                                  source.kind === 'aws'
                                      ? source.arn.outputName
                                      : describeSource(source),
                          },
                ),
                // Rooted at the command line, not the matches, so `--watch` re-runs
                // and a newly matched file never move the other outputs.
                treeRoot: args.preserveTree
                    ? commonInputRoot({
                          cwd: process.cwd(),
                          patterns: args.inputs,
                      })
                    : undefined,
            });
        } catch (error) {
            if (!(error instanceof CliInputError)) throw error;
            // A collision, or inputs with no shared root, is a property of the
            // invocation, not of any file's contents.
            process.stderr.write(`Error: ${error.message}\n`);
            return { code: EXIT_USAGE, configPath, watchTargets };
        }
        // Created only once the batch is known to be renderable, so a rejected batch
        // leaves no directory behind. Under --preserve-tree that includes each output's
        // own subdirectory, which neither output writer creates.
        const outDirPath = resolve(args.outDir);
        const directories = new Set([
            outDirPath,
            ...planned.map((entry) => dirname(resolve(entry.output))),
        ]);
        for (const directory of directories) {
            try {
                mkdirSync(directory, { recursive: true });
            } catch (error) {
                // A path blocked by a file part-way along (`a.json/nested/out`) used to
                // escape to bin.ts as a raw ENOTDIR with exit 1, which contradicts the
                // clean exit 2 an out-dir that *is* a file already gets.
                const reason =
                    error instanceof Error ? error.message : String(error);
                process.stderr.write(
                    directory === outDirPath
                        ? `Cannot create --out-dir ${args.outDir}: ${reason}\n`
                        : `Cannot create ${join(args.outDir, relative(outDirPath, directory))} inside --out-dir ${args.outDir}: ${reason}\n`,
                );
                return { code: EXIT_USAGE, configPath, watchTargets };
            }
        }
    }

    // `--check` lints rather than drawing, so it needs no theme - and a broken theme
    // file must not fail a lint that would otherwise pass. That was true before the
    // per-input half moved into renderOneInput, where `--check` now lives, so the
    // guard is explicit here rather than implied by an early return.
    let theme: ThemeOption = options.theme;
    if (!args.check && args.themeFile !== null) {
        try {
            const parsed: unknown = JSON.parse(stripBom(readText(args.themeFile)));
            if (
                typeof parsed !== 'object' ||
                parsed === null ||
                Array.isArray(parsed)
            ) {
                throw new Error(
                    'Expected a JSON object describing a custom theme',
                );
            }
            theme = parsed as CustomTheme;
        } catch (error) {
            const reason =
                error instanceof Error ? error.message : String(error);
            process.stderr.write(
                `Error: Cannot read theme file ${args.themeFile}: ${reason}
` +
                    `--theme takes ${BUILT_IN_THEMES.join(', ')}, or a path to a theme JSON file.
`,
            );
            // A file that cannot be read is a runtime failure, the same as an
            // unreadable input or --diff baseline. A misspelled built-in name lands
            // here too and is indistinguishable from a missing path, which is what
            // the second line above is for.
            return { code: EXIT_FAILURE, configPath, watchTargets };
        }
    }

    let baselineSource: string | null = null;
    const baselineIsLive = args.diff !== null && isStateMachineArn(args.diff);
    if (args.diff !== null) {
        try {
            // An ARN and a path are distinguishable with no ambiguity: no path
            // begins `arn:`. This is what makes live-against-live drift work
            // without a second flag.
            baselineSource = isStateMachineArn(args.diff)
                ? await fetchStateMachineDefinition({
                      arn: parseStateMachineArn({
                          flag: '--diff',
                          value: args.diff,
                      }),
                      flag: '--diff',
                  })
                : stripBom(readText(args.diff));
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            // A CliAwsError already names the ARN and says it was a fetch.
            const prefix =
                error instanceof CliAwsError
                    ? ''
                    : 'Failed to read --diff baseline: ';
            process.stderr.write(`${prefix}${message}\n`);
            return { code: EXIT_FAILURE, configPath, watchTargets };
        }
    }

    // Resolved once for the snapshot case. Under --follow it is re-fetched per tick
    // instead, so the loop owns the fetching and this stays null.
    const executionArn =
        args.execution !== null && isStateMachineArn(args.execution)
            ? parseExecutionArn({ flag: '--execution', value: args.execution })
            : null;

    let historySource: string | null = null;
    if (args.execution !== null && !args.follow) {
        try {
            historySource =
                executionArn === null
                    ? readText(args.execution)
                    : JSON.stringify({
                          events: await fetchExecutionHistoryForArn({
                              arn: executionArn,
                          }),
                      });
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            // A CliAwsError already names the ARN and says it was a fetch.
            const prefix =
                error instanceof CliAwsError
                    ? ''
                    : 'Failed to read --execution history: ';
            process.stderr.write(`${prefix}${message}\n`);
            return { code: EXIT_FAILURE, configPath, watchTargets };
        }
    }

    // One entry per source, so the single-input path is the same code as a batch of one.
    // Collected here because this is the first point where the globs have been
    // expanded and the config and theme paths are known. A glob contributes its root
    // directory rather than its matches, so a file created later fires an event too.
    watchTargets.push(...collectWatchTargets({ args, configPath, sources }));

    // A directory event can name dir/b.json for a literal ./dir/b.json, or for Dir/b.json
    // on Windows. Normalise only for matching, keeping the original source and its planned
    // output together.
    const wanted = only === null ? null : new Set(only.map(watchPathKey));
    const work: Array<{ outputPath: string | null; source: CliInputSource }> =
        sources
            .map((source, index) => ({
                outputPath:
                    planned === null ? args.output : planned[index].output,
                source,
            }))
            .filter(
                ({ source }) =>
                    wanted === null || (source.kind === 'file' && wanted.has(watchPathKey(source.path))),
            );

    // The fallback the `--watch` path assumed existed. `only` can name something that
    // is not an input at all: `fs.watch` is documented to report a `null` filename,
    // in which case the event carries the watched *directory*, and a file created
    // under a glob root may simply not match the pattern. Rendering nothing there
    // meant a save that printed "changed" and produced no diagram.
    const selected =
        only !== null && work.length === 0
            ? sources.map((source, index) => ({
                  outputPath:
                      planned === null ? args.output : planned[index].output,
                  source,
              }))
            : work;
    // A batch names its files, and so does a glob even when it expanded to one: the
    // caller chose a pattern rather than a path, so which file was selected is
    // exactly what they do not know. A single literal input needs no label - the
    // reader just typed it.
    // So does a cloud assembly, for the same reason.
    const labelInput =
        work.length > 1 ||
        machines.length > 0 ||
        args.inputs.some((pattern) => hasGlobMagic(pattern));

    // --follow owns its own render loop: one source, one destination, re-rendered
    // until the execution ends. Guards above have already established that
    // `executionArn` is non-null and that there is exactly one output path.
    if (args.follow && executionArn !== null) {
        return {
            code: await runFollow({
                args,
                arn: executionArn,
                baselineIsLive,
                baselineSource,
                cache,
                options,
                outputPath: work[0].outputPath,
                source: work[0].source,
                theme,
            }),
            configPath,
            watchTargets,
        };
    }

    const checkReport: CheckFileReport[] | null =
        args.check && args.checkFormat === 'json' ? [] : null;
    /** The files this pass's templates read, to watch along with everything else. */
    const templateFiles: string[] = [];
    const recordTemplateFileRead = (read: TemplateFileRead): void => {
        templateFiles.push(read.path);
        onTemplateFileRead?.(read);
    };
    let worstCode = EXIT_OK;
    for (const item of selected) {
        // A failing input does not stop the batch: stopping at the first would hide the
        // rest, which is the opposite of what a batch is for.
        const code = await renderOneInput({
            args,
            baselineIsLive,
            baselineSource,
            cache,
            checkReport,
            // The template text the assembly was expanded from, so the machine found is
            // the machine rendered.
            definitionText:
                item.source.kind === 'file' ? (item.source.machine?.template ?? null) : null,
            historySource,
            labelInput,
            onTemplateFileRead: recordTemplateFileRead,
            options,
            outputPath: item.outputPath,
            readText,
            reportStatic: true,
            source: item.source,
            templateFileCache: null,
            theme,
            writeAtomically: false,
        });
        if (code !== EXIT_OK) {
            worstCode = code;
        } else if (item.outputPath !== null) {
            // A planned -o can itself be an input. Record it only after writing,
            // when even a symlink to a newly created output can be resolved.
            watchOutputs?.add(watchOutputKey(item.outputPath));
        }
    }
    if (checkReport !== null) {
        process.stdout.write(`${JSON.stringify({ files: checkReport })}\n`);
    }
    return {
        code: worstCode,
        configPath,
        watchTargets: collectWatchTargets({ args, configPath, sources, templateFiles }),
    };
}

/** Parameters for {@link runFollow}. */
interface RunFollowParams {
    /** The parsed command line, for `--poll-interval` and `--follow-timeout`. */
    args: CliArgs;
    /** The execution to poll. */
    arn: ParsedExecutionArn;
    /** Whether the `--diff` baseline came from AWS. */
    baselineIsLive: boolean;
    /** Contents of `--diff`'s baseline, already read, or `null`. */
    baselineSource: string | null;
    /**
     * Shared by every tick: the definition never changes during a follow, so only a
     * tick that changed an annotation re-runs the layout.
     */
    cache: LayoutCache;
    /** The effective diagram options for this run. */
    options: ResolvedCliOptions;
    /** The single file every tick rewrites. */
    outputPath: string | null;
    /**
     * Where the definition comes from. Read once, before the loop starts; a file the
     * template points at is read on the first tick and reused for the rest.
     */
    source: CliInputSource;
    /** The resolved theme. */
    theme: ThemeOption;
}

/**
 * Poll one execution, rewriting one output file until the run finishes.
 *
 * Ctrl-C aborts the loop between ticks rather than tearing the process down, because
 * `src/bin.ts` deliberately lets Node unwind on its own — a `process.exit()` here
 * would reintroduce the libuv exit-9 assertion that note exists to avoid, and could
 * truncate a write in flight. Writes are atomic for the same reason: whatever is
 * reading the file always sees a complete document.
 *
 * @param params - The execution, the destination, and the render inputs.
 *
 * @returns `EXIT_OK` when the execution reached a terminal status or the user stopped
 *   it, and `EXIT_FAILURE` when a render failed, the fetch failed, or
 *   `--follow-timeout` elapsed first.
 */
async function runFollow(params: RunFollowParams): Promise<number> {
    const {
        args,
        arn,
        baselineIsLive,
        baselineSource,
        cache,
        options,
        outputPath,
        source,
        theme,
    } = params;

    const intervalSeconds = args.pollInterval ?? DEFAULT_POLL_INTERVAL_SECONDS;

    // Both of these are resolved once, before any polling. The definition because
    // stdin can only be drained once and a live one would otherwise cost a
    // DescribeStateMachine per tick; the client because each one carries its own
    // keep-alive agent, so one per tick reuses no connection and strands sockets.
    // A file the template points at (a SAM DefinitionUri, a CDK asset) is read on the
    // first tick and kept in this cache: re-read per tick, one caught mid-save or briefly
    // missing failed that tick, and a failed tick ends the follow.
    const templateFileCache = new Map<string, string>();
    let definitionText: string;
    let client: SFNClient;
    try {
        definitionText = await loadSource({ source });
        client = await createSfnClient({
            flag: '--execution',
            region: arn.region,
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const prefix =
            error instanceof CliAwsError
                ? ''
                : `Failed to read input ${describeSource(source)}: `;
        process.stderr.write(`${prefix}${message}\n`);
        return EXIT_FAILURE;
    }

    const controller = new AbortController();
    const onInterrupt = (): void => controller.abort();
    process.on('SIGINT', onInterrupt);

    process.stderr.write(
        `following ${arn.arn} every ${intervalSeconds}s (Ctrl-C to stop)\n`,
    );

    let ticks = 0;
    try {
        const result = await followExecution({
            fetchHistory: () =>
                fetchExecutionHistoryForArn({ arn, client, flag: '--execution' }),
            intervalMs: intervalSeconds * 1000,
            render: async ({ events }) => {
                ticks += 1;
                return renderOneInput({
                    args,
                    baselineIsLive,
                    baselineSource,
                    cache,
                    // --follow cannot run under --check, so there is no lint report.
                    checkReport: null,
                    definitionText,
                    historySource: JSON.stringify({ events }),
                    // One source, and the reader chose the ARN, so there is nothing
                    // ambiguous for a label to disambiguate.
                    labelInput: false,
                    onTemplateFileRead: null,
                    options,
                    outputPath,
                    // A failed render ends the follow, so the first tick always prints them.
                    reportStatic: ticks === 1,
                    source,
                    templateFileCache,
                    theme,
                    writeAtomically: true,
                });
            },
            signal: controller.signal,
            sleep: createAbortableSleep({ signal: controller.signal }),
            timeoutMs:
                args.followTimeout === null ? null : args.followTimeout * 1000,
        });

        if (result.outcome === 'timedOut') {
            process.stderr.write(
                `--follow-timeout reached after ${args.followTimeout}s; ` +
                    `${arn.arn} was still ${result.status}\n`,
            );
            return EXIT_FAILURE;
        }
        if (result.exitCode !== EXIT_OK) return result.exitCode;
        process.stderr.write(
            result.outcome === 'aborted'
                ? `stopped after ${ticks} update(s); ${arn.arn} was ${result.status}\n`
                : `${arn.arn} ${result.status} after ${ticks} update(s)\n`,
        );
        return EXIT_OK;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // A CliAwsError already names the ARN and says it was a fetch.
        const prefix =
            error instanceof CliAwsError
                ? ''
                : 'Failed to read --execution history: ';
        process.stderr.write(`${prefix}${message}
`);
        return EXIT_FAILURE;
    } finally {
        process.off('SIGINT', onInterrupt);
    }
}

/** Parameters for {@link writeOutput}. */
interface WriteOutputParams {
    /**
     * Write through a temporary file and rename over the target, so a reader never
     * sees a half-written document. Used by `--follow`, which rewrites the same path
     * every couple of seconds while something may well be reading it, and where a
     * Ctrl-C mid-write would otherwise leave a truncated file behind.
     */
    atomic: boolean;
    /** The rendered diagram. */
    content: string;
    /** Destination, or `null` for stdout. */
    outputPath: string | null;
}

/**
 * Write one rendered diagram to its destination.
 *
 * @param params - The content, the destination, and whether to write atomically.
 */
function writeOutput(params: WriteOutputParams): void {
    const { atomic, content, outputPath } = params;
    if (outputPath === null) {
        process.stdout.write(content);
        if (!content.endsWith('\n')) {
            process.stdout.write('\n');
        }
        return;
    }

    const target = resolve(outputPath);
    if (!atomic) {
        writeFileSync(target, content, 'utf-8');
        return;
    }
    // Same directory as the target, so the rename stays on one filesystem and is
    // therefore atomic; a temp dir elsewhere would degrade to a copy.
    const temporary = `${target}.sfn-${process.pid}.tmp`;
    try {
        writeFileSync(temporary, content, 'utf-8');
        renameSync(temporary, target);
    } catch (error) {
        try {
            rmSync(temporary, { force: true });
        } catch {
            // The cleanup is best-effort; the original failure is what matters.
        }
        throw error;
    }
}
