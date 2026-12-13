import { describe, expect, it } from 'vitest'
import { buildScenes, type Scene } from './scenes'

const scenes = buildScenes()

function sceneByKey<Key extends Scene['key']>(key: Key): Scene & { key: Key } {
    const scene = scenes.find((candidate) => candidate.key === key)
    if (!scene) throw new Error(`No ${key} scene`)
    return scene as Scene & { key: Key }
}

/** Fills of any opaque rectangle covering the whole drawing, which would hide the sheet's grid. */
function backgroundFills(svg: string): string[] {
    const width = /^<svg [^>]*width="([\d.]+)"/.exec(svg)?.[1]
    const height = /^<svg [^>]*height="([\d.]+)"/.exec(svg)?.[1]
    return [...svg.matchAll(/<rect [^>]*>/g)]
        .map(([rect]) => rect)
        .filter((rect) => rect.includes(`width="${width}"`) && rect.includes(`height="${height}"`))
        .map((rect) => /fill="([^"]*)"/i.exec(rect)?.[1] ?? '')
        .filter((fill) => !['none', 'transparent'].includes(fill.toLowerCase()))
}

describe('buildScenes', () => {
    it('builds the four showcase tabs in order', () => {
        expect(scenes.map((scene) => scene.key)).toEqual(['render', 'diff', 'execution', 'template'])
    })

    it('renders every scene for both site themes, on a transparent background', () => {
        for (const scene of scenes) {
            expect(scene.diagram.light).toMatch(/^<svg /)
            expect(scene.diagram.dark).toMatch(/^<svg /)
            expect(scene.diagram.light).not.toBe(scene.diagram.dark)
            expect(backgroundFills(scene.diagram.light)).toEqual([])
            expect(backgroundFills(scene.diagram.dark)).toEqual([])
        }
    })

    it('uses no element id twice across the eight inlined diagrams', () => {
        const ids = scenes
            .flatMap((scene) => [scene.diagram.light, scene.diagram.dark])
            .flatMap((svg) => svg.match(/\sid="[^"]+"/g) ?? [])
        expect(ids.length).toBeGreaterThan(0)
        expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])
    })

    it('reports the changes between the two order revisions', () => {
        expect(sceneByKey('diff').changes).toEqual({
            added: ['NotifyCustomer'],
            modified: ['ChargePayment', 'ShipOrder'],
            removed: ['EmailReceipt'],
        })
    })

    it('summarises the failed run', () => {
        const { run } = sceneByKey('execution')
        expect(run.status).toBe('failed')
        expect(run.failedState).toBe('NotifyCustomer')
        expect(run.error).toBe('SNS.AuthorizationErrorException')
        expect(run.path).toEqual(['ValidateOrder', 'CheckStock', 'ChargePayment', 'ShipOrder', 'NotifyCustomer'])
    })

    it('extracts the state machine from the SAM template', () => {
        const scene = sceneByKey('template')
        expect(scene.diagram.light).toContain('data-state-id="Resize"')
        expect(scene.titleBlock).toContainEqual({ label: 'States', value: '7' })
    })
})
