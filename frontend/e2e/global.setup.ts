// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { expect, test as setup } from '@playwright/test';
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD } from '../playwright.config';

// Signs in once through the real login form as the bootstrap admin the server
// seeds from AUTO_ONTOLOGY_ADMIN_EMAIL/PASSWORD, and saves the session for the
// "app" project. Also makes sure semantic compilation starts enabled, which is
// the state every spec begins from (specs that need it off mock their saves).
setup('sign in as the bootstrap admin', async ({ page }) => {
	await page.goto('/login');
	await page.getByLabel('Email').fill(E2E_ADMIN_EMAIL);
	await page.getByLabel('Password').fill(E2E_ADMIN_PASSWORD);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page).not.toHaveURL(/\/login/);

	const res = await page.request.put('/api/configurations/feature-flags', {
		data: { key: 'semantic_compilation_enabled', enabled: true },
	});
	expect(res.ok()).toBe(true);

	await page.context().storageState({ path: 'e2e/.auth/admin.json' });
});
