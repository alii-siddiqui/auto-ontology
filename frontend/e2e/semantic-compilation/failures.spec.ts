// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Negative flows: failed requests never leave the card frozen or lying.
import { expect, test } from '@playwright/test';
import {
	MANAGEMENT_URL,
	NEW_SUCCESS,
	StatusScript,
	idle,
	mockFlagSave,
	running,
} from '../support/statusScript';

const RUNNING = 'Semantic compilation is running';
const READY = 'Semantic compilation is ready';
const STALE = 'Couldn’t refresh the status. Retrying…';

test.describe('semantic compilation status failures', () => {
	test('says the status could not be refreshed when the status API errors, and recovers', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		status.set('server-error');
		await expect(page.getByText(STALE)).toBeVisible();
		// The last known state stays on screen rather than disappearing.
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		status.set(idle(NEW_SUCCESS));
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
		await expect(page.getByText(STALE)).toBeHidden();
	});

	test('reports a failed reset and re-enables Reset', async ({ page }) => {
		await StatusScript.install(page, idle());
		await page.route('**/api/semantic-compilation/reset', (route) =>
			route.fulfill({ status: 502, json: { error: 'Bad gateway' } }),
		);
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(READY, { exact: true })).toBeVisible();

		await page.getByRole('button', { name: 'Reset', exact: true }).click();
		await page.getByRole('button', { name: 'Reset', exact: true }).last().click();

		await expect(
			page.getByText('Failed to reset the semantic layer. Please try again.'),
		).toBeVisible();
		await expect(page.getByRole('button', { name: 'Reset', exact: true })).toBeEnabled();
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
	});

	test('rolls the toggle back when the enable save fails, without watching for a run', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, idle());
		await mockFlagSave(page, ({ key, enabled }) =>
			enabled
				? { status: 500, json: { error: 'Database unavailable' } }
				: { status: 200, json: { key, enabled } },
		);
		await page.goto(MANAGEMENT_URL);
		const toggle = page.getByRole('switch', { name: 'Enable Semantic Compilation' });
		await expect(page.getByText(READY, { exact: true })).toBeVisible();

		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-checked', 'false');
		const callsBeforeEnable = status.calls;

		await toggle.click();
		await expect(page.getByText('Database unavailable')).toBeVisible();
		await expect(toggle).toHaveAttribute('aria-checked', 'false');
		await page.waitForTimeout(11_000);
		expect(status.calls).toBe(callsBeforeEnable);
	});

	test('does not poll while nothing is running', async ({ page }) => {
		const status = await StatusScript.install(page, idle());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
		const callsAfterLoad = status.calls;

		await page.waitForTimeout(12_000);
		expect(status.calls).toBe(callsAfterLoad);
	});
});
