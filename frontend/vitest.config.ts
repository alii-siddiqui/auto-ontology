// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Unit tests only. Browser e2e lives in e2e/ and runs under Playwright.
// Tests default to the node environment; a component test opts into jsdom with
// a `// @vitest-environment jsdom` comment at the top of the file.
export default defineConfig({
	resolve: {
		alias: [
			// Next bundles SVGs as React components through @svgr/webpack. Vite has
			// no such loader, so every .svg import resolves to a stub component.
			{
				find: /^.+\.svg$/,
				replacement: fileURLToPath(new URL('./test/svgStub.tsx', import.meta.url)),
			},
			{ find: /^@\//, replacement: `${fileURLToPath(new URL('./', import.meta.url))}` },
		],
	},
	esbuild: { jsx: 'automatic' },
	test: {
		include: ['**/*.test.{ts,tsx}'],
		exclude: ['node_modules/**', '.next/**', 'e2e/**'],
		coverage: {
			provider: 'v8',
			reporter: ['text', 'json-summary', 'html'],
			// Coverage is enforced for the semantic compilation status code this
			// suite was written for; widen the list as other modules gain tests.
			include: [
				'hooks/useSemanticCompilationStatus.ts',
				'app/settings/management/SemanticCompilationPanel.tsx',
			],
			// Checked for each file on its own, not as a combined total.
			thresholds: { perFile: true, lines: 90, functions: 90, branches: 90, statements: 90 },
		},
	},
});
