// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Positive flows: the status card follows a run from start to finish without
// the user reloading the page.
import { expect, test } from '@playwright/test';
import {
	MANAGEMENT_URL,
	NEW_SUCCESS,
	StatusScript,
	failed,
	idle,
	mockFlagSave,
	running,
} from '../support/statusScript';

const RUNNING = 'Semantic compilation is running';
const READY = 'Semantic compilation is ready';
const FAILED = 'Semantic compilation failed';

test.describe('semantic compilation status card', () => {
	test('moves from running to ready on its own when the run finishes (reported bug)', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		status.set(idle(NEW_SUCCESS));

		await expect(page.getByText(READY, { exact: true })).toBeVisible();
		await expect(page.getByText(RUNNING, { exact: true })).toBeHidden();
		await expect(page.getByText('Last semantic compilation: Dec 19 2026, 06:57')).toBeVisible();
	});

	test('moves from running to failed when the run fails', async ({ page }) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		status.set(failed());

		await expect(page.getByText(FAILED, { exact: true })).toBeVisible();
		await expect(page.getByText('Last attempt: Dec 19 2026, 07:10')).toBeVisible();
	});

	test('shows the run an enable save starts, then its result', async ({ page }) => {
		const status = await StatusScript.install(page, idle());
		await mockFlagSave(page, ({ key, enabled }) => {
			// The triggered run registers a moment after the save returns.
			if (enabled) setTimeout(() => status.set(running()), 2_000);
			return { status: 200, json: { key, enabled } };
		});
		await page.goto(MANAGEMENT_URL);
		const toggle = page.getByRole('switch', { name: 'Enable Semantic Compilation' });
		await expect(page.getByText(READY, { exact: true })).toBeVisible();

		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-checked', 'false');
		// Wait for the save to finish: the toggle ignores clicks while saving.
		await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');
		await expect(page.getByText(READY, { exact: true })).toBeHidden();

		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-checked', 'true');
		// Wait for the save to finish: the toggle ignores clicks while saving.
		await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		status.set(idle(NEW_SUCCESS));
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
		await expect(page.getByText('Last semantic compilation: Dec 19 2026, 06:57')).toBeVisible();
	});

	test('shows the rebuild a reset starts, then its result', async ({ page }) => {
		const status = await StatusScript.install(page, idle());
		const resets: string[] = [];
		await page.route('**/api/semantic-compilation/reset', async (route) => {
			resets.push(route.request().method());
			setTimeout(() => status.set(running()), 2_000);
			await route.fulfill({ status: 202, json: { status: 'accepted' } });
		});
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(READY, { exact: true })).toBeVisible();

		await page.getByRole('button', { name: 'Reset', exact: true }).click();
		await page.getByRole('button', { name: 'Reset', exact: true }).last().click();

		await expect(page.getByText('Semantic layer reset started')).toBeVisible();
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();
		expect(resets).toEqual(['POST']);

		status.set(idle(NEW_SUCCESS));
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
	});

	test('follows a reset issued during a run through the aborted pass to the rebuild', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, running());
		await page.route('**/api/semantic-compilation/reset', async (route) => {
			// The service aborts the running pass, then deletes for a while.
			setTimeout(() => status.set(idle()), 1_000);
			setTimeout(() => status.set(running()), 40_000);
			await route.fulfill({ status: 202, json: { status: 'accepted' } });
		});
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		await page.getByRole('button', { name: 'Reset', exact: true }).click();
		await page.getByRole('button', { name: 'Reset', exact: true }).last().click();
		await expect(page.getByText(READY, { exact: true })).toBeVisible();

		// Past the 30s an enable save is watched for, the rebuild still shows up.
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible({ timeout: 60_000 });
		status.set(idle(NEW_SUCCESS));
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
	});

	test('picks up a run that finished while the tab was in the background', async ({ page }) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		await setTabVisibility(page, 'hidden');
		const callsWhenHidden = status.calls;
		status.set(idle(NEW_SUCCESS));
		await page.waitForTimeout(12_000);
		// Nothing is polled while the tab is hidden.
		expect(status.calls).toBe(callsWhenHidden);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		await setTabVisibility(page, 'visible');
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
	});
});

const setTabVisibility = (page: import('@playwright/test').Page, state: 'visible' | 'hidden') =>
	page.evaluate((next) => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next });
		document.dispatchEvent(new Event('visibilitychange'));
	}, state);
