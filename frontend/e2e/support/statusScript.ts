// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { Page, Route } from '@playwright/test';

/** Full response of GET /api/semantic-compilation/status. */
export type Status = {
	calculated: boolean;
	running: boolean;
	last_success_at: string | null;
	last_failure_at: string | null;
};

export const PREVIOUS_SUCCESS = '2026-12-19T06:00:00+00:00';
export const NEW_SUCCESS = '2026-12-19T06:57:38+00:00';
export const NEW_FAILURE = '2026-12-19T07:10:00+00:00';

export const idle = (lastSuccessAt: string | null = PREVIOUS_SUCCESS): Status => ({
	calculated: lastSuccessAt !== null,
	running: false,
	last_success_at: lastSuccessAt,
	last_failure_at: null,
});
export const running = (lastSuccessAt: string | null = PREVIOUS_SUCCESS): Status => ({
	calculated: lastSuccessAt !== null,
	running: true,
	last_success_at: lastSuccessAt,
	last_failure_at: null,
});
export const failed = (): Status => ({
	calculated: true,
	running: false,
	last_success_at: PREVIOUS_SUCCESS,
	last_failure_at: NEW_FAILURE,
});

/** What the status endpoint does on the next read. */
type Answer = Status | 'server-error' | 'network-down';

/**
 * Scripts the browser's reads of /api/semantic-compilation/status for one page.
 * `set` changes the answer from now on, like the backend's state changing, and
 * `calls` counts how many reads the page made.
 */
export class StatusScript {
	calls = 0;
	private answer: Answer;

	private constructor(initial: Answer) {
		this.answer = initial;
	}

	static async install(page: Page, initial: Answer): Promise<StatusScript> {
		const script = new StatusScript(initial);
		await page.route('**/api/semantic-compilation/status', (route) => script.handle(route));
		return script;
	}

	set(answer: Answer) {
		this.answer = answer;
	}

	private async handle(route: Route) {
		this.calls += 1;
		if (this.answer === 'network-down') return route.abort('connectionrefused');
		if (this.answer === 'server-error') {
			return route.fulfill({ status: 502, json: { error: 'Bad gateway' } });
		}
		return route.fulfill({ status: 200, json: this.answer });
	}
}

/** Answers the feature-flag save the page sends, without touching the database. */
export const mockFlagSave = async (
	page: Page,
	reply: (body: { key: string; enabled: boolean }) => { status: number; json: unknown },
) => {
	const saves: Array<{ key: string; enabled: boolean }> = [];
	await page.route('**/api/configurations/feature-flags', async (route) => {
		if (route.request().method() !== 'PUT') return route.fallback();
		const body = route.request().postDataJSON() as { key: string; enabled: boolean };
		saves.push(body);
		const { status, json } = reply(body);
		return route.fulfill({ status, json });
	});
	return saves;
};

export const MANAGEMENT_URL = '/settings/management';
