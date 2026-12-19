// @vitest-environment jsdom
// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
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
});
