// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { semanticCompilationApi } from '@/api/settings';

/** Response of GET /api/semantic-compilation/status. */
export type SemanticCompilationStatus = {
	calculated: boolean;
	running: boolean;
	last_success_at: string | null;
	last_failure_at: string | null;
};

/** How often status is re-read while a run is going, or while watching for one. */
export const STATUS_POLL_MS = 5_000;
/** How long to watch for the run an enable save starts. */
export const STATUS_WATCH_MS = 30_000;
/**
 * How long to watch for the rebuild a reset starts. The ingestion service first
 * stops any running pass and deletes the layer, which can take a while.
 */
export const RESET_WATCH_MS = 120_000;
/** Longest gap between retries while reads keep failing. */
export const STATUS_MAX_BACKOFF_MS = 60_000;

export type WatchOptions = {
	/**
	 * Only a run that starts after the watch began ends it: one seen running
	 * after an idle read. A run already going (the pass a reset aborts) and
	 * history changes do not count.
	 */
	untilNewRun?: boolean;
	/** How long to keep watching. Defaults to the hook's `watchMs`. */
	ms?: number;
};

type Options = {
	/** Changing this re-reads status and watches for a run to start (an enable save). */
	refreshKey: number;
	/** While false nothing is read, such as when compilation is disabled. */
	active?: boolean;
	fetchStatus?: () => Promise<SemanticCompilationStatus>;
	pollMs?: number;
	watchMs?: number;
};

type Watch = {
	until: number;
	untilNewRun: boolean;
	/** Newest history timestamp when the watch began; undefined until a status is known. */
	baseline: string | null | undefined;
	seenIdle: boolean;
};

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/** The newest of the two history timestamps, comparable as an instant. */
const newestHistory = (s: SemanticCompilationStatus): string | null => {
	const times = [s.last_success_at, s.last_failure_at].filter((t): t is string => t !== null);
	if (times.length === 0) return null;
	return times.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
};

const isNewer = (time: string | null, than: string | null) =>
	time !== null && (than === null || Date.parse(time) > Date.parse(than));

/**
 * Live semantic compilation status for the Management page.
 *
 * `running` is in-memory state on the ingestion service, so the page has to
 * ask again to learn that a run ended. Status is read on mount and then:
 * - every `pollMs` while a run is going, stopping once it reports finished;
 * - every `pollMs` while watching for a run to appear: for `watchMs` after
 *   `refreshKey` changes (an enable save), or as `watch()` asks (a reset);
 * - once more whenever the tab becomes visible again. Nothing is polled while
 *   the tab is hidden, or while `active` is false.
 *
 * A failed read keeps the last known status, sets `stale`, and is retried
 * after `pollMs`, backing off to once a minute while reads keep failing.
 * Responses that arrive after a newer one are dropped.
 */
export const useSemanticCompilationStatus = ({
	refreshKey,
	active = true,
	fetchStatus = semanticCompilationApi.getStatus,
	pollMs = STATUS_POLL_MS,
	watchMs = STATUS_WATCH_MS,
}: Options) => {
	const [status, setStatus] = useState<SemanticCompilationStatus | null>(null);
	const [stale, setStale] = useState(false);

	const fetchRef = useRef(fetchStatus);
	const activeRef = useRef(active);
	const statusRef = useRef<SemanticCompilationStatus | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const mountedRef = useRef(false);
	const lastIssuedRef = useRef(0);
	const lastAppliedRef = useRef(0);
	const failuresRef = useRef(0);
	const watchRef = useRef<Watch | null>(null);

	useEffect(() => {
		fetchRef.current = fetchStatus;
	}, [fetchStatus]);

	const clearTimer = () => {
		if (timerRef.current !== null) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
	};

	/** Updates the open watch with a status that just arrived, closing it once a run is seen. */
	const observe = (result: SemanticCompilationStatus) => {
		const watch = watchRef.current;
		if (watch === null) return;
		if (watch.baseline === undefined) {
			// The watch began before any status was known: this read is the
			// baseline, not the run being watched for.
			watch.baseline = newestHistory(result);
			if (!result.running) watch.seenIdle = true;
			return;
		}
		const runSeen = watch.untilNewRun
			? result.running && watch.seenIdle
			: result.running || isNewer(newestHistory(result), watch.baseline);
		if (!result.running) watch.seenIdle = true;
		if (runSeen) watchRef.current = null;
	};

	// Declared through a ref so the scheduler and the reader can call each other.
	const refreshRef = useRef<() => void>(() => {});

	const scheduleNext = useCallback(
		(failed: boolean) => {
			clearTimer();
			if (!mountedRef.current || !activeRef.current || isHidden()) return;
			if (watchRef.current !== null && Date.now() >= watchRef.current.until) {
				watchRef.current = null;
			}
			let delay: number | null = null;
			if (failed) {
				delay = Math.min(pollMs * 2 ** (failuresRef.current - 1), STATUS_MAX_BACKOFF_MS);
			} else if (statusRef.current?.running || watchRef.current !== null) {
				delay = pollMs;
			}
			if (delay !== null) timerRef.current = setTimeout(() => refreshRef.current(), delay);
		},
		[pollMs],
	);

	const refresh = useCallback(() => {
		if (!mountedRef.current || !activeRef.current) return;
		clearTimer();
		const id = ++lastIssuedRef.current;
		let failed = false;
		fetchRef
			.current()
			.then((result) => {
				if (!mountedRef.current || id < lastAppliedRef.current) return;
				lastAppliedRef.current = id;
				failuresRef.current = 0;
				statusRef.current = result;
				observe(result);
				setStatus(result);
				setStale(false);
			})
			.catch(() => {
				if (!mountedRef.current || id < lastAppliedRef.current) return;
				lastAppliedRef.current = id;
				failuresRef.current += 1;
				failed = true;
				setStale(true);
			})
			.finally(() => {
				// Only the newest read decides what happens next.
				if (mountedRef.current && id === lastIssuedRef.current) scheduleNext(failed);
			});
	}, [scheduleNext]);

	useEffect(() => {
		refreshRef.current = refresh;
	}, [refresh]);

	/** Re-read status now and keep watching for a run to show up. */
	const watch = useCallback(
		(options: WatchOptions = {}) => {
			const current = statusRef.current;
			watchRef.current = {
				until: Date.now() + (options.ms ?? watchMs),
				untilNewRun: options.untilNewRun ?? false,
				baseline: current === null ? undefined : newestHistory(current),
				seenIdle: current !== null && !current.running,
			};
			refresh();
		},
		[refresh, watchMs],
	);

	const firstKeyRef = useRef(refreshKey);
	useEffect(() => {
		mountedRef.current = true;
		if (refreshKey === firstKeyRef.current) refresh();
		else watch();
	}, [refreshKey, refresh, watch]);

	// Mount is handled above; this reacts only to `active` changing afterwards.
	const wasActiveRef = useRef(active);
	useEffect(() => {
		activeRef.current = active;
		if (active === wasActiveRef.current) return;
		wasActiveRef.current = active;
		if (active) refresh();
		else clearTimer();
	}, [active, refresh]);

	useEffect(() => {
		const onVisibilityChange = () => {
			if (isHidden()) clearTimer();
			else refresh();
		};
		document.addEventListener('visibilitychange', onVisibilityChange);
		return () => {
			document.removeEventListener('visibilitychange', onVisibilityChange);
		};
	}, [refresh]);

	useEffect(
		() => () => {
			mountedRef.current = false;
			clearTimer();
		},
		[],
	);

	return {
		running: status?.running ?? false,
		lastSuccessAt: status?.last_success_at ?? null,
		lastFailureAt: status?.last_failure_at ?? null,
		/** The last read failed; what is shown is the last status that loaded. */
		stale,
		/** Whether any status has loaded yet. */
		loaded: status !== null,
		watch,
	};
};
