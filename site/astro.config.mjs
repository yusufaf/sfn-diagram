// @ts-check
import { readFile, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import react from '@astrojs/react'
import starlight from '@astrojs/starlight'
import { defineConfig } from 'astro/config'
import starlightLlmsTxt from 'starlight-llms-txt'
import starlightPageActions from 'starlight-page-actions'
import starlightTypeDoc, { typeDocSidebarGroup } from 'starlight-typedoc'
import { lowercaseMdFiles } from './scripts/lowercase-md-files.mjs'
import { THIN_REFERENCE_PATH } from './src/thinReferencePath.mjs'

const SITE = 'https://sfn-diagram.dev'

/**
 * Clean up the TypeDoc-generated reference pages after the build.
 *
 * With multiple entry points TypeDoc writes a root `README.md` whose body is empty
 * and whose links all point at per-module readme pages it never emits (the
 * plugin defaults to `readme: 'none'`) — this deletes that orphan page and the
 * `README.md` copy starlight-page-actions makes of it. It lowercases the other
 * reference `.md` file names: the plugin links each page to `<route>.md` using
 * Astro's lowercased route but copies the file under TypeDoc's casing
 * (`PngExporter.md`), which 404s on case-sensitive GitHub Pages. It also
 * rewrites the sitemap Starlight already wrote to drop that same orphan plus
 * every thin per-symbol page, so nothing noindex'd in Head.astro is left in the
 * sitemap contradicting that signal.
 *
 * @returns {import('astro').AstroIntegration} An Astro integration that runs
 *   after Starlight (and its bundled sitemap generation) on build completion.
 */
function cleanUpTypeDocPages() {
    return {
        hooks: {
            'astro:build:done': async ({ dir }) => {
                await rm(new URL('reference/readme/', dir), {
                    force: true,
                    recursive: true,
                })
                await rm(new URL('reference/README.md', dir), { force: true })
                await lowercaseMdFiles({
                    dir: fileURLToPath(new URL('reference/', dir)),
                })

                const sitemapUrl = new URL('sitemap-0.xml', dir)
                let xml
                try {
                    xml = await readFile(sitemapUrl, 'utf8')
                } catch {
                    return
                }
                // Matched non-greedily on the whole `<url>...</url>` block (rather than
                // assuming `<loc>` is its only child) so this keeps working if
                // @astrojs/sitemap ever starts emitting siblings like `<lastmod>`.
                const cleaned = xml.replace(/<url>[\s\S]*?<\/url>/g, (entry) => {
                    const loc = entry.match(/<loc>([^<]*)<\/loc>/)?.[1] ?? ''
                    return loc.endsWith('/reference/readme/') || THIN_REFERENCE_PATH.test(loc)
                        ? ''
                        : entry
                })
                if (cleaned !== xml) {
                    await writeFile(sitemapUrl, cleaned)
                }
            },
        },
        name: 'clean-up-typedoc-pages',
    }
}

export default defineConfig({
    base: '/',
    integrations: [
        react(),
        starlight({
            components: {
                Head: './src/components/Head.astro',
                PageTitle: './src/components/PageTitle.astro',
            },
            customCss: ['./src/styles/custom.css'],
            description:
                'Generate SVG, Mermaid, HTML, and PNG diagrams from AWS Step Functions ASL definitions, CloudFormation/CDK templates, Terraform configs, or live AWS state machines.',
            editLink: {
                baseUrl: 'https://github.com/yusufaf/sfn-diagram/edit/main/site/',
            },
            plugins: [
                starlightTypeDoc({
                    entryPoints: [
                        '../src/index.ts',
                        '../src/html.ts',
                        '../src/png.ts',
                        '../src/aws.ts',
                        '../src/cfn.ts',
                        '../src/terraform.ts',
                        '../src/ci/index.ts',
                        '../src/element/index.ts',
                    ],
                    output: 'reference',
                    sidebar: { collapsed: true, label: 'API Reference' },
                    tsconfig: '../tsconfig.json',
                    typeDoc: {
                        entryPointStrategy: 'resolve',
                        excludeInternal: true,
                        excludePrivate: true,
                        // The generated readme page comes out empty and links to
                        // per-module readmes that are never emitted; the
                        // hand-written reference landing page replaces it.
                        readme: 'none',
                        useCodeBlocks: true,
                    },
                }),
                // `baseUrl` is deliberately omitted: setting it makes this plugin
                // emit its own URL-list llms.txt, which would collide with the
                // richer content-bearing one from starlight-llms-txt below.
                starlightPageActions({
                    actions: {
                        chatgpt: true,
                        claude: true,
                        cursor: true,
                        githubCopilot: true,
                        markdown: true,
                        perplexity: false,
                        t3chat: false,
                        v0: false,
                    },
                    position: 'page-title',
                    prompt:
                        'Read {url} — documentation for sfn-diagram, a library that generates SVG, Mermaid, HTML, and PNG diagrams from AWS Step Functions ASL definitions. Use it to answer my questions about this page.',
                    share: false,
                }),
                starlightLlmsTxt({
                    description:
                        'Generate SVG, Mermaid, HTML, and PNG diagrams from AWS Step Functions ASL (Amazon States Language) definitions, CloudFormation/SAM/CDK templates, Terraform configs, or live AWS state machines. Runs in Node, the browser, and edge runtimes.',
                    details: [
                        'Core (`sfn-diagram`) is platform-agnostic. Only `sfn-diagram/png` and the CLI are Node-only.',
                        'Entry points: `sfn-diagram` (SVG/Mermaid), `sfn-diagram/html` (interactive HTML viewer), `sfn-diagram/png`, `sfn-diagram/aws`, `sfn-diagram/cfn`, `sfn-diagram/terraform`, `sfn-diagram/ci`, `sfn-diagram/element`, `sfn-diagram/element/auto`. JSON files (npm only): `sfn-diagram/package.json`, `sfn-diagram/config.schema.json`.',
                        "sfn-diagram 2.0 is ES modules only and needs Node >= 22.12.0 on Node. Code written for 1.x (`width`/`height`, `pngQuality`, `engine: 'html-to-image'`, `generateHtml` from the root entry) needs the changes in https://sfn-diagram.dev/upgrading-to-v2/; what semver covers is at https://sfn-diagram.dev/compatibility/.",
                    ].join('\n\n'),
                    demote: ['ecosystem/**'],
                    // `exclude` applies to llms-small.txt only — llms-full.txt is
                    // the complete corpus by design. Keeping the exhaustive
                    // TypeDoc reference out of the abridged set leaves it as
                    // usable prose for small context windows.
                    exclude: ['reference/**'],
                    promote: ['introduction', 'comparison', 'installation', 'quick-start', 'guides/**', 'upgrading-to-v2'],
                    optionalLinks: [
                        {
                            description: 'Interactive editor — paste ASL, see the diagram.',
                            label: 'Playground',
                            url: `${SITE}/playground`,
                        },
                        {
                            description: 'Source, issues, and releases.',
                            label: 'GitHub repository',
                            url: 'https://github.com/yusufaf/sfn-diagram',
                        },
                    ],
                    projectName: 'sfn-diagram',
                }),
            ],
            sidebar: [
                {
                    items: [
                        { label: 'Introduction', slug: 'introduction' },
                        { label: 'Comparison', slug: 'comparison' },
                        { label: 'Installation', slug: 'installation' },
                        { label: 'Quick start', slug: 'quick-start' },
                    ],
                    label: 'Getting started',
                },
                {
                    items: [{ autogenerate: { directory: 'guides' } }],
                    label: 'Guides',
                },
                typeDocSidebarGroup,
                {
                    items: [{ autogenerate: { directory: 'ecosystem' } }],
                    label: 'Ecosystem',
                },
                {
                    items: [
                        { label: 'Compatibility policy', slug: 'compatibility' },
                        { label: 'Migrating to 2.0', slug: 'upgrading-to-v2' },
                    ],
                    label: 'Versioning',
                },
            ],
            social: [
                {
                    href: 'https://github.com/yusufaf/sfn-diagram',
                    icon: 'github',
                    label: 'GitHub',
                },
            ],
            title: 'sfn-diagram',
        }),
        cleanUpTypeDocPages(),
    ],
    site: SITE,
})
