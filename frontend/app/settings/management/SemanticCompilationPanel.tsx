// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Button } from '@/common/Button';
import { ButtonTheme } from '@/enums/button';
import { type ReactNode, useState } from 'react';
import { semanticCompilationApi } from '@/api/settings';
import { formatDate } from '@/common/date';
import { Icon, IconName } from '@/common/icons';
import { ConfirmModal } from '@/common/modal';
import { Spinner } from '@/common/Spinner';
import { Hint } from '@/common/Hint';
import { RESET_WATCH_MS, useSemanticCompilationStatus } from '@/hooks/useSemanticCompilationStatus';

/**
 * What goes with the `semantic_compilation_enabled` toggle: whether a run is
 * going, when the last one finished or failed, and the Reset action. The toggle
 * itself is an ordinary flag owned by the Configuration form, passed in as
 * `children` and rendered between the status and Reset.
 */
export const SemanticCompilationPanel = ({
	enabled,
	statusNonce,
	hasDatabases,
	onMessage,
	onError,
	children,
}: {
	enabled: boolean;
	/** Incremented after an enable save completes, which is when status is current. */
	statusNonce: number;
	hasDatabases: boolean;
	onMessage: (message: string) => void;
	onError: (message: string) => void;
	children: ReactNode;
}) => {
	const [confirmModalOpen, setConfirmModalOpen] = useState(false);
	const [resetting, setResetting] = useState(false);

	// Read on mount and re-read while a run is going, so the card moves from
	// "running" to "ready" or "failed" without a reload. The form bumps
	// `statusNonce` only after an enable save returns (the toggle itself flips
	// earlier, before the compilation trigger exists); each bump re-reads status
	// and watches for the triggered run to appear. Nothing is read while the
	// card is not shown.
	const { running, lastSuccessAt, lastFailureAt, stale, loaded, watch } =
		useSemanticCompilationStatus({
			refreshKey: statusNonce,
			active: enabled && hasDatabases,
		});

	// Only set when it's more recent than the last success (see history.py),
	// so a stale failure never outlives the run that fixed it.
	const failed = !running && lastFailureAt !== null;
	// A newly enabled instance that hasn't finished its first pass has no
	// history; showing "ready" with a "—" placeholder would be misleading.
	const hasHistory = running || lastSuccessAt !== null || lastFailureAt !== null;

	const handleReset = () => {
		setConfirmModalOpen(false);
		if (resetting) return;
		// The ingestion service answers 202 and then stops any running pass,
		// deletes the layer and rebuilds it in the background. Reset is disabled
		// until that answer arrives, so a double click sends one request. The
		// status is then watched until the rebuild itself is seen running: the
		// pass a reset aborts does not count, and the delete can take a while.
		setResetting(true);
		semanticCompilationApi
			.reset()
			.then(() => {
				onMessage('Semantic layer reset started — it runs in the background.');
				watch({ untilNewRun: true, ms: RESET_WATCH_MS });
			})
			.catch(() => {
				onError('Failed to reset the semantic layer. Please try again.');
			})
			.finally(() => setResetting(false));
	};

	if (!hasDatabases) {
		return (
			<div className="flex items-center rounded-lg border border-divider bg-surface-default   px-4 py-3">
				<span className="text-sm text-secondary">Please connect any data source</span>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			{enabled && stale && !loaded && (
				<div
					className="flex items-center rounded-lg border border-divider bg-surface-default px-4 py-3"
					role="status"
				>
					<span className="text-xs text-error-text">
						Couldn’t load the status. Retrying…
					</span>
				</div>
			)}
			{enabled && hasHistory && (
				<div className="flex items-center justify-between rounded-lg border border-divider bg-surface-default   px-4 py-3">
					<div className="flex flex-col">
						<span className="text-sm font-semibold text-heading">
							{running && 'Semantic compilation is running'}
							{!running && failed && 'Semantic compilation failed'}
							{!running && !failed && 'Semantic compilation is ready'}
						</span>
						<span className="text-xs text-secondary">
							{failed && !running
								? `Last attempt: ${formatDate(lastFailureAt as string, 'MMM DD YYYY, HH:mm Z')}`
								: `Last semantic compilation: ${
										lastSuccessAt
											? formatDate(lastSuccessAt, 'MMM DD YYYY, HH:mm Z')
											: '—'
									}`}
						</span>
						{stale && (
							<span className="text-xs text-error-text" role="status">
								Couldn’t refresh the status. Retrying…
							</span>
						)}
					</div>
					{running ? (
						<Hint text="Semantic Compilation Is Running">
							<span>
								<Spinner className="h-6 w-6 shrink-0 text-action-text" />
							</span>
						</Hint>
					) : failed ? (
						<span
							className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-error-bg text-error-text"
							title="Semantic Compilation Failed"
						>
							<Icon name={IconName.Close} className="h-6 w-6" />
						</span>
					) : (
						<span
							className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-action/15 text-action-text"
							title="Semantic Compilation Is Ready"
						>
							<Icon name={IconName.Check} className="h-6 w-6" />
						</span>
					)}
				</div>
			)}

			{children}

			{enabled && (
				<div className="flex items-center justify-between rounded-lg border border-divider bg-surface-default   px-4 py-3">
					<div className="flex flex-col pr-4">
						<span className="text-sm font-semibold text-heading">
							Reset Semantic Layer
						</span>
						<span className="text-xs text-secondary">
							Deletes the semantic layer for every database, and rebuild it from
							scratch.
						</span>
					</div>
					<Button
						theme={ButtonTheme.DangerOutline}
						iconPosition="left"
						disabled={resetting}
						onClick={() => setConfirmModalOpen(true)}
					>
						<Icon name={IconName.Refresh} className="h-6 w-6" aria-hidden />
						Reset
					</Button>
				</div>
			)}

			<ConfirmModal
				open={confirmModalOpen}
				title="Reset Semantic Layer"
				icon={IconName.Refresh}
				message="This deletes the semantic layer and a rebuild will be triggered."
				confirmLabel="Reset"
				onConfirm={handleReset}
				onCancel={() => setConfirmModalOpen(false)}
			/>
		</div>
	);
};
