import { describe, expect, it, vi } from 'vitest';
import type { WatchFactory } from '../src/cliWatch';
import { isIgnoredPath, watchPaths } from '../src/cliWatch';

/**
 * A watcher that records what it was asked to watch and lets a test fire events by
 * hand, so no test depends on real filesystem notifications — which differ per
 * platform, arrive in bursts, and on Windows arrive for the directory rather than
 * the file.
 */
function fakeWatcher() {
    const watched: string[] = [];
    const closed: string[] = [];
    const listeners = new Map<string, (params: { path: string }) => void>();

    const watch: WatchFactory = ({ onEvent, target }) => {
        watched.push(target);
        listeners.set(target, onEvent);
        return {
            close: () => {
                closed.push(target);
                listeners.delete(target);
            },
        };
    };

    return {
        closed,
        /** Fire one change for `path`, attributed to the watcher on `target`. */
        fire: (target: string, path: string) => {
            const listener = listeners.get(target);
            if (listener === undefined) {
                throw new Error(`nothing is watching ${target}`);
            }
            listener({ path });
        },
        watch,
        watched,
    };
}

/** A debounce that fires on the next microtask, so no test waits on a timer. */
const immediateDebounce = {
    debounceMs: 0,
    schedule: (run: () => void) => {
        void Promise.resolve().then(run);
        return () => {};
    },
};

/** Drain the microtask queue so debounced and chained work has run. */
async function settle(): Promise<void> {
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

describe('isIgnoredPath', () => {
    it('drops events inside node_modules and .git', () => {
        // `walkFiles` skips these when expanding a glob; `fs.watch` has no equivalent,
        // so a recursive watch over a project root sees every write in them. Ordinary
        // git churn then re-arms the debounce indefinitely and can starve a real
        // save's render.
        expect(isIgnoredPath('node_modules/pkg/index.js')).toBe(true);
        expect(isIgnoredPath('.git/index.lock')).toBe(true);
        expect(isIgnoredPath('a/b/node_modules/c.json')).toBe(true);
    });

    it('accepts backslash-separated paths, which is what Windows reports', () => {
        expect(isIgnoredPath('a\\.git\\index.lock')).toBe(true);
        expect(isIgnoredPath('machines\\order.asl.json')).toBe(false);
    });

    it('keeps ordinary inputs', () => {
        expect(isIgnoredPath('machines/order.asl.json')).toBe(false);
        expect(isIgnoredPath('order.asl.json')).toBe(false);
    });

    it('does not match a partial segment', () => {
        // `.gitignore` is a real file someone might render next to, and
        // `my-node_modules` is a legitimate directory name.
        expect(isIgnoredPath('.gitignore')).toBe(false);
        expect(isIgnoredPath('my-node_modules/a.json')).toBe(false);
    });

    it('uses the same list the glob walk skips', async () => {
        // Two copies of this list would drift, and the drift would be silent.
        const { SKIPPED_DIRECTORIES } = await import('../src/cliInputs');
        for (const directory of SKIPPED_DIRECTORIES) {
            expect(isIgnoredPath(`${directory}/anything`)).toBe(true);
        }
    });
});

describe('watchPaths', () => {
    it('watches every target it is given', async () => {
        const watcher = fakeWatcher();
        const controller = new AbortController();
        controller.abort();

        await watchPaths({
            ...immediateDebounce,
            onChange: vi.fn(),
            signal: controller.signal,
            targets: ['a.asl.json', 'b.asl.json', 'machines'],
            watch: watcher.watch,
        });

        expect(watcher.watched).toEqual([
            'a.asl.json',
            'b.asl.json',
            'machines',
        ]);
    });

    it('closes every watcher when the signal aborts', async () => {
        const watcher = fakeWatcher();
        const controller = new AbortController();

        const watching = watchPaths({
            ...immediateDebounce,
            onChange: vi.fn(),
            signal: controller.signal,
            targets: ['a.asl.json', 'machines'],
            watch: watcher.watch,
        });
        controller.abort();
        await watching;

        expect(watcher.closed).toEqual(['a.asl.json', 'machines']);
    });

    it('reports the path that changed', async () => {
        const watcher = fakeWatcher();
        const controller = new AbortController();
        const onChange = vi.fn().mockResolvedValue(undefined);

        const watching = watchPaths({
            ...immediateDebounce,
            onChange,
            signal: controller.signal,
            targets: ['a.asl.json'],
            watch: watcher.watch,
        });

        watcher.fire('a.asl.json', 'a.asl.json');
        await settle();
        controller.abort();
        await watching;

        expect(onChange).toHaveBeenCalledWith({
            addTargets: expect.any(Function),
            paths: ['a.asl.json'],
        });
    });

    it('collapses a burst of events into one call', async () => {
        // Editors save in bursts — a write, a truncate, sometimes a temp file and a
        // rename — and every one of those is an event. Without this, one save
        // re-rendered three times.
        const watcher = fakeWatcher();
        const controller = new AbortController();
        const onChange = vi.fn().mockResolvedValue(undefined);

        const watching = watchPaths({
            ...immediateDebounce,
            onChange,
            signal: controller.signal,
            targets: ['a.asl.json'],
            watch: watcher.watch,
        });

        watcher.fire('a.asl.json', 'a.asl.json');
        watcher.fire('a.asl.json', 'a.asl.json');
        watcher.fire('a.asl.json', 'a.asl.json');
        await settle();
        controller.abort();
        await watching;

        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('reports two different paths from one burst together', async () => {
        const watcher = fakeWatcher();
        const controller = new AbortController();
        const onChange = vi.fn().mockResolvedValue(undefined);

        const watching = watchPaths({
            ...immediateDebounce,
            onChange,
            signal: controller.signal,
            targets: ['machines'],
            watch: watcher.watch,
        });

        watcher.fire('machines', 'machines/a.asl.json');
        watcher.fire('machines', 'machines/b.asl.json');
        await settle();
        controller.abort();
        await watching;

        expect(onChange).toHaveBeenCalledWith({
            addTargets: expect.any(Function),
            paths: ['machines/a.asl.json', 'machines/b.asl.json'],
        });
    });

    it('de-duplicates one path reported twice in a burst', async () => {
        const watcher = fakeWatcher();
        const controller = new AbortController();
        const onChange = vi.fn().mockResolvedValue(undefined);

        const watching = watchPaths({
            ...immediateDebounce,
            onChange,
            signal: controller.signal,
            targets: ['machines'],
            watch: watcher.watch,
        });

        watcher.fire('machines', 'machines/a.asl.json');
        watcher.fire('machines', 'machines/a.asl.json');
        await settle();
        controller.abort();
        await watching;

        expect(onChange).toHaveBeenCalledWith({
            addTargets: expect.any(Function),
            paths: ['machines/a.asl.json'],
        });
    });

    it('does not start a second onChange while one is still running', async () => {
        // A render is async and writes a file. An event arriving mid-render must not
        // interleave two renders writing the same output.
        const watcher = fakeWatcher();
        const controller = new AbortController();
        const gates: Array<() => void> = [];
        let running = 0;
        let maxConcurrent = 0;
        const onChange = vi.fn().mockImplementation(async () => {
            running += 1;
            maxConcurrent = Math.max(maxConcurrent, running);
            await new Promise<void>((done) => gates.push(done));
            running -= 1;
        });

        const watching = watchPaths({
            ...immediateDebounce,
            onChange,
            signal: controller.signal,
            targets: ['a.asl.json'],
            watch: watcher.watch,
        });

        watcher.fire('a.asl.json', 'a.asl.json');
        await settle();
        expect(gates).toHaveLength(1);

        // A second burst while the first render is still blocked.
        watcher.fire('a.asl.json', 'a.asl.json');
        await settle();
        // It has not started: still exactly one render in flight.
        expect(gates).toHaveLength(1);
        expect(maxConcurrent).toBe(1);

        // Let the first finish; the queued one may now start.
        gates[0]();
        await settle();
        expect(gates).toHaveLength(2);
        gates[1]();

        controller.abort();
        await watching;
        expect(maxConcurrent).toBe(1);
    });

    it('still runs the queued change after the one in flight finishes', async () => {
        const watcher = fakeWatcher();
        const controller = new AbortController();
        const gates: Array<() => void> = [];
        const seen: string[][] = [];
        const onChange = vi
            .fn()
            .mockImplementation(async ({ paths }: { paths: string[] }) => {
                seen.push(paths);
                await new Promise<void>((done) => gates.push(done));
            });

        const watching = watchPaths({
            ...immediateDebounce,
            onChange,
            signal: controller.signal,
            targets: ['machines'],
            watch: watcher.watch,
        });

        watcher.fire('machines', 'machines/a.asl.json');
        await settle();
        watcher.fire('machines', 'machines/b.asl.json');
        await settle();
        gates[0]();
        await settle();
        gates[1]();

        controller.abort();
        await watching;

        // The second burst was not dropped, and it carried only its own path.
        expect(seen).toEqual([['machines/a.asl.json'], ['machines/b.asl.json']]);
    });

    it('keeps watching when onChange throws', async () => {
        // A render that fails is the normal case while editing: the file is briefly
        // invalid JSON. Watching must survive it.
        const watcher = fakeWatcher();
        const controller = new AbortController();
        const onChange = vi
            .fn()
            .mockRejectedValueOnce(new Error('invalid JSON'))
            .mockResolvedValueOnce(undefined);

        const watching = watchPaths({
            ...immediateDebounce,
            onChange,
            signal: controller.signal,
            targets: ['a.asl.json'],
            watch: watcher.watch,
        });

        watcher.fire('a.asl.json', 'a.asl.json');
        await settle();
        watcher.fire('a.asl.json', 'a.asl.json');
        await settle();
        controller.abort();
        await watching;

        expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('ignores events that arrive after the signal aborted', async () => {
        // Abort and the event can land in the same tick: the handles are not closed
        // until a microtask later, so a watcher can still fire into a loop that is
        // already shutting down. Rendering then would write a file after the run
        // reported it was done.
        const watcher = fakeWatcher();
        const controller = new AbortController();
        const onChange = vi.fn().mockResolvedValue(undefined);

        const watching = watchPaths({
            ...immediateDebounce,
            onChange,
            signal: controller.signal,
            targets: ['a.asl.json'],
            watch: watcher.watch,
        });

        controller.abort();
        // Still watching at this instant, so the event is delivered.
        watcher.fire('a.asl.json', 'a.asl.json');
        await watching;
        await settle();

        expect(onChange).not.toHaveBeenCalled();
    });

    it('drops a burst whose debounce had not fired when the signal aborted', async () => {
        // The other ordering, and the one that actually happens: the event lands, then
        // Ctrl-C arrives inside the debounce window. The guard in the event handler
        // cannot help here because the event was already accepted, so `flush` needs
        // its own check. A `schedule` that is cancellable would mask this, which is
        // why this test keeps the pending run alive.
        const watcher = fakeWatcher();
        const controller = new AbortController();
        const onChange = vi.fn().mockResolvedValue(undefined);
        const pendingRuns: Array<() => void> = [];

        const watching = watchPaths({
            debounceMs: 0,
            onChange,
            schedule: (run) => {
                pendingRuns.push(run);
                return () => {};
            },
            signal: controller.signal,
            targets: ['a.asl.json'],
            watch: watcher.watch,
        });

        watcher.fire('a.asl.json', 'a.asl.json');
        controller.abort();
        await watching;
        // The debounce fires only now, after the abort.
        for (const run of pendingRuns) run();
        await settle();

        expect(onChange).not.toHaveBeenCalled();
    });

    it('survives an onChange that throws synchronously', async () => {
        // The type permits a non-async function, and one that throws before
        // returning a promise would poison the chain: every later burst's `.then`
        // is skipped, so nothing renders again, and the final await rejects out of
        // watchPaths so --watch exits non-zero instead of 0.
        const watcher = fakeWatcher();
        const controller = new AbortController();
        let calls = 0;
        const onChange = ((): Promise<void> => {
            calls += 1;
            if (calls === 1) throw new Error('thrown, not rejected');
            return Promise.resolve();
        }) as (params: { paths: string[] }) => Promise<void>;

        const watching = watchPaths({
            ...immediateDebounce,
            onChange,
            signal: controller.signal,
            targets: ['a.asl.json'],
            watch: watcher.watch,
        });

        watcher.fire('a.asl.json', 'a.asl.json');
        await settle();
        watcher.fire('a.asl.json', 'a.asl.json');
        await settle();
        controller.abort();

        // It neither rejected nor stopped calling onChange.
        await expect(watching).resolves.toBeUndefined();
        expect(calls).toBe(2);
    });

    it('survives a target that cannot be watched', async () => {
        // A path can vanish between expansion and the watch call. Refusing to start
        // the whole watch over one of them would be worse than skipping it.
        const controller = new AbortController();
        controller.abort();
        const problems: string[] = [];

        await watchPaths({
            ...immediateDebounce,
            onChange: vi.fn(),
            onWatchError: ({ target }) => problems.push(target),
            signal: controller.signal,
            targets: ['gone.asl.json', 'here.asl.json'],
            watch: ({ target }) => {
                if (target === 'gone.asl.json') {
                    throw Object.assign(new Error('ENOENT'), {
                        code: 'ENOENT',
                    });
                }
                return { close: () => {} };
            },
        });

        expect(problems).toEqual(['gone.asl.json']);
    });

    describe('addTargets', () => {
        it('watches a target added from onChange', async () => {
            const watcher = fakeWatcher();
            const controller = new AbortController();
            const seen: string[][] = [];

            const watching = watchPaths({
                ...immediateDebounce,
                onChange: async ({ addTargets, paths }) => {
                    seen.push(paths);
                    addTargets({ targets: ['b.json'] });
                },
                signal: controller.signal,
                targets: ['a.json'],
                watch: watcher.watch,
            });

            watcher.fire('a.json', 'a.json');
            await settle();
            expect(watcher.watched).toEqual(['a.json', 'b.json']);
            watcher.fire('b.json', 'b.json');
            await settle();
            controller.abort();
            await watching;

            expect(seen).toEqual([['a.json'], ['b.json']]);
        });

        it('does not watch an added target twice', async () => {
            const watcher = fakeWatcher();
            const controller = new AbortController();

            const watching = watchPaths({
                ...immediateDebounce,
                onChange: async ({ addTargets }) => {
                    addTargets({ targets: ['a.json', 'b.json', 'b.json'] });
                },
                signal: controller.signal,
                targets: ['a.json'],
                watch: watcher.watch,
            });

            watcher.fire('a.json', 'a.json');
            await settle();
            watcher.fire('a.json', 'a.json');
            await settle();
            controller.abort();
            await watching;

            expect(watcher.watched).toEqual(['a.json', 'b.json']);
        });

        it('retries a missing target without another save and keeps watching it', async () => {
            vi.useFakeTimers();
            const watcher = fakeWatcher();
            const controller = new AbortController();
            const problems: string[] = [];
            const seen: string[][] = [];
            let attempts = 0;
            const watching = watchPaths({
                debounceMs: 100,
                onChange: async ({ addTargets, paths }) => {
                    seen.push(paths);
                    addTargets({ targets: ['missing.json'] });
                },
                onWatchError: ({ target }) => problems.push(target),
                signal: controller.signal,
                targets: ['a.json'],
                watch: (params) => {
                    if (params.target === 'missing.json' && ++attempts < 3) {
                        throw Object.assign(new Error('gone'), { code: 'ENOENT' });
                    }
                    return watcher.watch(params);
                },
            });

            try {
                watcher.fire('a.json', 'a.json');
                await vi.advanceTimersByTimeAsync(100);
                expect(attempts).toBe(1);
                await vi.advanceTimersByTimeAsync(5000);
                expect(watcher.watched).toEqual(['a.json', 'missing.json']);
                expect(seen).toEqual([['a.json'], ['missing.json']]);
                expect(problems).toEqual(['missing.json']);

                watcher.fire('missing.json', 'missing.json');
                await vi.advanceTimersByTimeAsync(100);
                expect(seen).toHaveLength(3);
                expect(attempts).toBe(3);
            } finally {
                controller.abort();
                await watching;
                vi.useRealTimers();
            }
            expect(watcher.closed).toEqual(['a.json', 'missing.json']);
        });

        it('cancels pending retries when aborted', async () => {
            vi.useFakeTimers();
            const controller = new AbortController();
            const watch = vi.fn(() => {
                throw Object.assign(new Error('gone'), { code: 'ENOENT' });
            });
            try {
                const watching = watchPaths({
                    debounceMs: 100,
                    onChange: vi.fn(),
                    signal: controller.signal,
                    targets: ['gone.json', 'gone.json'],
                    watch,
                });
                expect(vi.getTimerCount()).toBe(1);
                controller.abort();
                await watching;
                expect(vi.getTimerCount()).toBe(0);
                expect(watch).toHaveBeenCalledTimes(1);
            } finally {
                controller.abort();
                vi.useRealTimers();
            }
        });

        it('does not keep retrying a permission error', async () => {
            const watcher = fakeWatcher();
            const controller = new AbortController();
            const problems: string[] = [];

            const watching = watchPaths({
                ...immediateDebounce,
                onChange: async ({ addTargets }) => {
                    addTargets({ targets: ['bad.json'] });
                },
                onWatchError: ({ target }) => problems.push(target),
                signal: controller.signal,
                targets: ['a.json', 'bad.json'],
                watch: (params) => {
                    if (params.target === 'bad.json') {
                        throw Object.assign(new Error('denied'), { code: 'EACCES' });
                    }
                    return watcher.watch(params);
                },
            });

            watcher.fire('a.json', 'a.json');
            await settle();
            controller.abort();
            await watching;

            expect(problems).toEqual(['bad.json']);
        });

        it('reports an added target that was saved before its watch opened', async () => {
            const watcher = fakeWatcher();
            const controller = new AbortController();
            const seen: string[][] = [];
            const asked: string[] = [];

            const watching = watchPaths({
                ...immediateDebounce,
                hasChanged: ({ target }) => {
                    // Asked only once the watch is open, or a save could still slip between.
                    expect(watcher.watched).toContain(target);
                    asked.push(target);
                    return target === 'saved.json';
                },
                onChange: async ({ addTargets, paths }) => {
                    seen.push(paths);
                    addTargets({ targets: ['saved.json', 'same.json'] });
                },
                signal: controller.signal,
                targets: ['a.json'],
                watch: watcher.watch,
            });

            watcher.fire('a.json', 'a.json');
            await settle();
            await settle();
            controller.abort();
            await watching;

            expect(seen).toEqual([['a.json'], ['saved.json']]);
            expect(asked).toEqual(['a.json', 'saved.json', 'same.json']);
        });

        it('does not ask whether a target that could not be watched has changed', async () => {
            const controller = new AbortController();
            const hasChanged = vi.fn(() => true);

            const watching = watchPaths({
                ...immediateDebounce,
                hasChanged,
                onChange: async () => {},
                signal: controller.signal,
                targets: ['bad.json'],
                watch: () => {
                    throw new Error('ENOENT');
                },
            });
            await settle();
            controller.abort();
            await watching;

            expect(hasChanged).not.toHaveBeenCalled();
        });

        it('ignores targets added after the signal aborted', async () => {
            const watcher = fakeWatcher();
            const controller = new AbortController();
            let release: () => void = () => {};
            const gate = new Promise<void>((done) => {
                release = done;
            });

            const watching = watchPaths({
                ...immediateDebounce,
                onChange: async ({ addTargets }) => {
                    await gate;
                    addTargets({ targets: ['late.json'] });
                },
                signal: controller.signal,
                targets: ['a.json'],
                watch: watcher.watch,
            });

            watcher.fire('a.json', 'a.json');
            await settle();
            controller.abort();
            release();
            await watching;

            expect(watcher.watched).toEqual(['a.json']);
            expect(watcher.closed).toEqual(['a.json']);
        });
    });
});
