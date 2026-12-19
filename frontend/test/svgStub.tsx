// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { SVGProps } from 'react';

// Stand-in for SVG icons in unit tests (see vitest.config.ts).
const SvgStub = (props: SVGProps<SVGSVGElement>) => <svg aria-hidden {...props} />;

export default SvgStub;
