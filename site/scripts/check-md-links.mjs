#!/usr/bin/env node
// Fails when a built page links to a `.md` file the build doesn't contain.
//
// starlight-page-actions renders a "Markdown" link and a "Copy Markdown" button
// that fetch `<page path>.md`. Those links only exist in the built HTML, so the
// lychee pass in link-check.yml (which reads the source .md/.mdx) never sees
// them. Matching is case-sensitive, as on GitHub Pages: a case-insensitive disk
// on Windows or macOS would otherwise hide a `PngExporter.md` vs
// `pngexporter.md` mismatch.
//
// Usage: node site/scripts/check-md-links.mjs <distDir>

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const MD_HREF = /href="(\/[^"#?]*\.md)"/g;

/**
 * Lists every file under a folder as a forward-slash path relative to it,
 * exactly as the file system spells it.
 *
 * @param {string} dir - The folder to walk.
 * @returns {Promise<string[]>} Relative paths such as `reference/png/classes/pngexporter.md`.
 */
export async function listFiles(dir) {
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    return entries
        .filter((entry) => entry.isFile())
        .map((entry) =>
            path
                .relative(dir, path.join(entry.parentPath, entry.name))
                .split(path.sep)
                .join('/'),
        );
}

/**
 * Finds root-relative `.md` links in built HTML that point at no built file.
 *
 * @param {{ distDir: string }} params - The Astro build output folder.
 * @returns {Promise<{ checked: number, dead: { href: string, page: string }[] }>}
 *   How many distinct links were checked, and one entry per dead link with the
 *   page (relative to `distDir`) that holds it. `dead` is empty when all resolve.
 * @example await findDeadMdLinks({ distDir: 'site/dist' }) // { checked: 198, dead: [] }
 */
export async function findDeadMdLinks({ distDir }) {
    const files = await listFiles(distDir);
    const existing = new Set(files);
    const dead = [];
    let checked = 0;
    for (const page of files.filter((file) => file.endsWith('.html'))) {
        const html = await readFile(path.join(distDir, page), 'utf8');
        const hrefs = new Set(
            [...html.matchAll(MD_HREF)].map(([, href]) => href),
        );
        checked += hrefs.size;
        for (const href of hrefs) {
            if (!existing.has(decodedPath(href))) {
                dead.push({ href, page });
            }
        }
    }
    return { checked, dead };
}

function decodedPath(href) {
    try {
        return decodeURIComponent(href).slice(1);
    } catch {
        return undefined;
    }
}

// Compared by hand rather than with `import.meta.main`, which Node below 22.18
// lacks: there this block would be skipped and the CI step would pass silently.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [distDir] = process.argv.slice(2);
    if (!distDir) {
        console.error('usage: node site/scripts/check-md-links.mjs <distDir>');
        process.exit(2);
    }
    const { checked, dead } = await findDeadMdLinks({ distDir });
    for (const { href, page } of dead) {
        console.log(`::error title=Dead markdown link::${page} links to ${href}`);
    }
    // Zero links means the plugin's markup changed and this check would pass
    // while checking nothing.
    if (checked === 0) {
        console.log('::error title=Dead markdown link::found no .md links to check');
    }
    console.log(`${dead.length} of ${checked} .md links dead`);
    process.exitCode = dead.length || checked === 0 ? 1 : 0;
}
