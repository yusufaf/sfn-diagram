import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLAYGROUND_RENDER_EVENT, renderKind, trackRender } from './analytics'
import type { RenderKind } from './analytics'
import { SAMPLES } from './samples'

const INITIAL = SAMPLES.helloWorld
const OTHER_SAMPLE = Object.values(SAMPLES).find((text) => text !== INITIAL)!
const CUSTOM = JSON.stringify({ StartAt: 'Mine', States: { Mine: { End: true, Type: 'Pass' } } })

describe('renderKind', () => {
    it('skips the page-load sample', () => {
        expect(renderKind({ asl: INITIAL, initialAsl: INITIAL, ok: true })).toBeNull()
    })

    it('skips a render that failed', () => {
        expect(renderKind({ asl: '{', initialAsl: INITIAL, ok: false })).toBeNull()
    })

    it('counts another bundled sample as a sample', () => {
        expect(renderKind({ asl: OTHER_SAMPLE, initialAsl: INITIAL, ok: true })).toBe('sample')
    })

    it('counts edited or pasted ASL as custom', () => {
        expect(renderKind({ asl: CUSTOM, initialAsl: INITIAL, ok: true })).toBe('custom')
        expect(renderKind({ asl: `${OTHER_SAMPLE} `, initialAsl: INITIAL, ok: true })).toBe(
            'custom'
        )
    })
})

describe('trackRender', () => {
    afterEach(() => {
        delete window.umami
    })

    it('sends one event per kind per page load', () => {
        const track = vi.fn()
        window.umami = { track }
        const sent = new Set<RenderKind>()
        const view = { format: 'svg', initialAsl: INITIAL, mode: 'definition', ok: true, sent }

        trackRender({ ...view, asl: INITIAL })
        trackRender({ ...view, asl: OTHER_SAMPLE })
        trackRender({ ...view, asl: CUSTOM })
        trackRender({ ...view, asl: `${CUSTOM} ` })
        trackRender({ ...view, asl: OTHER_SAMPLE })

        expect(track.mock.calls).toEqual([
            [PLAYGROUND_RENDER_EVENT, { format: 'svg', kind: 'sample', mode: 'definition' }],
            [PLAYGROUND_RENDER_EVENT, { format: 'svg', kind: 'custom', mode: 'definition' }],
        ])
    })

    it('sends a kind once the tracker loads if it was missing at first', () => {
        const sent = new Set<RenderKind>()
        const view = { format: 'svg', initialAsl: INITIAL, mode: 'definition', ok: true, sent }

        expect(() => trackRender({ ...view, asl: CUSTOM })).not.toThrow()
        expect(sent.size).toBe(0)

        const track = vi.fn()
        window.umami = { track }
        trackRender({ ...view, asl: `${CUSTOM} ` })
        expect(track).toHaveBeenCalledOnce()
        expect(sent).toEqual(new Set(['custom']))
    })
})
