import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findDeadMdLinks, listFiles } from './check-md-links.mjs';
import { lowercaseMdFiles, planMdRenames } from './lowercase-md-files.mjs';

describe('planMdRenames', () => {
    it('renames only the file name of an uppercase .md file', () => {
        expect(
            planMdRenames({
                paths: [
                    'png/classes/PngExporter.md',
                    'ci/variables/DEFAULT_ASL_GLOB.md',
                ],
            }),
        ).toEqual([
            {
                from: 'png/classes/PngExporter.md',
                to: 'png/classes/pngexporter.md',
            },
            {
                from: 'ci/variables/DEFAULT_ASL_GLOB.md',
                to: 'ci/variables/default_asl_glob.md',
            },
        ]);
    });

    it('leaves lowercase .md files and other files alone', () => {
        expect(
            planMdRenames({
                paths: ['png/a.md', 'png/classes/PngExporter/index.html'],
            }),
        ).toEqual([]);
    });

    it('never lowercases a folder', () => {
        expect(planMdRenames({ paths: ['Png/Foo.md'] })).toEqual([
            { from: 'Png/Foo.md', to: 'Png/foo.md' },
        ]);
    });

    it('throws when two files would share a lowercase name', () => {
        expect(() =>
            planMdRenames({ paths: ['index/Foo.md', 'index/foo.md'] }),
        ).toThrow(/index\/Foo\.md.*index\/foo\.md|index\/foo\.md.*index\/Foo\.md/);
    });

    it('allows the same name in different folders', () => {
        expect(planMdRenames({ paths: ['a/Foo.md', 'b/Foo.md'] })).toHaveLength(2);
    });
});

describe('lowercaseMdFiles and findDeadMdLinks', () => {
    let dir;

    afterEach(async () => {
        await rm(dir, { force: true, recursive: true });
    });

    async function build(files) {
        dir = await mkdtemp(path.join(tmpdir(), 'md-links-'));
        for (const [file, content] of Object.entries(files)) {
            await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
            await writeFile(path.join(dir, file), content);
        }
    }

    it('reports wrong-case and missing targets, and the rename fixes the case', async () => {
        await build({
            'introduction.md': '# Intro',
            'introduction/index.html': '<a href="/introduction.md">md</a>',
            'reference/png/classes/PngExporter.md': '# PngExporter',
            'reference/png/classes/pngexporter/index.html':
                '<a href="/reference/png/classes/pngexporter.md">md</a>',
            'gone/index.html':
                '<a href="/gone.md">md</a><a href="/bad%zz.md">md</a>',
        });

        const before = await findDeadMdLinks({ distDir: dir });
        expect(before.checked).toBe(4);
        expect(before.dead).toHaveLength(3);
        expect(before.dead).toEqual(
            expect.arrayContaining([
                {
                    href: '/reference/png/classes/pngexporter.md',
                    page: 'reference/png/classes/pngexporter/index.html',
                },
                { href: '/gone.md', page: 'gone/index.html' },
                { href: '/bad%zz.md', page: 'gone/index.html' },
            ]),
        );

        expect(
            await lowercaseMdFiles({ dir: path.join(dir, 'reference') }),
        ).toBe(1);
        expect(await listFiles(dir)).toContain(
            'reference/png/classes/pngexporter.md',
        );
        expect((await findDeadMdLinks({ distDir: dir })).dead).toEqual([
            { href: '/gone.md', page: 'gone/index.html' },
            { href: '/bad%zz.md', page: 'gone/index.html' },
        ]);
    });
});
