import { SAMPLES } from './samples'

/** What a counted render was of: one of the bundled samples, or ASL the visitor wrote or pasted. */
export type RenderKind = 'custom' | 'sample'

/** The Umami tracker the site's `Head.astro` loads. Absent in tests, and when a blocker strips it. */
interface UmamiTracker {
    track: (event: string, data?: Record<string, boolean | number | string>) => void
}

declare global {
    interface Window {
        umami?: UmamiTracker
    }
}

/** The Umami custom event name for a counted playground render. */
export const PLAYGROUND_RENDER_EVENT = 'playground-render'

const SAMPLE_TEXTS: ReadonlySet<string> = new Set(Object.values(SAMPLES))

export interface RenderKindParams {
    /** The ASL text that was rendered. */
    asl: string
    /** The ASL the page loaded with, rendered before the visitor did anything. */
    initialAsl: string
    /** Whether the render produced a diagram rather than an error. */
    ok: boolean
}

/**
 * Decide whether a render counts as use of the playground, and of which kind.
 *
 * @param params - The rendered ASL, the page's initial ASL, and whether it rendered.
 * @returns `'sample'` or `'custom'` for a render worth counting, or `null` to skip it.
 */
export function renderKind(params: RenderKindParams): RenderKind | null {
    const { asl, initialAsl, ok } = params
    // An error is usually half-typed JSON, and the page-load sample renders before the
    // visitor does anything: neither is use.
    if (!ok || asl === initialAsl) return null
    return SAMPLE_TEXTS.has(asl) ? 'sample' : 'custom'
}

export interface TrackRenderParams extends RenderKindParams {
    format: string
    mode: string
    /** The kinds already sent on this page load. Mutated: a sent kind is added. */
    sent: Set<RenderKind>
}

/**
 * Send one `playground-render` event per kind per page load, so a visitor's typing
 * is counted once rather than once per keystroke. `format` and `mode` therefore
 * describe the render that sent the event, not later ones.
 *
 * A kind is marked sent only once the tracker has sent it: the tracker is a
 * `defer` script, so a visitor can act before it has loaded.
 *
 * @param params - The render, the page's initial ASL, the view options, and the kinds sent so far.
 */
export function trackRender(params: TrackRenderParams): void {
    const { format, mode, sent, ...render } = params
    const kind = renderKind(render)
    if (kind === null || sent.has(kind) || !window.umami) return
    window.umami.track(PLAYGROUND_RENDER_EVENT, { format, kind, mode })
    sent.add(kind)
}
