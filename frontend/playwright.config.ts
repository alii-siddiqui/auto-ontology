// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, devices } from '@playwright/test';

// Browser e2e for the Next app.
//
// Project "app" (default): a production `next start` against a real Postgres
// for auth and settings, with the Python API replaced by e2e/stub-backend.mjs.
// Each test scripts the browser's status, save and reset requests itself, so
// tests are independent and run in parallel (3 workers).
//
// Project "live": the same flows against a running full stack, real ingestion
// service included. Opt-in: set E2E_LIVE_BASE_URL plus E2E_EMAIL and
// E2E_PASSWORD. It is skipped otherwise, and never runs in CI.
//
// Required for "app": POSTGRES_HOST/PORT/USER/PASSWORD/DATABASE (a database the
// tests may write to), and `pnpm build` done beforehand.

const PORT = Number(process.env.E2E_PORT ?? 3900);
const STUB_PORT = Number(process.env.E2E_STUB_PORT ?? 3901);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const LIVE_BASE_URL = process.env.E2E_LIVE_BASE_URL;

export const E2E_ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'e2e-admin@example.com';
export const E2E_ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'e2e-only-password-1234';

export default defineConfig({
	testDir: './e2e',
	fullyParallel: true,
	workers: Number(process.env.E2E_WORKERS ?? 3),
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	timeout: 90_000,
	expect: { timeout: 15_000 },
	reporter: process.env.CI
		? [['list'], ['html', { open: 'never' }], ['github']]
		: [['list'], ['html', { open: 'never' }]],
	use: {
		// Status times are asserted as rendered, so pin the browser's zone.
		timezoneId: 'UTC',
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		// Locally, use an installed browser when asked (e.g. msedge); CI installs Chromium.
		...(process.env.E2E_BROWSER_CHANNEL ? { channel: process.env.E2E_BROWSER_CHANNEL } : {}),
	},
	projects: [
		{
			name: 'setup',
			testMatch: /global\.setup\.ts/,
			use: { baseURL: BASE_URL },
		},
		{
			name: 'app',
			testMatch: /.*\.spec\.ts/,
			testIgnore: /live\//,
			dependencies: ['setup'],
			use: {
				...devices['Desktop Chrome'],
				baseURL: BASE_URL,
				storageState: 'e2e/.auth/admin.json',
			},
		},
		{
			name: 'live',
			testMatch: /live\/.*\.spec\.ts/,
			use: { ...devices['Desktop Chrome'], baseURL: LIVE_BASE_URL },
		},
	],
	webServer: LIVE_BASE_URL
		? undefined
		: [
				{
					command: 'node e2e/stub-backend.mjs',
					url: `http://127.0.0.1:${STUB_PORT}/health`,
					reuseExistingServer: !process.env.CI,
					env: { E2E_STUB_PORT: String(STUB_PORT) },
				},
				{
					command: `npx next start -p ${PORT} -H 127.0.0.1`,
					url: `${BASE_URL}/login`,
					reuseExistingServer: !process.env.CI,
					timeout: 180_000,
					env: {
						PYTHON_API_URL: `http://127.0.0.1:${STUB_PORT}`,
						APP_URL: BASE_URL,
						AUTH_SECRET:
							process.env.AUTH_SECRET ?? 'e2e-only-auth-secret-not-for-production',
						AUTO_ONTOLOGY_ADMIN_EMAIL: E2E_ADMIN_EMAIL,
						AUTO_ONTOLOGY_ADMIN_PASSWORD: E2E_ADMIN_PASSWORD,
					},
				},
			],
});
