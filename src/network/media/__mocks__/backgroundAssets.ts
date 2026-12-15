/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const backgroundAssetPaths = (): { tasksVisionFileSet: string; modelAssetPath: string } => ({
	tasksVisionFileSet: 'http://localhost/tasks-vision',
	modelAssetPath: 'http://localhost/selfie_segmenter.tflite'
});
