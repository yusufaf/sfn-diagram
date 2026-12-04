# Step Functions Diagram Preview

[![Marketplace](https://img.shields.io/badge/marketplace-sfn--diagram--preview-blue?logo=github)](https://github.com/marketplace/actions/step-functions-diagram-preview) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Comment an **AWS Step Functions diagram** on every pull request that touches an ASL file — with the changes highlighted inline.

```yaml
# .github/workflows/sfn-preview.yml
on:
  pull_request:
    paths: ['**/*.asl.json', '**/*.asl.yaml', '**/*.asl.yml', '**/*.asl']
permissions:
  contents: read
  pull-requests: write   # required to post the comment
jobs:
  preview:
    runs-on: ubuntu-latest
    steps:
      - uses: yusufaf/sfn-diagram-action@v1
```

<a href="https://github.com/yusufaf/sfn-diagram/pull/13#issuecomment-4911865117"><img src="https://raw.githubusercontent.com/yusufaf/sfn-diagram/main/docs/images/action-pr-comment.png" alt="A pull request comment posted by the action: a table listing the added, modified and removed states, above a Mermaid diagram with FraudCheck highlighted green, CheckStock and ChargePayment yellow, and CancelOrder red" width="600"></a>

On each PR the action finds changed ASL files, compares the base and head revisions, and posts (or updates) a single comment containing:

- a per-file **added / modified / removed** summary table,
- a collapsed **🔍 Lint** section whenever the new revision has findings (unreachable states, a Choice without a `Default`, JSONPath fields in a JSONata state, …), and
- a **Mermaid diagram** in which changed states are colour-highlighted — **added = green, modified = yellow, removed = red** — rendered natively by GitHub, so there are no images to host.

Built on the [`sfn-diagram`](https://www.npmjs.com/package/sfn-diagram) library (`generateMermaidDiff`).

## Example

The screenshot above is a [real comment](https://github.com/yusufaf/sfn-diagram/pull/13#issuecomment-4911865117) from a PR that adds a `FraudCheck` step, changes `ChargePayment`, and removes `CancelOrder`. Its diagram is plain Mermaid, which GitHub renders like this:

```mermaid
stateDiagram-v2

    [*] --> ValidateOrder
    ValidateOrder --> CheckStock
    CheckStock --> ChargePayment: $.inStock == true
    CheckStock --> OrderComplete: Default
    ChargePayment --> FraudCheck
    FraudCheck --> ShipOrder
    ShipOrder --> OrderComplete

    OrderComplete --> [*]
    CancelOrder --> [*]

    classDef diffAdded fill:#c8e6c9,stroke:#2e7d32,stroke-width:2px
    classDef diffModified fill:#fff9c4,stroke:#f57f17,stroke-width:2px
    classDef diffRemoved fill:#ffcdd2,stroke:#c62828,stroke-width:2px

    class FraudCheck diffAdded
    class CheckStock diffModified
    class ChargePayment diffModified
    class CancelOrder diffRemoved
```

## Usage

The workflow at the top of this page is the whole setup. No checkout step needed — the action reads file contents through the GitHub API, not the local working tree.

Pin to the moving major tag `@v1` (recommended) or an exact release like `@v1.0.0`.

### Overlay a real execution (optional)

Set `execution-mode` and `state-machine-arn` to add the most recent (or most recent **failed**) execution as a Mermaid overlay beneath the diff. This calls AWS, so configure credentials first. The full workflow:

```yaml
# .github/workflows/sfn-preview.yml
on:
  pull_request:
    paths: ['**/*.asl.json', '**/*.asl.yaml', '**/*.asl.yml', '**/*.asl']

permissions:
  contents: read
  pull-requests: write
  id-token: write          # for OIDC auth to AWS

jobs:
  preview:
    runs-on: ubuntu-latest
    steps:
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: arn:aws:iam::111122223333:role/sfn-diagram-preview
          aws-region: us-east-1
      - uses: yusufaf/sfn-diagram-action@v1
        with:
          execution-mode: latest-failed
          state-machine-arn: arn:aws:states:us-east-1:111122223333:stateMachine:order
```

The overlay is applied only when exactly one ASL file changed in the PR (so the single `state-machine-arn` maps unambiguously). Required IAM: `states:ListExecutions` and `states:GetExecutionHistory`.

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `github-token` | `${{ github.token }}` | Token used to post/update the PR comment |
| `asl-glob` | `**/*.asl.json,**/*.asl.yaml,**/*.asl.yml,**/*.asl` | Comma-separated glob patterns matching ASL files. `.yaml`/`.yml` files are read as YAML, others as JSON |
| `comment-tag` | `sfn-diagram-preview` | Marker used to find and update an existing comment |
| `hide-catch` | `false` | Drop error-handler (Catch) branches from the rendered diagrams. Applies to new/deleted-file diagrams only; a modified file's diff diagram is unaffected |
| `theme` | `light` | Colour theme driving the Mermaid `classDef` styling: `light` or `dark` |
| `layout` | `TB` | Graph layout direction emitted as the Mermaid direction statement: `TB`, `LR`, `RL`, or `BT` |
| `collapse` | `''` | Collapse Parallel/Map containers into a single placeholder node. `true` collapses every container; a comma-separated list of state names collapses only those. Applies to new/deleted-file diagrams only |
| `execution-mode` | `off` | `off`, `latest`, or `latest-failed` — overlay a real execution (needs AWS creds) |
| `state-machine-arn` | `''` | State machine ARN to fetch executions for (required unless `execution-mode: off`) |
| `aws-region` | `''` | Region for the SFN client (defaults to the environment, e.g. `AWS_REGION`) |

## Outputs

| Output | Description |
| --- | --- |
| `changed-count` | Number of changed ASL files matched by `asl-glob` (`0` when none, or when the event is not a pull request) |
| `changed-files` | JSON array of the changed ASL file paths (added, modified, or removed); `"[]"` when none |
| `comment-id` | ID of the PR comment created or updated by this run; empty when no comment was posted |
| `comment-url` | HTML URL of the PR comment created or updated by this run; empty when no comment was posted |

Give the step an `id` to read its outputs downstream, e.g. to skip a later step when nothing changed:

```yaml
- name: Preview Step Functions diagrams
  id: preview
  uses: yusufaf/sfn-diagram-action@v1

- name: Notify on diagram changes
  if: steps.preview.outputs.changed-count != '0'
  run: echo "${{ steps.preview.outputs.changed-count }} ASL file(s) changed"
```

## Notes

- Runs only on `pull_request` events; on other events it no-ops.
- **New** files show a plain diagram, **deleted** files show the last diagram, **changed** files show the highlighted diff.
- The comment is upserted — one comment per PR, updated on each push.
- The execution overlay is **opt-in** (`execution-mode: off` by default) — the action needs no AWS access unless you enable it.

## Source

This repository is the standalone, Marketplace-published build of the action. Development happens in the [`sfn-diagram` monorepo](https://github.com/yusufaf/sfn-diagram) under [`packages/github-action-sfn-diagram`](https://github.com/yusufaf/sfn-diagram/tree/main/packages/github-action-sfn-diagram); the bundled `action.yml` + `dist/` here are synced from it on each release.

## License

MIT — see [LICENSE](LICENSE).
