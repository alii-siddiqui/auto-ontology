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
/** How long to keep watching for a run to appear after enabling or resetting. */
export const STATUS_WATCH_MS = 30_000;

type Options = {
	/** Changing this re-reads status and watches for a run to start (an enable save). */
	refreshKey: number;
	fetchStatus?: () => Promise<SemanticCompilationStatus>;
	pollMs?: number;
	watchMs?: number;
};

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * Live semantic compilation status for the Management page.
 *
 * `running` is in-memory state on the ingestion service, so the page has to
 * ask again to learn that a run ended. Status is read on mount and then:
 * - every `pollMs` while a run is going, stopping once it reports finished;
 * - every `pollMs` for up to `watchMs` after `refreshKey` changes or `watch()`
 *   is called, until a run shows up (running, or a newer history entry), since
 *   the run an enable save or a reset starts can register a moment later;
 * - once more whenever the tab becomes visible again. Nothing is polled while
 *   the tab is hidden.
 *
 * A failed read keeps the last known status and sets `stale`; the next
 * scheduled read retries. Responses that arrive after a newer one are dropped.
 */
export const useSemanticCompilationStatus = ({
	refreshKey,
	fetchStatus = semanticCompilationApi.getStatus,
	pollMs = STATUS_POLL_MS,
	watchMs = STATUS_WATCH_MS,
}: Options) => {
	const [status, setStatus] = useState<SemanticCompilationStatus | null>(null);
	const [stale, setStale] = useState(false);

	const fetchRef = useRef(fetchStatus);
	const statusRef = useRef<SemanticCompilationStatus | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const mountedRef = useRef(false);
	const lastIssuedRef = useRef(0);
	const lastAppliedRef = useRef(0);
	// Watching for a run: until when, and the history it must differ from.
	const watchUntilRef = useRef(0);
	const watchBaselineRef = useRef<string | null>(null);

	useEffect(() => {
		fetchRef.current = fetchStatus;
	}, [fetchStatus]);

	const historyKey = (s: SemanticCompilationStatus | null) =>
		`${s?.last_success_at ?? ''}|${s?.last_failure_at ?? ''}`;

	const clearTimer = () => {
		if (timerRef.current !== null) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
	};

	// Declared through a ref so the scheduler and the reader can call each other.
	const refreshRef = useRef<() => void>(() => {});

	const scheduleNext = useCallback(() => {
		clearTimer();
		if (!mountedRef.current || isHidden()) return;
		const current = statusRef.current;
		if (watchUntilRef.current > 0) {
			const runSeen =
				current?.running === true || historyKey(current) !== watchBaselineRef.current;
			if (runSeen || Date.now() >= watchUntilRef.current) watchUntilRef.current = 0;
		}
		if (current?.running || watchUntilRef.current > 0) {
			timerRef.current = setTimeout(() => refreshRef.current(), pollMs);
		}
	}, [pollMs]);

	const refresh = useCallback(() => {
		clearTimer();
		const id = ++lastIssuedRef.current;
		fetchRef
			.current()
			.then((result) => {
				if (!mountedRef.current || id < lastAppliedRef.current) return;
				lastAppliedRef.current = id;
				statusRef.current = result;
				setStatus(result);
				setStale(false);
			})
			.catch(() => {
				if (!mountedRef.current || id < lastAppliedRef.current) return;
				lastAppliedRef.current = id;
				setStale(true);
			})
			.finally(() => {
				// Only the newest read decides what happens next.
				if (mountedRef.current && id === lastIssuedRef.current) scheduleNext();
			});
	}, [scheduleNext]);

	useEffect(() => {
		refreshRef.current = refresh;
	}, [refresh]);

	/** Re-read status now and keep watching for a run to show up. */
	const watch = useCallback(() => {
		watchUntilRef.current = Date.now() + watchMs;
		watchBaselineRef.current = historyKey(statusRef.current);
		refresh();
	}, [refresh, watchMs]);

	const firstKeyRef = useRef(refreshKey);
	useEffect(() => {
		mountedRef.current = true;
		if (refreshKey === firstKeyRef.current) refresh();
		else watch();
	}, [refreshKey, refresh, watch]);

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
		watch,
	};
};
