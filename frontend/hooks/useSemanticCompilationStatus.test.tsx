// @vitest-environment jsdom
// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	RESET_WATCH_MS,
	type SemanticCompilationStatus,
	useSemanticCompilationStatus,
} from './useSemanticCompilationStatus';

const POLL_MS = 5_000;
const WATCH_MS = 30_000;

// Full response shape of GET /api/semantic-compilation/status.
const idle = (
	lastSuccessAt: string | null = '2026-12-19T06:00:00Z',
): SemanticCompilationStatus => ({
	calculated: true,
	running: false,
	last_success_at: lastSuccessAt,
	last_failure_at: null,
});
const running = (
	lastSuccessAt: string | null = '2026-12-19T06:00:00Z',
): SemanticCompilationStatus => ({
	calculated: true,
	running: true,
	last_success_at: lastSuccessAt,
	last_failure_at: null,
});

/** A fetchStatus double that answers from a script, repeating the last entry. */
const scripted = (...responses: Array<SemanticCompilationStatus | Error>) => {
	let call = 0;
	return vi.fn(async () => {
		const next = responses[Math.min(call, responses.length - 1)];
		call += 1;
		if (next instanceof Error) throw next;
		return next;
	});
};

// Lets the pending fetch promise settle and React commit the state it sets.
const flush = async () => {
	await act(async () => {
		await Promise.resolve();
	});
};
const advance = async (ms: number) => {
	await act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});
};

const setVisibility = (state: 'visible' | 'hidden') => {
	Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
	document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
	vi.useFakeTimers();
	Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
afterEach(() => {
	vi.useRealTimers();
});

describe('useSemanticCompilationStatus', () => {
	it('loads the status once on mount', async () => {
		const fetchStatus = scripted(idle());
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();

		expect(fetchStatus).toHaveBeenCalledTimes(1);
		expect(result.current.running).toBe(false);
		expect(result.current.lastSuccessAt).toBe('2026-12-19T06:00:00Z');
		expect(result.current.lastFailureAt).toBeNull();
		expect(result.current.stale).toBe(false);
	});

	it('flips from running to finished without a reload once the run ends (the reported bug)', async () => {
		const fetchStatus = scripted(running(), running(), idle('2026-12-19T06:57:38Z'));
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();
		expect(result.current.running).toBe(true);

		await advance(POLL_MS);
		expect(result.current.running).toBe(true);

		await advance(POLL_MS);
		expect(result.current.running).toBe(false);
		expect(result.current.lastSuccessAt).toBe('2026-12-19T06:57:38Z');
		expect(fetchStatus).toHaveBeenCalledTimes(3);
	});

	it('stops polling once the run has finished', async () => {
		const fetchStatus = scripted(running(), idle('2026-12-19T06:57:38Z'));
		renderHook(() => useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }));
		await flush();
		await advance(POLL_MS);
		expect(fetchStatus).toHaveBeenCalledTimes(2);

		await advance(POLL_MS * 10);
		expect(fetchStatus).toHaveBeenCalledTimes(2);
	});

	it('does not poll while nothing is running', async () => {
		const fetchStatus = scripted(idle());
		renderHook(() => useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }));
		await flush();
		await advance(POLL_MS * 10);

		expect(fetchStatus).toHaveBeenCalledTimes(1);
	});

	it('keeps checking after an enable save until the triggered run shows up', async () => {
		// The run is registered a little after the save returns: the first two
		// reads still see the previous idle state.
		const fetchStatus = scripted(idle(), idle(), idle(), running());
		const { result, rerender } = renderHook(
			({ refreshKey }) => useSemanticCompilationStatus({ refreshKey, fetchStatus }),
			{ initialProps: { refreshKey: 0 } },
		);
		await flush();

		rerender({ refreshKey: 1 });
		await flush();
		expect(fetchStatus).toHaveBeenCalledTimes(2);
		expect(result.current.running).toBe(false);

		await advance(POLL_MS);
		expect(result.current.running).toBe(false);
		await advance(POLL_MS);
		expect(result.current.running).toBe(true);
	});

	it('gives up watching for a run after the watch window when none appears', async () => {
		const fetchStatus = scripted(idle());
		const { rerender } = renderHook(
			({ refreshKey }) => useSemanticCompilationStatus({ refreshKey, fetchStatus }),
			{ initialProps: { refreshKey: 0 } },
		);
		await flush();
		rerender({ refreshKey: 1 });
		await flush();

		await advance(WATCH_MS);
		const callsAtEndOfWindow = fetchStatus.mock.calls.length;
		expect(callsAtEndOfWindow).toBe(2 + WATCH_MS / POLL_MS);

		await advance(POLL_MS * 10);
		expect(fetchStatus).toHaveBeenCalledTimes(callsAtEndOfWindow);
	});

	it('stops watching as soon as a run that finished in between is recorded', async () => {
		// A short run starts and ends between two reads: it is only visible as a
		// newer last_success_at.
		const fetchStatus = scripted(idle(), idle(), idle('2026-12-19T07:00:00Z'));
		const { result, rerender } = renderHook(
			({ refreshKey }) => useSemanticCompilationStatus({ refreshKey, fetchStatus }),
			{ initialProps: { refreshKey: 0 } },
		);
		await flush();
		rerender({ refreshKey: 1 });
		await flush();
		await advance(POLL_MS);

		expect(result.current.lastSuccessAt).toBe('2026-12-19T07:00:00Z');
		await advance(POLL_MS * 10);
		expect(fetchStatus).toHaveBeenCalledTimes(3);
	});

	it('watches again when asked, as after a reset', async () => {
		const fetchStatus = scripted(idle(), idle(), running());
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();

		act(() => result.current.watch());
		await flush();
		expect(fetchStatus).toHaveBeenCalledTimes(2);
		await advance(POLL_MS);
		expect(result.current.running).toBe(true);
	});

	it('keeps the last known status and marks it stale when a check fails, then recovers', async () => {
		const fetchStatus = scripted(
			running(),
			new Error('network down'),
			idle('2026-12-19T06:57:38Z'),
		);
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();

		await advance(POLL_MS);
		expect(result.current.stale).toBe(true);
		expect(result.current.running).toBe(true);

		await advance(POLL_MS);
		expect(result.current.stale).toBe(false);
		expect(result.current.running).toBe(false);
	});

	it('marks the status stale when the very first check fails', async () => {
		const fetchStatus = scripted(new Error('500'));
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();

		expect(result.current.stale).toBe(true);
		expect(result.current.running).toBe(false);
		expect(result.current.lastSuccessAt).toBeNull();
	});

	it('pauses polling while the tab is hidden and checks again when it returns', async () => {
		const fetchStatus = scripted(running(), running(), idle('2026-12-19T06:57:38Z'));
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();

		act(() => setVisibility('hidden'));
		await advance(POLL_MS * 10);
		expect(fetchStatus).toHaveBeenCalledTimes(1);

		act(() => setVisibility('visible'));
		await flush();
		expect(fetchStatus).toHaveBeenCalledTimes(2);
		await advance(POLL_MS);
		expect(result.current.running).toBe(false);
	});

	it('checks again when the tab returns even while idle, to catch a run started elsewhere', async () => {
		const fetchStatus = scripted(idle(), running());
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();

		act(() => setVisibility('hidden'));
		act(() => setVisibility('visible'));
		await flush();
		expect(result.current.running).toBe(true);
	});

	it('stops all checks after unmount', async () => {
		const fetchStatus = scripted(running());
		const { unmount } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();
		unmount();

		await advance(POLL_MS * 10);
		act(() => setVisibility('visible'));
		expect(fetchStatus).toHaveBeenCalledTimes(1);
	});

	it('ignores a slow response that arrives after a newer one', async () => {
		let resolveFirst: (status: SemanticCompilationStatus) => void = () => {};
		const fetchStatus = vi
			.fn<() => Promise<SemanticCompilationStatus>>()
			.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
			.mockResolvedValue(idle('2026-12-19T07:00:00Z'));
		const { result, rerender } = renderHook(
			({ refreshKey }) => useSemanticCompilationStatus({ refreshKey, fetchStatus }),
			{ initialProps: { refreshKey: 0 } },
		);
		rerender({ refreshKey: 1 });
		await flush();
		expect(result.current.lastSuccessAt).toBe('2026-12-19T07:00:00Z');

		await act(async () => resolveFirst(running('2026-12-19T06:00:00Z')));
		expect(result.current.running).toBe(false);
		expect(result.current.lastSuccessAt).toBe('2026-12-19T07:00:00Z');
	});

	it('ignores a slow failure that arrives after a newer response', async () => {
		let rejectFirst: (error: Error) => void = () => {};
		const fetchStatus = vi
			.fn<() => Promise<SemanticCompilationStatus>>()
			.mockImplementationOnce(() => new Promise((_, reject) => (rejectFirst = reject)))
			.mockResolvedValue(idle('2026-12-19T07:00:00Z'));
		const { result, rerender } = renderHook(
			({ refreshKey }) => useSemanticCompilationStatus({ refreshKey, fetchStatus }),
			{ initialProps: { refreshKey: 0 } },
		);
		rerender({ refreshKey: 1 });
		await flush();

		await act(async () => rejectFirst(new Error('timed out')));
		expect(result.current.stale).toBe(false);
		expect(result.current.lastSuccessAt).toBe('2026-12-19T07:00:00Z');
	});
});

describe('useSemanticCompilationStatus after review', () => {
	it('retries a failed read while idle, as the stale notice promises', async () => {
		const fetchStatus = scripted(new Error('500'), idle());
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();
		expect(result.current.stale).toBe(true);

		await advance(POLL_MS);
		expect(fetchStatus).toHaveBeenCalledTimes(2);
		expect(result.current.stale).toBe(false);
		expect(result.current.lastSuccessAt).toBe('2026-12-19T06:00:00Z');
	});

	it('backs off while reads keep failing, up to once a minute', async () => {
		const fetchStatus = scripted(new Error('401'));
		renderHook(() => useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }));
		await flush();

		// Retries after 5s, then 10s, 20s, 40s, and from then on every 60s.
		for (const [waitMs, calls] of [
			[POLL_MS, 2],
			[10_000, 3],
			[20_000, 4],
			[40_000, 5],
			[60_000, 6],
			[60_000, 7],
		] as const) {
			await advance(waitMs - 1);
			expect(fetchStatus).toHaveBeenCalledTimes(calls - 1);
			await advance(1);
			expect(fetchStatus).toHaveBeenCalledTimes(calls);
		}
	});

	it('reads nothing while inactive, and starts once active', async () => {
		const fetchStatus = scripted(running());
		const { result, rerender } = renderHook(
			({ active }) => useSemanticCompilationStatus({ refreshKey: 0, fetchStatus, active }),
			{ initialProps: { active: false } },
		);
		await flush();
		await advance(POLL_MS * 4);
		act(() => setVisibility('visible'));
		expect(fetchStatus).not.toHaveBeenCalled();

		rerender({ active: true });
		await flush();
		expect(fetchStatus).toHaveBeenCalledTimes(1);
		expect(result.current.running).toBe(true);
	});

	it('stops polling when it becomes inactive mid-run', async () => {
		const fetchStatus = scripted(running());
		const { rerender } = renderHook(
			({ active }) => useSemanticCompilationStatus({ refreshKey: 0, fetchStatus, active }),
			{ initialProps: { active: true } },
		);
		await flush();
		rerender({ active: false });
		await advance(POLL_MS * 4);

		expect(fetchStatus).toHaveBeenCalledTimes(1);
	});

	it('does not end a watch because history was cleared, only when a run appears', async () => {
		// A reset can clear history before the rebuild registers.
		const fetchStatus = scripted(idle(), idle(null), idle(null), running(null));
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();
		act(() => result.current.watch());
		await flush();
		await advance(POLL_MS);
		expect(fetchStatus).toHaveBeenCalledTimes(3);

		await advance(POLL_MS);
		expect(result.current.running).toBe(true);
	});

	it('does not count the first read as the run when the watch starts before it lands', async () => {
		let resolveFirst: (status: SemanticCompilationStatus) => void = () => {};
		const fetchStatus = vi
			.fn<() => Promise<SemanticCompilationStatus>>()
			.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
			.mockResolvedValueOnce(idle())
			.mockResolvedValue(running());
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		act(() => result.current.watch());
		await flush();
		await act(async () => resolveFirst(idle()));

		await advance(POLL_MS);
		expect(result.current.running).toBe(true);
	});

	it('keeps a reset watch open through the aborted pass until the rebuild runs', async () => {
		// Reset while a pass runs: the old pass is seen, then it is aborted
		// (idle, maybe a newer failure), and the rebuild starts after a while.
		const fetchStatus = scripted(running(), running(), {
			...idle(),
			last_failure_at: '2026-12-19T07:00:00Z',
		});
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();
		act(() => result.current.watch({ untilNewRun: true, ms: RESET_WATCH_MS }));
		await flush();
		await advance(POLL_MS);
		expect(result.current.running).toBe(false);

		// Still watching well past the 30s enable window.
		const callsBefore = fetchStatus.mock.calls.length;
		await advance(WATCH_MS * 2);
		expect(fetchStatus.mock.calls.length).toBe(callsBefore + (WATCH_MS * 2) / POLL_MS);

		fetchStatus.mockResolvedValue(running());
		await advance(POLL_MS);
		expect(result.current.running).toBe(true);
	});

	it('ends a reset watch at its limit when no rebuild appears', async () => {
		const fetchStatus = scripted(idle());
		const { result } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();
		act(() => result.current.watch({ untilNewRun: true, ms: RESET_WATCH_MS }));
		await flush();
		await advance(RESET_WATCH_MS);
		const callsAtLimit = fetchStatus.mock.calls.length;

		await advance(POLL_MS * 10);
		expect(fetchStatus).toHaveBeenCalledTimes(callsAtLimit);
	});

	it('sends nothing when watch() is called after unmount', async () => {
		const fetchStatus = scripted(idle());
		const { result, unmount } = renderHook(() =>
			useSemanticCompilationStatus({ refreshKey: 0, fetchStatus }),
		);
		await flush();
		const { watch } = result.current;
		unmount();

		act(() => watch());
		expect(fetchStatus).toHaveBeenCalledTimes(1);
	});
});
