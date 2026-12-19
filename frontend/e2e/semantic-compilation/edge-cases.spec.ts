// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Edge cases around timing and first runs.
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

test.describe('semantic compilation status edge cases', () => {
	test('first-ever run: no card until the run appears, then running, then ready', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, idle(null));
		await page.goto(MANAGEMENT_URL);
		await expect(
			page.getByRole('switch', { name: 'Enable Semantic Compilation' }),
		).toBeVisible();
		await expect(page.getByText(/^Semantic compilation (is|failed)/)).toHaveCount(0);

		// A run started elsewhere (scheduler startup pass) is seen when the user
		// comes back to the tab.
		status.set(running(null));
		await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();
		await expect(page.getByText('Last semantic compilation: —')).toBeVisible();

		status.set(idle(NEW_SUCCESS));
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
	});

	test('a run that starts and ends between two checks still shows its new time', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, idle());
		await mockFlagSave(page, ({ key, enabled }) => {
			// The whole run happens before the next read: only history changes.
			if (enabled) setTimeout(() => status.set(idle(NEW_SUCCESS)), 1_000);
			return { status: 200, json: { key, enabled } };
		});
		await page.goto(MANAGEMENT_URL);
		const toggle = page.getByRole('switch', { name: 'Enable Semantic Compilation' });
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-checked', 'false');
		// Wait for the save to finish: the toggle ignores clicks while saving.
		await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-checked', 'true');
		// Wait for the save to finish: the toggle ignores clicks while saving.
		await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');

		await expect(page.getByText('Last semantic compilation: Dec 19 2026, 06:57')).toBeVisible();
		// Having seen the result, the page stops watching.
		const callsAfterResult = status.calls;
		await page.waitForTimeout(11_000);
		expect(status.calls).toBe(callsAfterResult);
	});

	test('stops polling once the run has finished', async ({ page }) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();
		status.set(idle(NEW_SUCCESS));
		await expect(page.getByText(READY, { exact: true })).toBeVisible();

		const callsAfterFinish = status.calls;
		await page.waitForTimeout(12_000);
		expect(status.calls).toBe(callsAfterFinish);
	});

	test('Reset cannot be sent twice while the first request is still pending', async ({
		page,
	}) => {
		await StatusScript.install(page, idle());
		let resets = 0;
		let release: () => void = () => {};
		const released = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/api/semantic-compilation/reset', async (route) => {
			resets += 1;
			await released;
			await route.fulfill({ status: 202, json: { status: 'accepted' } });
		});
		await page.goto(MANAGEMENT_URL);

		await page.getByRole('button', { name: 'Reset', exact: true }).click();
		await page.getByRole('button', { name: 'Reset', exact: true }).last().click();
		const reset = page.getByRole('button', { name: 'Reset', exact: true });
		await expect(reset).toBeDisabled();
		await reset.click({ force: true });
		expect(resets).toBe(1);

		release();
		await expect(reset).toBeEnabled();
		expect(resets).toBe(1);
	});

	test('disable then re-enable ends enabled and follows the run it starts', async ({ page }) => {
		const status = await StatusScript.install(page, idle());
		const saves = await mockFlagSave(page, ({ key, enabled }) => {
			if (enabled) setTimeout(() => status.set(running()), 1_000);
			return { status: 200, json: { key, enabled } };
		});
		await page.goto(MANAGEMENT_URL);
		const toggle = page.getByRole('switch', { name: 'Enable Semantic Compilation' });

		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-checked', 'false');
		// Wait for the save to finish: the toggle ignores clicks while saving.
		await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-checked', 'true');
		// Wait for the save to finish: the toggle ignores clicks while saving.
		await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');

		expect(saves.map((s) => s.enabled)).toEqual([false, true]);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();
	});
});
