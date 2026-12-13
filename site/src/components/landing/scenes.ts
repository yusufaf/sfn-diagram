import {
    generateDiff,
    generateExecution,
    generateSvg,
    type CustomTheme,
    type ExecutionOutput,
} from 'sfn-diagram'
import { extractAslFromTemplate } from 'sfn-diagram/cfn'
import sfnPackage from 'sfn-diagram/package.json'
import orderBefore from './data/order-before.asl.json?raw'
import orderExecution from './data/order-execution.json?raw'
import order from './data/order.asl.json?raw'
import thumbnailsTemplate from './data/thumbnails.template.yaml?raw'

/** The four tabs of the landing-page showcase, in display order. */
export type SceneKey = 'render' | 'diff' | 'execution' | 'template'

/** A diagram rendered once per site theme. */
export interface ThemedSvg {
    dark: string
    height: number
    light: string
    width: number
}

/** One row of the title block under the drawing. */
export interface TitleBlockField {
    label: string
    value: string
}

interface SceneBase {
    diagram: ThemedSvg
    key: SceneKey
    label: string
    titleBlock: TitleBlockField[]
}

/** A scene whose left pane is a source listing. */
export interface SourceScene extends SceneBase {
    key: 'render' | 'template'
    source: { code: string; lang: 'json' | 'yaml'; title: string }
}

/** The diff scene: the left pane lists what changed. */
export interface DiffScene extends SceneBase {
    changes: { added: string[]; modified: string[]; removed: string[] }
    key: 'diff'
}

/** The execution scene: the left pane summarises one run. */
export interface ExecutionScene extends SceneBase {
    key: 'execution'
    run: { durationMs: number; error: string; failedState: string; path: string[]; status: string }
}

export type Scene = DiffScene | ExecutionScene | SourceScene

/** The library version the page was built against, for the title block. */
export const LIBRARY_VERSION: string = sfnPackage.version

// Diagrams pick up the page's typeface and sit on the sheet's grid instead of a
// filled rectangle.
const FONT_FAMILY = "'IBM Plex Sans', Arial, sans-serif"
const THEMES: Record<'dark' | 'light', CustomTheme> = {
    dark: { background: 'transparent', base: 'dark', fontFamily: FONT_FAMILY },
    light: { background: 'transparent', base: 'light', fontFamily: FONT_FAMILY },
}

interface RenderedSvg {
    height: number
    svg: string
    width: number
}

export interface RenderBothThemesParams {
    /** Renders one diagram for the theme it is given. */
    render: (theme: CustomTheme) => RenderedSvg
}

/**
 * Render a diagram for the light and the dark site theme.
 *
 * `theme: 'auto'` is not used because it follows `prefers-color-scheme`, while the
 * site's theme toggle sets `data-theme` on the root element independently of it.
 *
 * @param params - The render callback.
 * @returns Both SVG strings and the shared size (layout does not depend on colour).
 */
export function renderBothThemes(params: RenderBothThemesParams): ThemedSvg {
    const light = params.render(THEMES.light)
    const dark = params.render(THEMES.dark)
    return { dark: dark.svg, height: light.height, light: light.svg, width: light.width }
}

function countFields(nodeCount: number, edgeCount: number): TitleBlockField[] {
    return [
        { label: 'States', value: String(nodeCount) },
        { label: 'Transitions', value: String(edgeCount) },
    ]
}

function buildRenderScene(): SourceScene {
    const diagram = renderBothThemes({
        render: (theme) => generateSvg({ aslDefinition: order, diagramTitle: 'Order workflow', theme }),
    })
    const { metadata } = generateSvg({ aslDefinition: order })
    return {
        diagram,
        key: 'render',
        label: 'Render',
        source: { code: order.trim(), lang: 'json', title: 'order.asl.json' },
        titleBlock: [...countFields(metadata.nodeCount, metadata.edgeCount), { label: 'Call', value: 'generateSvg' }],
    }
}

function buildDiffScene(): DiffScene {
    let metadata: ReturnType<typeof generateDiff>['metadata'] | undefined
    const diagram = renderBothThemes({
        render: (theme) => {
            const output = generateDiff({ after: order, before: orderBefore, diagramTitle: 'Order workflow, changes', theme })
            metadata = output.metadata
            return output
        },
    })
    if (!metadata) throw new Error('generateDiff returned no metadata')
    return {
        changes: { added: metadata.added, modified: metadata.modified, removed: metadata.removed },
        diagram,
        key: 'diff',
        label: 'Diff',
        titleBlock: [
            ...countFields(metadata.nodeCount, metadata.edgeCount),
            { label: 'Call', value: 'generateDiff' },
        ],
    }
}

function buildExecutionScene(): ExecutionScene {
    let metadata: ExecutionOutput['metadata'] | undefined
    const diagram = renderBothThemes({
        render: (theme) => {
            const output = generateExecution({
                aslDefinition: order,
                diagramTitle: 'Order workflow, one failed run',
                history: orderExecution,
                theme,
            })
            metadata = output.metadata
            return output
        },
    })
    if (!metadata) throw new Error('generateExecution returned no metadata')
    const { entries, endMs, startMs } = metadata.timeline
    const failed = entries.find((entry) => entry.status === 'failed' && entry.stateName === metadata?.failed[0])
    return {
        diagram,
        key: 'execution',
        label: 'Execution',
        run: {
            durationMs: endMs - startMs,
            error: failed?.error ?? '',
            failedState: metadata.failed[0] ?? '',
            path: [...new Set(entries.map((entry) => entry.stateName))],
            status: metadata.executionStatus,
        },
        titleBlock: [
            ...countFields(metadata.nodeCount, metadata.edgeCount),
            { label: 'Call', value: 'generateExecution' },
        ],
    }
}

function buildTemplateScene(): SourceScene {
    const { aslDefinition, resourceId } = extractAslFromTemplate({ template: thumbnailsTemplate })
    const diagram = renderBothThemes({
        render: (theme) => generateSvg({ aslDefinition, diagramTitle: `${resourceId} from a SAM template`, theme }),
    })
    const { metadata } = generateSvg({ aslDefinition })
    return {
        diagram,
        key: 'template',
        label: 'SAM template',
        source: { code: thumbnailsTemplate.trim(), lang: 'yaml', title: 'template.yaml' },
        titleBlock: [
            ...countFields(metadata.nodeCount, metadata.edgeCount),
            { label: 'Call', value: 'extractAslFromTemplate' },
        ],
    }
}

/**
 * Build every showcase scene. Runs at build time in the page's frontmatter, so the
 * shipped page contains finished SVG and no diagram code.
 *
 * @returns The scenes in tab order.
 * @example
 * const scenes = buildScenes()
 * scenes[0].diagram.light // '<svg …'
 */
export function buildScenes(): Scene[] {
    return [buildRenderScene(), buildDiffScene(), buildExecutionScene(), buildTemplateScene()]
}
