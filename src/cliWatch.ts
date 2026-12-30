/**
 * @module
 *
 * The debounced file watcher behind `sfn-diagram --watch`.
 *
 * Like `cliFollow.ts`, everything the loop touches that is hard to pin down — the
 * watcher itself and the debounce timer — arrives as a parameter, so the batching,
 * the serialisation and the teardown are tested without real filesystem events.
 * That matters more here than usual: `fs.watch` fires a different number of events
 * per platform for the same save, reports the directory rather than the file on
 * Windows, and on some editors reports a rename instead of a change. A test that
 * waited on real events would be asserting the platform, not this code.
 */
import { statSync, watch } from 'node:fs';
import { join } from 'node:path';
import { SKIPPED_DIRECTORIES } from './cliInputs';

/** Directory names whose contents never warrant a re-render. */
const IGNORED_WATCH_SEGMENTS: readonly string[] = SKIPPED_DIRECTORIES;

/** What a watcher hands back, so it can be shut down. */
export interface WatchHandle {
    /** Stop watching. Called for every target when the signal aborts. */
    close: () => void;
}

/** Parameters a {@link WatchFactory} receives. */
export interface WatchFactoryParams {
    /** Called for each change, with the path that changed. */
    onEvent: (params: { path: string }) => void;
    /** The file or directory to watch. */
    target: string;
}

/**
 * How one target is watched. Injected so tests fire events by hand, and so the
 * recursive-directory case can be swapped per platform without touching this file.
 */
export type WatchFactory = (params: WatchFactoryParams) => WatchHandle;

/** Parameters for {@link createFsWatchFactory}. */
export interface CreateFsWatchFactoryParams {
    /**
     * Called when a watcher emits `error` after it was established — a removed
     * directory, or `max_user_watches` exhausted on Linux. Optional, but a caller
     * that omits it gets silence, which is how a watch that never fires looks
     * identical to one with nothing to report.
     */
    onError?: (params: { error: unknown; target: string }) => void;
}

/**
 * Whether a path lies inside a directory no watch should report.
 *
 * Exported for tests: the alternative is a real recursive watch over a temp tree
 * containing `node_modules`, which asserts the platform's event delivery rather than
 * this rule.
 *
 * The same list `expandInputs` skips when walking, applied to events because
 * `fs.watch` has no equivalent.
 *
 * @param path - The event path, in either separator style.
 *
 * @returns `true` when the event should be dropped.
 */
export function isIgnoredPath(path: string): boolean {
    const segments = path.split(/[\\/]/);
    return segments.some((segment) => IGNORED_WATCH_SEGMENTS.includes(segment));
}

/**
 * The real watcher, built on `node:fs`'s `watch`.
 *
 * Directories are watched recursively so a file created later under a glob's root is
 * seen; files are watched directly. `fs.watch` reports a filename relative to the
 * target it was given, and reports `null` for it on some platforms, so the path handed
 * to `onEvent` is rebuilt from the target rather than trusted as absolute.
 *
 * `recursive` is supported on Windows and macOS everywhere, and on Linux from Node 20,
 * below this package's floor, so no fallback is needed.
 *
 * An `error` event is swallowed: a watcher whose directory is removed mid-run should
 * stop reporting, not end the process.
 *
 * @returns A {@link WatchFactory} backed by `fs.watch`.
 *
 * @example
 * ```typescript
 * await watchPaths({ …, watch: createFsWatchFactory() });
 * ```
 */
export function createFsWatchFactory(
    params: CreateFsWatchFactoryParams = {},
): WatchFactory {
    const { onError } = params;
    return ({ onEvent, target }) => {
        const isDirectory = statSyncIsDirectory(target);
        const watcher = watch(
            target,
            { recursive: isDirectory },
            (_event, filename) => {
                // `filename` is relative to `target` for a directory watch, and is the
                // basename (or null) for a file watch, so the usable path is always
                // derived from `target`.
                const path =
                    filename !== null && isDirectory
                        ? join(target, filename.toString())
                        : target;
                // `walkFiles` skips these when expanding a glob, but `fs.watch` does
                // not, so a recursive watch over a project root sees every
                // `node_modules` and `.git` write. That matters twice: ordinary git
                // churn re-arms the debounce indefinitely and can starve a real
                // save's render, and on Linux the extra inotify watches bring
                // `max_user_watches` within reach.
                if (isIgnoredPath(path)) return;
                onEvent({ path });
            },
        );
        watcher.on('error', (error) => {
            // A watched directory can be removed while the run is alive, and on Linux
            // a recursive watch can exhaust `max_user_watches` outright. Ending the
            // process over either would be worse than stopping one watcher - but
            // swallowing it silently left `--watch` printing that it was watching and
            // then never firing, which is the worst of the three.
            onError?.({ error, target });
        });
        return { close: () => watcher.close() };
    };
}

/**
 * Whether a path is a directory, swallowing the error if it has since vanished.
 *
 * @param target - The path to test.
 *
 * @returns `true` when it is a directory that still exists.
 */
function statSyncIsDirectory(target: string): boolean {
    try {
        return statSync(target).isDirectory();
    } catch {
        return false;
    }
}

/** What {@link WatchPathsParams.onChange} receives for one burst. */
export interface WatchChangeParams {
    /**
     * Watch files a render has just read. Repeated targets share one watcher or
     * pending retry. Ignored once the signal has aborted.
     */
    addTargets: (params: { targets: string[] }) => void;
    /** The de-duplicated paths that changed. */
    paths: string[];
}

/** Parameters for {@link watchPaths}. */
export interface WatchPathsParams {
    /** The quiet period, in milliseconds, before a burst is reported. */
    debounceMs: number;
    /**
     * Whether a target has changed since it was last read. Asked once per target, right
     * after its watch opens: a save that landed between the read and the watch fires no
     * event, so a `true` is reported as a change. Omit when nothing was read beforehand.
     */
    hasChanged?: (params: { target: string }) => boolean;
    /** Called with the de-duplicated paths from one burst. Never called concurrently. */
    onChange: (params: WatchChangeParams) => Promise<void>;
    /**
     * Report a missing target once while retrying, or a failure that ends its watch.
     */
    onWatchError?: (params: { error: unknown; retrying: boolean; target: string }) => void;
    /** Aborted to stop watching and close every watcher. */
    signal: AbortSignal;
    /**
     * Schedules a debounce or retry. Injected so tests need no real timer; the default
     * is `setTimeout`. Returns a function that cancels the pending run.
     */
    schedule?: (run: () => void, ms: number) => () => void;
    /** Files and directories to watch. */
    targets: string[];
    /** How to watch one target. */
    watch: WatchFactory;
}

/**
 * Watch a set of files and directories, reporting each settled burst of changes once.
 *
 * Four properties the callers depend on:
 *
 * - **Bursts collapse.** One save produces several events; without debouncing it
 *   re-rendered once per event.
 * - **`onChange` never overlaps itself.** A render is asynchronous and writes a file;
 *   two interleaved renders would race on the same output. A burst arriving mid-render
 *   is queued and run once the current one finishes, so no change is dropped either.
 * - **A throwing `onChange` does not stop the watch.** While a file is being edited it
 *   is routinely invalid for a moment, and a watcher that died on the first unparseable
 *   save would be useless.
 * - **A save made while a watch was being opened is reported,** for any target `hasChanged`
 *   knows about.
 *
 * @param params - The targets, the watcher, the debounce and the change handler.
 *
 * @returns A promise that resolves once the signal has aborted and every watcher is
 *   closed.
 *
 * @example
 * ```typescript
 * await watchPaths({
 *     debounceMs: 100,
 *     onChange: async ({ paths }) => { await render(paths); },
 *     signal: controller.signal,
 *     targets: ['machines', 'sfn-diagram.config.json'],
 *     watch: createFsWatchFactory(),
 * });
 * ```
 */
export async function watchPaths(params: WatchPathsParams): Promise<void> {
    const {
        debounceMs,
        hasChanged,
        onChange,
        onWatchError,
        schedule = defaultSchedule,
        signal,
        targets,
        watch,
    } = params;

    const handles: WatchHandle[] = [];
    /** Paths seen since the last reported burst. A Set so one save counts once. */
    let pending = new Set<string>();
    // A holder rather than a bare `let`: the only assignments TypeScript can see
    // linearly are the initialiser and the one in `flush`, so a bare variable narrows
    // to `null` and the cancel below becomes uncallable.
    const scheduled: { cancel: (() => void) | null } = { cancel: null };
    /** The in-flight `onChange`, so a change arriving mid-render waits rather than racing. */
    let running: Promise<void> = Promise.resolve();

    const flush = (): void => {
        scheduled.cancel = null;
        if (signal.aborted || pending.size === 0) return;
        const paths = [...pending];
        pending = new Set();
        // Chained onto whatever is running, so renders are strictly sequential. The
        // catch is on the chain rather than the call so one failure cannot leave the
        // chain permanently rejected.
        // The catch sits on the chain rather than on `onChange(...)`: the type
        // permits a non-async function, and one that throws *synchronously* would
        // make this `then` callback throw, leaving `running` permanently rejected -
        // every later burst skipped, and the final await rejecting out of watchPaths
        // so `--watch` exited non-zero instead of 0.
        running = running
            .then(() => onChange({ addTargets, paths }))
            .catch(() => {
                // Reporting is the caller's business; here it only matters that a
                // failed render does not end the watch.
            });
    };

    const attempted = new Set<string>();
    const retries = new Map<string, () => void>();
    const watchTarget = (target: string): void => {
        if (attempted.has(target)) return;
        attempted.add(target);
        const onEvent = ({ path }: { path: string }): void => {
            if (signal.aborted) return;
            pending.add(path);
            scheduled.cancel?.();
            scheduled.cancel = schedule(flush, debounceMs);
        };
        const open = (delayMs: number): void => {
            try {
                handles.push(watch({ onEvent, target }));
            } catch (error) {
                const code = (error as NodeJS.ErrnoException | null)?.code;
                const retrying = code === 'ENOENT' || code === 'ENOTDIR';
                if (!retrying || delayMs === 0) onWatchError?.({ error, retrying, target });
                if (retrying && !signal.aborted) {
                    // A build may remove a definition for longer than a single save.
                    const nextMs = delayMs === 0 ? 250 : Math.min(delayMs * 2, 5000);
                    retries.set(target, schedule(() => {
                        retries.delete(target);
                        if (!signal.aborted) open(nextMs);
                    }, nextMs));
                }
                return;
            }
            // Recreating a file before its watcher opened produced no event.
            if (delayMs > 0 || hasChanged?.({ target })) onEvent({ path: target });
        };
        open(0);
    };
    const addTargets = (params: { targets: string[] }): void => {
        // The handles are closed once the signal aborts, so a watch opened after that
        // would never be closed.
        if (signal.aborted) return;
        for (const target of params.targets) watchTarget(target);
    };

    for (const target of targets) watchTarget(target);

    await new Promise<void>((done) => {
        if (signal.aborted) {
            done();
            return;
        }
        signal.addEventListener('abort', () => done(), { once: true });
    });

    scheduled.cancel?.();
    for (const cancel of retries.values()) cancel();
    for (const handle of handles) handle.close();
    // Let a render that was already in flight finish writing before returning, so the
    // last file on disk is a complete one.
    await running;
}

/**
 * The default scheduler: a plain `setTimeout`.
 *
 * @param run - The scheduled action.
 * @param ms - How long to wait.
 *
 * @returns A function that cancels the pending run.
 */
function defaultSchedule(run: () => void, ms: number): () => void {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
}
