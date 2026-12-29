// Fails when a published dist/ entry grows past its budget, raw or gzipped.
//
// #199: nothing caught size regressions, and the core entry had quietly reached
// 478 KB raw / 139 KB gzip - the issue's own "~125KB" figure was stale by the time
// it was filed. Most of that is the generated viewer script the entry pulls in
// (151 KB of TypeScript across viewerScript.generated.ts and
// viewerRelayout.generated.ts), which is exactly the kind of growth a budget is
// for: generated code does not get reviewed line by line.
//
// Both numbers are checked. Gzip is what a consumer downloads, raw is what their
// bundler parses, and generated code regresses in the raw direction first because
// it compresses well.
//
// Budgets are measured-plus-headroom, not aspirations: each is about 10% above the
// size at the commit that added this file. To re-measure after a deliberate change:
//   pnpm run build && node scripts/check-bundle-size.mjs
// which prints every entry's headroom, then raise the numbers that need it in the
// same commit that grew them.
//
// Usage:
//   node scripts/check-bundle-size.mjs [--dist dist]
//
// No shebang: like the other scripts here it is imported by its own test, and a
// shebang plus CRLF endings breaks esbuild's shebang-stripping regex on import.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { runAsScript } from './lib/cliScript.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Byte ceilings per published entry, `{ gzip, raw }`.
 *
 * `dist/cli.js` is absent on purpose: `package.json#files` excludes it
 * (`"!dist/cli.js"`), so it ships to nobody. `dist/bin.js` is the CLI consumers
 * actually get, and it is budgeted.
 *
 * The `.cjs` rows were removed when the package went ESM-only (#524). The history below
 * still quotes `.cjs` sizes from when both formats shipped; every `.js` budget is unchanged.
 *
 * Every budget sits roughly 10% above what its entry measured when it was last set.
 * That headroom is the whole mechanism: it absorbs ordinary change and trips on
 * something unexpected. A budget the current build only just fits under has stopped
 * being a gate and become a tripwire for whoever lands next, so when a deliberate
 * growth eats the headroom, the right move is to re-measure and restate the budget in
 * the same commit — not to leave it at 2% and let an unrelated PR take the blame.
 *
 * `bin.js` was last restated at 1,022,000 / 308,000, about 10% above its measurement, when
 * Parallel chains gained an entry hub in the layout (#707), measuring 929,021 raw and
 * 279,925 gzip. That change added about 3,600 bytes raw and 1,000 gzip (DagreLayout ships
 * twice in the CLI), but the build was already at 925,412 / 278,886, within 1.1% of the
 * budget before it.
 *
 * That previous budget, 935,000 / 282,000, was set when the CLI gained `sfn-diagram mcp`
 * (#288), measuring 849,827 raw and 256,047 gzip. That change added 36,601 bytes raw and
 * 11,018 gzip to a build at 813,226 / 245,029, leaving 3.4% gzip headroom. The MCP
 * protocol layer is hand-rolled: bundling the official SDK measured 604-820 KB raw on
 * its own.
 *
 * That previous budget, 908,000 / 265,000, was set when the config file gained the style
 * maps (`customColors`, `nodeOverrides`, `edgeOverrides`) and every field gained a schema
 * fragment and description (#381), measuring 826,239 raw and 241,184 gzip. That change
 * added 11,142 bytes raw and 3,020 gzip, but the build was already at 815,097 / 238,164,
 * 4.7% under the previous budget.
 *
 * That previous budget, 855,000 / 251,000, was set when the CLI gained `--redact-fields`
 * and `--no-raw-state` (#317), measuring 777,334 raw and 227,975 gzip. That change added
 * only 4,966 bytes, but the build was already at 772,368 / 226,627, within 0.6% of the
 * budget before it.
 *
 * The one before, 776,500 / 228,000, was set when the CLI gained Terraform input
 * (#287), which took it from 668,986 to 705,838 raw and from 197,331 to 207,038 gzip:
 * +36,852 bytes, +5.5%. Before that it was 674,000 / 197,500, set after the CLI gained
 * `--from-aws`, `--execution <arn> --follow` and `--watch` (#192, #283, #190), which
 * together took it from 567,677 to 613,128 raw. The AWS SDK is not in that number — it
 * stays an externalised optional peer.
 *
 * `terraform.js`/`terraform.cjs` were set at 39,600 / 11,200 when `sfn-diagram/terraform`
 * arrived (#287), measuring 35,981 raw and 10,161 gzip for terraform.cjs. It is its own entry
 * rather than part of `cfn` so that CloudFormation users do not ship an HCL lexer.
 *
 * `png.js`/`png.cjs` were restated at 234,000 / 69,000 when `edgeStyle: 'orthogonal'`
 * gained real routing (#323), which took png.cjs from 201,658 to 212,407 raw and from
 * 59,348 to 62,343 gzip.
 *
 * `index`, `element`, `element-auto`, `png` and `ci` were last restated, to about 5% above
 * their measurement, when catch edges into a shared handler gained their own lane router
 * (#364): `src/layout/catchLanes.ts` is bundled into every entry that lays out a diagram,
 * which took index.js from 516,479 to 538,656 raw (+4.3%), and to 553,860 once the router
 * gained extra trunks for crowded handlers, per-side routing and targeted collision retries.
 * Most of those entries were already within 3% of their old budget. `bin.js` absorbed the same
 * growth inside the budget set by #287.
 *
 * `cfn.js`/`cfn.cjs` were restated at 14,600 / 4,900 when `DefinitionSubstitutions` gained
 * value resolution and a definition-wide pass (#377), which put cfn.cjs at 13,286 raw and
 * 4,480 gzip against the previous 9,800 / 3,600 budget.
 *
 * `ci.js`/`ci.cjs` were restated at 319,000 / 93,100 when the execution overlay gained
 * redrive handling and a decoder for every failure event (#375), which took ci.cjs from
 * 286,322 to 290,001 raw and from 83,469 to 84,611 gzip. The previous 287,000 / 83,500 left it
 * at 0.0% gzip headroom before that change landed.
 *
 * `png`, `index`, `element`, `element-auto` and `ci` were last restated, to about 5% above
 * their measurement, when the `'auto'` theme, forced-colors chrome and the gathered viewer
 * strings landed (#383). Every diagram-drawing entry carries the new theme classes in
 * `SvgRenderer` and the in-browser relayout bundle, which took index.js from 561,944 to
 * 577,897 raw (+2.8%) and from 164,932 to 168,973 gzip, and pushed png.js past its budget
 * (250,043 to 258,353 raw). The others were left under 1.5% headroom.
 *
 * `element` and `element-auto` were restated, to about 10% above their measurement, when the
 * viewer toolbar gained a PNG export rasterised in the browser (#318). Both carry the viewer
 * controller bundle, which left them at 2.4-2.7% headroom: element.js measured 416,771 raw and
 * 120,039 gzip. `index`, `png` and `ci` stayed above 3% and were left alone.
 *
 * `aws.js`/`aws.cjs` were restated at 3,050 / 1,160 when the history paging loop moved into
 * the SDK-free `src/paginateExecutionHistory.ts` (#341), so the CLI could page without
 * reaching `src/aws.ts` and its static SDK import. The helper and its JSDoc are now inlined
 * next to `fetchExecutionHistory`, which took aws.cjs past the old 2,100 / 1,000 budget to
 * 2,755 raw and 1,053 gzip.
 *
 * `ci.js`/`ci.cjs` were restated, to about 5% above their measurement, when the escapers and
 * node ids began replacing characters XML forbids (#463), on top of the malformed Retry
 * labels (#468) and byte order mark handling (#426) landing the same day. Each fit alone;
 * together they took ci.js to 99,599 gzip against 99,500, and ci.cjs to 343,300 raw and
 * 100,181 gzip.
 *
 * `index` and `ci` were restated, to about 10% above their measurement, when the Mermaid
 * diff and execution overlays began honouring the diagram options plain `generateMermaid`
 * does (#535): both now build through `buildDiagramGraph` with catch handling and collapse,
 * and the execution overlay through the full `computeExecutionStyling`. That took index.js
 * from 597,520 to 600,834 raw and from 175,825 to 176,596 gzip, 0.5% under its budget. ci.js
 * grew more, from 341,780 to 354,122 raw and from 99,830 to 103,194 gzip, because
 * `src/ci/buildReport.ts` calls both overlays even though it does not forward the new
 * options yet. `element` and `element-auto` grew by about 1.9 KB raw and kept 3.9-4.8%
 * headroom, and `png` does not include the overlays, so all three were left alone.
 *
 * `png.js`/`png.cjs` were restated, to about 10% above their measurement, when `SvgRenderer`
 * gained the `idPrefix` option and its validation (#536). png.js measured 270,365 raw and
 * 79,479 gzip on `main`, 0.0% under its gzip budget, and the change took it to 271,595 raw
 * and 79,958 gzip (png.cjs: 272,866 raw, 80,437 gzip). Every other entry kept at least 3.4%
 * headroom and was left alone.
 *
 * `html.js` was added at about 10% above its measurement when the interactive viewer
 * gained its own `sfn-diagram/html` entry (#615): 561,981 raw and 166,277 gzip.
 *
 * `index.js` was cut to about 10% above its measurement when the viewer then left the root
 * entry (#615). Its controller and relayout strings were most of the root: index.js went
 * from 608,983 to 364,479 raw and from 179,078 to 105,874 gzip. The old budget sat about
 * 80% above the new size, so it would have let the root regrow that far unnoticed.
 *
 * `html.js` was restated to about 10% above its measurement when the viewer controller
 * string began shipping minified (#550). It went from 562,080 to 522,611 raw and from
 * 166,340 to 161,498 gzip.
 *
 * `element` and `element-auto` were restated to about 10% above their measurement when
 * edge paths stopped importing d3-shape and the port, with its ISC notice, was inlined
 * instead. Consumers bundle less overall, but the entry file itself grew: element.js
 * went from 443,074 to 446,509 raw and from 128,574 to 129,793 gzip, leaving 1.7% gzip
 * headroom against a budget that had already been at 2.6%.
 *
 * `cfn.js` was restated to about 10% above its measurement when `extractAslFromTemplate`
 * began matching CDK construct paths (#511). Recomputing CDK's hashed logical IDs needs an
 * MD5, and `sfn-diagram/cfn` can't use `node:crypto`, so an in-house RFC 1321 one ships with
 * the matcher. The entry keeps its JSDoc, which is most of the growth: cfn.js went from 13,818
 * to 23,914 raw and from 4,768 to 8,552 gzip.
 *
 * `cfn.js` was restated again, to about 10% above its measurement, when
 * `extractAslFromTemplate` gained a `readFile` callback for SAM `DefinitionUri` files (#421).
 * Reading a file the template's author picked brought a structure check that runs before
 * substitution, parse errors that never quote the file, and a network-path refusal. That took
 * cfn.js from 23,914 to 27,880 raw and from 8,552 to 9,621 gzip.
 *
 * `cfn.js` was restated a third time, to about 10% above its measurement, when the same
 * `readFile` callback learned to read a CDK `DefinitionBody.fromFile` asset through the
 * `<stack>.assets.json` beside the template (#512): the manifest lookup, its error wording, and
 * the asset's own path checks. That took cfn.js from 27,880 to 32,524 raw and from 9,621 to
 * 10,772 gzip; about 1.7 KB raw of the growth is JSDoc.
 *
 * `cfn.js` was restated a fourth time, to about 10% above its measurement, when a nested stack
 * template's asset began to be found through the cloud assembly `manifest.json` beside it
 * (#690). That brought in the manifest reader the `cdk.out` directory input already used, the
 * search for the stack whose asset manifest lists the nested template, and three new error
 * messages, all with their JSDoc. That took cfn.js from 33,307 to 39,966 raw and from 10,942 to
 * 12,390 gzip.
 *
 * `png` and `ci` were restated, to about 5% above their measurement, when string definitions
 * began to accept unquoted `${...}` DefinitionSubstitutions placeholders (#722). The
 * placeholder-tolerant parser sits under `parseAslSource`, so it lands in every entry; with
 * its JSDoc it added about 3 KB raw and 1 KB gzip each. png.js, already at 0.2% gzip headroom,
 * measured 300,226 raw and 88,688 gzip, and ci.js 389,333 raw and 113,634 gzip. The other
 * entries kept at least 0.7% gzip headroom (terraform) and were left alone.
 *
 * `index.js` was restated, to about 5% above its measurement, when the layout began keeping
 * container boxes clear of their neighbours across the flow as well as along it (#716). The
 * second clearance plan, with its JSDoc, took it from 392,335 to 395,927 raw and from 114,211
 * to 115,197 gzip, 1.1% under its budget. The other entries that lay out a diagram kept at
 * least 2.6% headroom and were left alone.
 *
 * `png` and `html` were restated, to about 5% above their measurement, when the layout began
 * ranking a container's catch handler after the container (#744). Choosing which of those
 * edges dagre gets, with its JSDoc, took png.js from 303,936 to 314,866 raw and from 89,739 to
 * 92,629 gzip, 0.0% under its raw budget, and html.js, which also ships the layout inside its
 * relayout script, from 559,150 to 574,046 raw and from 172,901 to 176,779 gzip. The other
 * entries that lay out a diagram kept at least 1% headroom and were left alone.
 *
 * `ci` and `index` were restated, to about 10% above their measurement, ahead of four small
 * fixes (#760-#763). ci.js measured 408,614 raw and 118,554 gzip on `main`, 0.1% under its raw
 * budget, so three of the four failed the check for adding as little as 550 bytes. index.js
 * measured 410,828 raw and 118,903 gzip, and would have been left 136 bytes under its raw
 * budget with all four merged. The other entries kept their budgets.
 */
export const BUNDLE_BUDGETS = {
    'aws.js': { gzip: 1160, raw: 3050 },
    'bin.js': { gzip: 308000, raw: 1022000 },
    'cfn.js': { gzip: 13650, raw: 44000 },
    'ci.js': { gzip: 130400, raw: 449500 },
    'element-auto.js': { gzip: 143000, raw: 492000 },
    'element.js': { gzip: 143000, raw: 491500 },
    'html.js': { gzip: 185600, raw: 603000 },
    'index.js': { gzip: 130800, raw: 452000 },
    'png.js': { gzip: 97300, raw: 331000 },
    'terraform.js': { gzip: 11200, raw: 39600 },
};

/**
 * @typedef {object} MeasureDistParams
 * @property {string} distDir - Directory holding the built entries.
 * @property {Record<string, {gzip: number, raw: number}>} [budgets] - Which files to measure.
 */

/**
 * Measure the raw and gzipped size of every budgeted entry that exists.
 *
 * A file that is missing is simply absent from the result - `compareBundleSizes`
 * treats that as a failure rather than a pass, so a build that produced nothing
 * cannot slip through as "under budget".
 *
 * @param {MeasureDistParams} params - Where the build output is.
 * @returns {Record<string, {gzip: number, raw: number}>} Sizes in bytes, per file.
 *
 * @example
 * ```javascript
 * measureDist({ distDir: 'dist' });
 * // { 'index.js': { gzip: 139036, raw: 477795 }, ... }
 * ```
 */
export function measureDist(params) {
    const { budgets = BUNDLE_BUDGETS, distDir } = params;
    /** @type {Record<string, {gzip: number, raw: number}>} */
    const measured = {};

    for (const file of Object.keys(budgets)) {
        const path = join(distDir, file);
        try {
            if (!statSync(path).isFile()) continue;
        } catch {
            continue;
        }
        const contents = readFileSync(path);
        measured[file] = { gzip: gzipSync(contents).length, raw: contents.length };
    }

    return measured;
}

/**
 * @typedef {object} BundleSizeRow
 * @property {number} budget - The ceiling in bytes.
 * @property {string} file - The entry's filename.
 * @property {'gzip' | 'raw'} kind - Which size this row reports.
 * @property {number | undefined} size - The measured size, or undefined when the file is missing.
 */

/**
 * @typedef {object} CompareBundleSizesParams
 * @property {Record<string, {gzip: number, raw: number}>} budgets - Ceilings per entry.
 * @property {Record<string, {gzip: number, raw: number}>} measured - Sizes per entry.
 */

/**
 * Compare measured sizes against their budgets.
 *
 * @param {CompareBundleSizesParams} params - The budgets and the measurements.
 * @returns {{ overBudget: BundleSizeRow[], rows: BundleSizeRow[] }} Every row, and just the failures.
 *
 * @example
 * ```javascript
 * compareBundleSizes({
 *     budgets: { 'index.js': { gzip: 100, raw: 200 } },
 *     measured: { 'index.js': { gzip: 90, raw: 190 } },
 * }).overBudget; // []
 * ```
 */
export function compareBundleSizes(params) {
    const { budgets, measured } = params;
    /** @type {BundleSizeRow[]} */
    const rows = [];

    for (const [file, budget] of Object.entries(budgets)) {
        for (const kind of /** @type {const} */ (['raw', 'gzip'])) {
            rows.push({ budget: budget[kind], file, kind, size: measured[file]?.[kind] });
        }
    }

    // An absent file counts as over budget: a build that emitted nothing must not
    // read as the smallest possible bundle.
    const overBudget = rows.filter((row) => row.size === undefined || row.size > row.budget);

    return { overBudget, rows };
}

/** Format one row as `index.js  raw   477795 / 528000  (9.5% headroom)`. */
function formatRow(row) {
    const label = `${row.file.padEnd(18)} ${row.kind.padEnd(4)}`;
    if (row.size === undefined) return `${label} MISSING from the build output`;

    const headroom = (((row.budget - row.size) / row.budget) * 100).toFixed(1);
    const sizes = `${String(row.size).padStart(7)} / ${String(row.budget).padStart(7)}`;
    return `${label} ${sizes}  (${headroom}% headroom)`;
}

await runAsScript({
    importMetaUrl: import.meta.url,
    options: { dist: { type: 'string' } },
    usage: 'check-bundle-size.mjs [--dist <dir>]',
    main: ({ dist = join(repoRoot, 'dist') }) => {
        const measured = measureDist({ distDir: dist });
        const { overBudget, rows } = compareBundleSizes({
            budgets: BUNDLE_BUDGETS,
            measured,
        });

        for (const row of rows) console.log(formatRow(row));

        if (overBudget.length > 0) {
            for (const row of overBudget) {
                console.error(`::error::${formatRow(row)}`);
            }
            throw new Error(
                `${overBudget.length} bundle size budget(s) exceeded. Either shrink the ` +
                    `entry or raise its budget in scripts/check-bundle-size.mjs, in the ` +
                    `same commit that grew it.`
            );
        }

        console.log(`check-bundle-size: ok (${rows.length / 2} entries)`);
    },
});
