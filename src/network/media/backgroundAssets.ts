/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const tasksVisionFiles = [
	new URL(
		'../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js',
		import.meta.url
	),
	new URL(
		'../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm',
		import.meta.url
	),
	new URL(
		'../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js',
		import.meta.url
	),
	new URL(
		'../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm',
		import.meta.url
	)
];

const segmenterModel = new URL(
	'../../meetings/assets/models/selfie_segmenter.tflite',
	import.meta.url
);

export const backgroundAssetPaths = (): { tasksVisionFileSet: string; modelAssetPath: string } => {
	const loader = tasksVisionFiles[0].href;
	return {
		tasksVisionFileSet: loader.slice(0, loader.lastIndexOf('/')),
		modelAssetPath: segmenterModel.href
	};
};
