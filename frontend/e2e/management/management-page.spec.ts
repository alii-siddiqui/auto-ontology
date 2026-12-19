// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Regression checks for the rest of Settings > Management, which hosts the
// semantic compilation panel and owns its toggle.
import { expect, test } from '@playwright/test';
import { MANAGEMENT_URL, StatusScript, idle, mockFlagSave, running } from '../support/statusScript';

test.describe('Settings > Management around the compilation panel', () => {
	test('renders the compilation section with its toggle, status and Reset', async ({ page }) => {
		await StatusScript.install(page, idle());
		await page.goto(MANAGEMENT_URL);

		await expect(page.getByText('Semantic Compilation', { exact: true }).first()).toBeVisible();
		await expect(
			page.getByRole('switch', { name: 'Enable Semantic Compilation' }),
		).toHaveAttribute('aria-checked', 'true');
		await expect(
			page.getByText('Semantic compilation is ready', { exact: true }),
		).toBeVisible();
		await expect(page.getByRole('button', { name: 'Reset', exact: true })).toBeEnabled();
	});

	test('disabling compilation hides the status row and Reset', async ({ page }) => {
		await StatusScript.install(page, idle());
		await mockFlagSave(page, ({ key, enabled }) => ({ status: 200, json: { key, enabled } }));
		await page.goto(MANAGEMENT_URL);

		await page.getByRole('switch', { name: 'Enable Semantic Compilation' }).click();

		await expect(page.getByText('Semantic Compilation disabled.')).toBeVisible();
		await expect(page.getByText('Semantic compilation is ready', { exact: true })).toBeHidden();
		await expect(page.getByRole('button', { name: 'Reset', exact: true })).toBeHidden();
		await expect(page.getByText('Currently off.')).toBeVisible();
	});

	test('another feature flag still saves, without touching compilation status', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, idle());
		const saves = await mockFlagSave(page, ({ key, enabled }) => ({
			status: 200,
			json: { key, enabled },
		}));
		await page.goto(MANAGEMENT_URL);
		await expect(
			page.getByText('Semantic compilation is ready', { exact: true }),
		).toBeVisible();
		const callsAfterLoad = status.calls;

		const other = page
			.locator('[role="switch"]:not([aria-label="Enable Semantic Compilation"])')
			.first();
		const before = await other.getAttribute('aria-checked');
		await other.click();

		await expect(other).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
		expect(saves).toHaveLength(1);
		expect(saves[0].key).not.toBe('semantic_compilation_enabled');
		await page.waitForTimeout(6_000);
		expect(status.calls).toBe(callsAfterLoad);
	});

	test('disabling compilation mid-run stops the status reads', async ({ page }) => {
		const status = await StatusScript.install(page, running());
		await mockFlagSave(page, ({ key, enabled }) => ({ status: 200, json: { key, enabled } }));
		await page.goto(MANAGEMENT_URL);
		await expect(
			page.getByText('Semantic compilation is running', { exact: true }),
		).toBeVisible();

		await page.getByRole('switch', { name: 'Enable Semantic Compilation' }).click();
		await expect(page.getByText('Currently off.')).toBeVisible();
		const callsAfterDisable = status.calls;
		await page.waitForTimeout(12_000);

		expect(status.calls).toBe(callsAfterDisable);
	});

	test('cancelling the reset confirmation sends nothing', async ({ page }) => {
		await StatusScript.install(page, idle());
		let resets = 0;
		await page.route('**/api/semantic-compilation/reset', (route) => {
			resets += 1;
			return route.fulfill({ status: 202, json: { status: 'accepted' } });
		});
		await page.goto(MANAGEMENT_URL);

		await page.getByRole('button', { name: 'Reset', exact: true }).click();
		await page.getByRole('button', { name: 'Cancel' }).click();

		await expect(page.getByRole('button', { name: 'Cancel' })).toBeHidden();
		expect(resets).toBe(0);
	});

	test('the real status route answers through the Next proxy', async ({ page }) => {
		// No mock: browser -> Next route (permission check) -> backend stub.
		await page.goto(MANAGEMENT_URL);
		const res = await page.request.get('/api/semantic-compilation/status');

		expect(res.status()).toBe(200);
		expect(await res.json()).toEqual({
			calculated: true,
			running: false,
			last_success_at: '2026-12-19T06:00:00+00:00',
			last_failure_at: null,
		});
	});
});
