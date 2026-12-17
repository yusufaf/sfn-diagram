// starlight-page-actions links each page to `<route>.md`, and Astro lowercases
// routes, but the plugin copies Markdown under its source file name. TypeDoc
// names its files after symbols (`PngExporter.md`), so on case-sensitive
// GitHub Pages every API reference page's "Markdown" link and "Copy Markdown"
// button 404. Renaming those files to lowercase after the build makes the links
// resolve.

import { rename } from 'node:fs/promises';
import path from 'node:path';
import { listFiles } from './check-md-links.mjs';

/**
 * Decides which `.md` files to rename so each file name is lowercase. Only the
 * file name changes, never a folder, since a folder rename would move every
 * other path under it.
 *
 * @param {{ paths: string[] }} params - Forward-slash file paths as the file
 *   system spells them, e.g. from `listFiles`. Non-`.md` paths are ignored.
 * @returns {{ from: string, to: string }[]} The renames to perform, for `.md`
 *   files whose name has uppercase letters. Empty when nothing needs renaming.
 * @throws {Error} When two `.md` paths would end up with the same lowercased
 *   name (e.g. `Foo.md` and `foo.md` in one folder), naming both, because one
 *   rename would overwrite the other.
 * @example planMdRenames({ paths: ['png/classes/PngExporter.md', 'png/a.md'] }) // [{ from: 'png/classes/PngExporter.md', to: 'png/classes/pngexporter.md' }]
 */
export function planMdRenames({ paths }) {
    const byTarget = new Map();
    for (const from of paths.filter((file) => file.endsWith('.md'))) {
        const to = path.posix.join(
            path.posix.dirname(from),
            path.posix.basename(from).toLowerCase(),
        );
        const clash = byTarget.get(to);
        if (clash) {
            throw new Error(
                `${clash} and ${from} would both be renamed to ${to}`,
            );
        }
        byTarget.set(to, from);
    }
    return [...byTarget]
        .filter(([to, from]) => to !== from)
        .map(([to, from]) => ({ from, to }));
}

/**
 * Renames every `.md` file under a folder to its lowercase file name.
 *
 * @param {{ dir: string }} params - The folder to walk, e.g. `dist/reference`.
 * @returns {Promise<number>} How many files were renamed.
 */
export async function lowercaseMdFiles({ dir }) {
    const renames = planMdRenames({ paths: await listFiles(dir) });
    for (const { from, to } of renames) {
        await rename(path.join(dir, from), path.join(dir, to));
    }
    return renames.length;
}
