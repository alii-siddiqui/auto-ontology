// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Full-stack check against a running deployment, real ingestion service
// included. Opt-in, never in CI:
//
//   E2E_LIVE_BASE_URL=http://localhost:3000 E2E_EMAIL=... E2E_PASSWORD=... \
//   E2E_INGESTION_URL=http://localhost:3002 pnpm test:e2e:live
//
// It starts a real compilation pass and waits for the card to report the end
// of it on its own, which is the reported bug end to end. The ingestion
// endpoints are the service's own (auto_ontology/ingestion_service/router.py).
import { expect, test } from '@playwright/test';

const baseURL = process.env.E2E_LIVE_BASE_URL;
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
const ingestionURL = process.env.E2E_INGESTION_URL ?? 'http://localhost:3002';

const RUNNING = 'Semantic compilation is running';
const READY = 'Semantic compilation is ready';
const FAILED = 'Semantic compilation failed';

test.skip(!baseURL || !email || !password, 'Set E2E_LIVE_BASE_URL, E2E_EMAIL and E2E_PASSWORD');

test('a real run is followed to its end without a reload', async ({ page, request }) => {
	test.setTimeout(20 * 60_000);
	await page.goto('/login');
	await page.getByLabel('Email').fill(email!);
	await page.getByLabel('Password').fill(password!);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);

	await page.goto('/settings/management');
	await expect(page.getByText(/^Semantic compilation (is|failed)/)).toBeVisible();

	const trigger = await request.post(`${ingestionURL}/semantic/compile`);
	expect(trigger.status()).toBe(202);

	// The page is already open, so the card has to notice the run by itself:
	// on the next tab focus, or within one read if a run was already going.
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	const live = page.getByText(new RegExp(`^(${RUNNING}|${READY}|${FAILED})$`));
	await expect(live).toBeVisible();

	// Wait for the real pass to end, then the card must agree without a reload.
	await expect
		.poll(
			async () =>
				(await (await request.get(`${ingestionURL}/semantic/status`)).json()).running,
			{
				timeout: 15 * 60_000,
				intervals: [2_000],
			},
		)
		.toBe(false);
	await expect(page.getByText(RUNNING, { exact: true })).toBeHidden({ timeout: 15_000 });
	await expect(page.getByText(new RegExp(`^(${READY}|${FAILED})$`))).toBeVisible();
});
