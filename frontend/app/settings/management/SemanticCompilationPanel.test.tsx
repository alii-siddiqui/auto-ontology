// @vitest-environment jsdom
// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SemanticCompilationStatus } from '@/hooks/useSemanticCompilationStatus';
import { SemanticCompilationPanel } from './SemanticCompilationPanel';

const api = vi.hoisted(() => ({
	getStatus: vi.fn<() => Promise<SemanticCompilationStatus>>(),
	reset: vi.fn<() => Promise<{ status: string }>>(),
}));
vi.mock('@/api/settings', () => ({ semanticCompilationApi: api }));

const POLL_MS = 5_000;
const SUCCESS = '2026-12-19T06:00:00Z';
const LATER_SUCCESS = '2026-12-19T06:57:38Z';
const FAILURE = '2026-12-19T07:10:00Z';

const status = (over: Partial<SemanticCompilationStatus>): SemanticCompilationStatus => ({
	calculated: true,
	running: false,
	last_success_at: SUCCESS,
	last_failure_at: null,
	...over,
});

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

const renderPanel = (props: Partial<Parameters<typeof SemanticCompilationPanel>[0]> = {}) => {
	const onMessage = vi.fn();
	const onError = vi.fn();
	render(
		<SemanticCompilationPanel
			enabled
			statusNonce={0}
			hasDatabases
			onMessage={onMessage}
			onError={onError}
			{...props}
		>
			<div>toggle slot</div>
		</SemanticCompilationPanel>,
	);
	return { onMessage, onError };
};

beforeEach(() => {
	vi.useFakeTimers();
	Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
	api.getStatus.mockReset();
	api.reset.mockReset();
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('SemanticCompilationPanel status', () => {
	it('switches from running to ready on its own once the run ends', async () => {
		api.getStatus
			.mockResolvedValueOnce(status({ running: true }))
			.mockResolvedValue(status({ last_success_at: LATER_SUCCESS }));
		renderPanel();
		await flush();
		expect(screen.getByText('Semantic compilation is running')).toBeTruthy();

		await advance(POLL_MS);
		expect(screen.getByText('Semantic compilation is ready')).toBeTruthy();
		expect(screen.queryByText('Semantic compilation is running')).toBeNull();
	});

	it('switches from running to failed when the run fails', async () => {
		api.getStatus
			.mockResolvedValueOnce(status({ running: true }))
			.mockResolvedValue(status({ last_failure_at: FAILURE }));
		renderPanel();
		await flush();

		await advance(POLL_MS);
		expect(screen.getByText('Semantic compilation failed')).toBeTruthy();
		expect(screen.getByText(/^Last attempt: /)).toBeTruthy();
	});

	it('shows ready with the last compilation time', async () => {
		api.getStatus.mockResolvedValue(status({}));
		renderPanel();
		await flush();

		expect(screen.getByText('Semantic compilation is ready')).toBeTruthy();
		expect(screen.getByText(/^Last semantic compilation: (?!—)/)).toBeTruthy();
	});

	it('shows a dash while the first run is still going and nothing has finished yet', async () => {
		api.getStatus.mockResolvedValue(status({ running: true, last_success_at: null }));
		renderPanel();
		await flush();

		expect(screen.getByText('Semantic compilation is running')).toBeTruthy();
		expect(screen.getByText('Last semantic compilation: —')).toBeTruthy();
	});

	it('hides the status row on a fresh instance with no history', async () => {
		api.getStatus.mockResolvedValue(status({ last_success_at: null }));
		renderPanel();
		await flush();

		expect(screen.queryByText(/^Semantic compilation (is|failed)/)).toBeNull();
		expect(screen.getByText('toggle slot')).toBeTruthy();
	});

	it('hides the status row and Reset while compilation is disabled', async () => {
		api.getStatus.mockResolvedValue(status({}));
		renderPanel({ enabled: false });
		await flush();

		expect(screen.queryByText(/^Semantic compilation (is|failed)/)).toBeNull();
		expect(screen.queryByRole('button', { name: /reset/i })).toBeNull();
	});

	it('asks for a data source when none is connected', async () => {
		api.getStatus.mockResolvedValue(status({}));
		renderPanel({ hasDatabases: false });
		await flush();

		expect(screen.getByText('Please connect any data source')).toBeTruthy();
		expect(screen.queryByText('toggle slot')).toBeNull();
	});

	it('says the status could not be refreshed when a check fails, and recovers', async () => {
		api.getStatus
			.mockResolvedValueOnce(status({ running: true }))
			.mockRejectedValueOnce(new Error('network down'))
			.mockResolvedValue(status({ last_success_at: LATER_SUCCESS }));
		renderPanel();
		await flush();

		await advance(POLL_MS);
		expect(screen.getByText('Semantic compilation is running')).toBeTruthy();
		expect(screen.getByText(/couldn.t refresh the status/i)).toBeTruthy();

		await advance(POLL_MS);
		expect(screen.getByText('Semantic compilation is ready')).toBeTruthy();
		expect(screen.queryByText(/couldn.t refresh the status/i)).toBeNull();
	});
});

describe('SemanticCompilationPanel reads', () => {
	it('says the status could not be loaded when the first read fails, then shows it', async () => {
		api.getStatus
			.mockRejectedValueOnce(new Error('502'))
			.mockResolvedValue(status({ running: true }));
		renderPanel();
		await flush();
		expect(screen.getByText(/couldn.t load the status/i)).toBeTruthy();

		await advance(POLL_MS);
		expect(screen.getByText('Semantic compilation is running')).toBeTruthy();
		expect(screen.queryByText(/couldn.t load the status/i)).toBeNull();
	});

	it('reads no status while compilation is disabled', async () => {
		api.getStatus.mockResolvedValue(status({ running: true }));
		renderPanel({ enabled: false });
		await flush();
		await advance(POLL_MS * 4);

		expect(api.getStatus).not.toHaveBeenCalled();
	});

	it('reads no status while no data source is connected', async () => {
		api.getStatus.mockResolvedValue(status({ running: true }));
		renderPanel({ hasDatabases: false });
		await flush();
		await advance(POLL_MS * 4);

		expect(api.getStatus).not.toHaveBeenCalled();
	});
});

describe('SemanticCompilationPanel reset', () => {
	const openAndConfirmReset = () => {
		fireEvent.click(screen.getByRole('button', { name: /^reset$/i }));
		const confirmButtons = screen.getAllByRole('button', { name: /^reset$/i });
		fireEvent.click(confirmButtons[confirmButtons.length - 1]);
	};

	it('disables Reset while the request is in flight, then watches for the rebuild', async () => {
		let finishReset: () => void = () => {};
		api.reset.mockImplementation(
			() => new Promise((resolve) => (finishReset = () => resolve({ status: 'accepted' }))),
		);
		api.getStatus
			.mockResolvedValueOnce(status({}))
			.mockResolvedValueOnce(status({}))
			.mockResolvedValue(status({ running: true }));
		const { onMessage } = renderPanel();
		await flush();

		openAndConfirmReset();
		expect(api.reset).toHaveBeenCalledTimes(1);
		// Nothing claims the reset started until the service has accepted it.
		expect(onMessage).not.toHaveBeenCalled();
		const resetButton = screen.getByRole('button', { name: /^reset$/i });
		expect((resetButton as HTMLButtonElement).disabled).toBe(true);
		fireEvent.click(resetButton);
		expect(api.reset).toHaveBeenCalledTimes(1);

		await act(async () => finishReset());
		expect(onMessage).toHaveBeenCalledWith(
			'Semantic layer reset started — it runs in the background.',
		);
		expect((resetButton as HTMLButtonElement).disabled).toBe(false);
		// The reset re-read status, and keeps watching until the rebuild shows up.
		expect(api.getStatus).toHaveBeenCalledTimes(2);
		await advance(POLL_MS);
		expect(screen.getByText('Semantic compilation is running')).toBeTruthy();
	});

	it('reports a failed reset and lets the user try again', async () => {
		api.reset.mockRejectedValue(new Error('502'));
		api.getStatus.mockResolvedValue(status({}));
		const { onError, onMessage } = renderPanel();
		await flush();

		openAndConfirmReset();
		await flush();

		expect(onError).toHaveBeenCalledWith(
			'Failed to reset the semantic layer. Please try again.',
		);
		expect(onMessage).not.toHaveBeenCalled();
		expect(
			(screen.getByRole('button', { name: /^reset$/i }) as HTMLButtonElement).disabled,
		).toBe(false);
		expect(api.getStatus).toHaveBeenCalledTimes(1);
	});

	it('follows a reset issued mid-run through the aborted pass to the rebuild', async () => {
		api.reset.mockResolvedValue({ status: 'accepted' });
		api.getStatus
			.mockResolvedValueOnce(status({ running: true }))
			.mockResolvedValueOnce(status({ running: true }))
			// The old pass is aborted and the layer deleted: idle for a while,
			// longer than the 30s an enable save is watched for.
			.mockResolvedValue(status({ last_failure_at: FAILURE }));
		renderPanel();
		await flush();

		openAndConfirmReset();
		await flush();
		await advance(POLL_MS);
		expect(screen.getByText('Semantic compilation failed')).toBeTruthy();
		await advance(45_000);

		api.getStatus.mockResolvedValue(status({ running: true, last_failure_at: FAILURE }));
		await advance(POLL_MS);
		expect(screen.getByText('Semantic compilation is running')).toBeTruthy();
	});

	it('closes the confirmation without resetting when cancelled', async () => {
		api.getStatus.mockResolvedValue(status({}));
		renderPanel();
		await flush();

		fireEvent.click(screen.getByRole('button', { name: /^reset$/i }));
		fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

		expect(api.reset).not.toHaveBeenCalled();
	});
});
