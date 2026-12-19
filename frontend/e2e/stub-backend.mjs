// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Stand-in for the Python API (PYTHON_API_URL) during browser e2e runs.
//
// The Next server calls the backend while rendering Settings > Management (the
// connection list) and when compilation is enabled (the trigger). Everything a
// test needs to control, such as status reads, saves and resets, is browser
// traffic that each test scripts on its own page with `page.route`, so this
// stub stays stateless and safe to share between parallel workers.
import { createServer } from 'node:http';

const port = Number(process.env.E2E_STUB_PORT ?? 3901);

const routes = {
	'GET /api/connections': {
		data: [{ id: 'e2e-sales', name: 'Sales warehouse', type: 'postgres' }],
		count: 1,
	},
	'GET /api/connections/source': false,
	'GET /api/semantic-compilation/status': {
		calculated: true,
		running: false,
		last_success_at: '2026-12-19T06:00:00+00:00',
		last_failure_at: null,
	},
	'POST /api/semantic-compilation/trigger': { status: 'accepted' },
	'POST /api/semantic-compilation/reset': { status: 'accepted' },
};

const server = createServer((req, res) => {
	const path = new URL(req.url ?? '/', 'http://stub').pathname;
	const key = `${req.method} ${path}`;
	if (path === '/health') {
		res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
		return;
	}
	// Anything else the layout asks for gets an empty, well-formed answer.
	const body = key in routes ? routes[key] : { data: [], count: 0 };
	const status = req.method === 'POST' && key in routes ? 202 : 200;
	res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
});

server.listen(port, '127.0.0.1', () => {
	console.log(`e2e stub backend listening on http://127.0.0.1:${port}`);
});
