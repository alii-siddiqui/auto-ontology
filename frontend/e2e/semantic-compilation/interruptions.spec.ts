// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// What happens when something quits in the middle of a run: the ingestion
// service, the web server, the network, or the user leaving the page.
import { expect, test } from '@playwright/test';
import {
	MANAGEMENT_URL,
	NEW_SUCCESS,
	PREVIOUS_SUCCESS,
	StatusScript,
	idle,
	running,
} from '../support/statusScript';

const RUNNING = 'Semantic compilation is running';
const READY = 'Semantic compilation is ready';
const STALE = 'Couldn’t refresh the status. Retrying…';

test.describe('semantic compilation status when something quits mid-run', () => {
	test('ingestion service quits mid-run: the card stops showing a run in progress', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		// With the ingestion service gone, the API reports running: false and
		// the history it still has (proxy.is_semantic_compilation_running).
		status.set(idle(PREVIOUS_SUCCESS));

		await expect(page.getByText(RUNNING, { exact: true })).toBeHidden();
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
		await expect(page.getByText('Last semantic compilation: Dec 19 2026, 06:00')).toBeVisible();
	});

	test('web server unreachable mid-run: keeps retrying and recovers when it is back', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		status.set('network-down');
		await expect(page.getByText(STALE)).toBeVisible();
		const callsWhileDown = status.calls;
		await expect.poll(() => status.calls, { timeout: 15_000 }).toBeGreaterThan(callsWhileDown);

		status.set(idle(NEW_SUCCESS));
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
		await expect(page.getByText(STALE)).toBeHidden();
	});

	test('browser goes offline mid-run: recovers when the connection returns', async ({
		page,
		context,
	}) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		await context.setOffline(true);
		status.set('network-down');
		await expect(page.getByText(STALE)).toBeVisible();

		status.set(idle(NEW_SUCCESS));
		await context.setOffline(false);
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
	});

	test('user leaves the page mid-run: polling stops, and coming back shows the result', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		await page.goto('/settings/tags');
		const callsAfterLeaving = status.calls;
		await page.waitForTimeout(12_000);
		expect(status.calls).toBe(callsAfterLeaving);

		status.set(idle(NEW_SUCCESS));
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
	});

	test('user moves to another settings page in the app mid-run: polling stops', async ({
		page,
	}) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		// Client-side navigation: the panel unmounts without a page load.
		await page.getByRole('link', { name: 'Tags', exact: true }).first().click();
		await expect(page).toHaveURL(/\/settings\/tags/);
		const callsAfterLeaving = status.calls;
		await page.waitForTimeout(12_000);
		expect(status.calls).toBe(callsAfterLeaving);
	});

	test('browser closed mid-run and opened again later: shows the finished run', async ({
		page,
		browser,
	}) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();
		await page.context().close();

		const reopened = await browser.newContext({
			storageState: 'e2e/.auth/admin.json',
			timezoneId: 'UTC',
		});
		const freshPage = await reopened.newPage();
		await StatusScript.install(freshPage, idle(NEW_SUCCESS));
		await freshPage.goto(MANAGEMENT_URL);

		await expect(freshPage.getByText(READY, { exact: true })).toBeVisible();
		await expect(
			freshPage.getByText('Last semantic compilation: Dec 19 2026, 06:57'),
		).toBeVisible();
		expect(status.calls).toBeGreaterThan(0);
		await reopened.close();
	});

	test('page reloaded mid-run: still follows the run to the end', async ({ page }) => {
		const status = await StatusScript.install(page, running());
		await page.goto(MANAGEMENT_URL);
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		await page.reload();
		await expect(page.getByText(RUNNING, { exact: true })).toBeVisible();

		status.set(idle(NEW_SUCCESS));
		await expect(page.getByText(READY, { exact: true })).toBeVisible();
	});
});
