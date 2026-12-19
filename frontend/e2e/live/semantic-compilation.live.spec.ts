// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Full-stack check against a running deployment, real ingestion service
// included. Opt-in, never in CI:
//
//   E2E_LIVE_BASE_URL=http://localhost:3000 E2E_EMAIL=... E2E_PASSWORD=... \
//   E2E_INGESTION_URL=http://localhost:3002 pnpm test:e2e --project=live
//
// It starts a real compilation pass and waits for the card to report the end
// of it on its own, which is the reported bug end to end.
import { expect, test } from '@playwright/test';

const baseURL = process.env.E2E_LIVE_BASE_URL;
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
const ingestionURL = process.env.E2E_INGESTION_URL ?? 'http://localhost:3002';

test.skip(!baseURL || !email || !password, 'Set E2E_LIVE_BASE_URL, E2E_EMAIL and E2E_PASSWORD');

test('a real run is followed from running to ready without a reload', async ({ page, request }) => {
	test.setTimeout(20 * 60_000);
	await page.goto('/login');
	await page.getByLabel('Email').fill(email!);
	await page.getByLabel('Password').fill(password!);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);

	const trigger = await request.post(`${ingestionURL}/semantic/compile`);
	expect(trigger.status()).toBe(202);

	await page.goto('/settings/management');
	await expect(page.getByText('Semantic compilation is running', { exact: true })).toBeVisible();
	await expect(page.getByText('Semantic compilation is ready', { exact: true })).toBeVisible({
		timeout: 15 * 60_000,
	});

	const live = await (await request.get(`${ingestionURL}/semantic/status`)).json();
	expect(live.running).toBe(false);
});
