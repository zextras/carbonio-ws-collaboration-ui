/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { includes } from 'lodash';

import { charToUnicode } from './textUtils';
import useStore from '../store/Store';
import { AdditionalHeaders } from '../types/network/models/attachmentTypes';
import { Version } from '../types/store/SessionTypes';

export const BASE_PATH = '/services/chats/';
export const wscApiVersionHeader = 'X-WSC-API-VERSION';
export const contentTypeHeader = 'Content-Type';

export enum RequestType {
	GET = 'GET',
	POST = 'POST',
	PUT = 'PUT',
	DELETE = 'DELETE'
}

export const buildQueryString = (
	params: Record<string, string | number | boolean | undefined | null>
): string => {
	const searchParams = new URLSearchParams();
	Object.entries(params).forEach(([key, value]) => {
		if (value !== undefined && value !== null) searchParams.append(key, String(value));
	});
	const queryString = searchParams.toString();
	return queryString ? `?${queryString}` : '';
};

const MAX_VERSION_MISMATCH_RETRIES = 3;

export class ResponseError extends Error {
	readonly status: number;

	readonly retryAfterMs?: number;

	constructor(status: number, retryAfterMs?: number) {
		super('status ko');
		this.status = status;
		this.retryAfterMs = retryAfterMs;
	}
}

const retryAfterMs = (header: string | null): number | undefined => {
	if (!header) return undefined;
	const seconds = Number(header);
	if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
	const date = Date.parse(header);
	return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
};

export const responseStatus = (reason: unknown): number | undefined =>
	reason instanceof ResponseError ? reason.status : undefined;

const buildHeaders = (): Headers => {
	const headers = new Headers();
	const { queueId, apiVersion } = useStore.getState().session;
	if (queueId) headers.append('queue-id', queueId);
	if (apiVersion) headers.append(wscApiVersionHeader, apiVersion);
	return headers;
};

const handleResponse = async (response: Response): Promise<any> => {
	if (!response.ok) {
		if (response.status === 422) {
			const { session, setApiVersion } = useStore.getState();
			const serverApiVersion = response.headers.get(wscApiVersionHeader) as Version;
			const clientApiVersion = session.apiVersion;
			if (
				!!serverApiVersion &&
				serverApiVersion !== clientApiVersion &&
				session.supportedVersions?.includes(serverApiVersion)
			) {
				setApiVersion(serverApiVersion as Version);
				return Promise.reject(new Error('version_mismatch'));
			}
		}
		return Promise.reject(new ResponseError(response.status));
	}

	const contentType = response.headers.get(contentTypeHeader);
	if (contentType === 'application/json') return response.json();
	if (includes(contentType, 'image/')) return response.blob();
	return response;
};

export function fetchAPI<T>(
	endpoint: string,
	method: RequestType,
	data?: Record<string, unknown> | Array<Record<string, unknown>>,
	retryCount = 0
): Promise<T> {
	const headers = buildHeaders();
	headers.append(contentTypeHeader, 'application/json');
	return fetch(BASE_PATH + endpoint, {
		method,
		headers,
		body: JSON.stringify(data)
	})
		.then((resp: Response) => handleResponse(resp))
		.catch((err: Error): Promise<any> => {
			if (err.message === 'version_mismatch' && retryCount < MAX_VERSION_MISMATCH_RETRIES) {
				return fetchAPI(endpoint, method, data, retryCount + 1);
			}
			return Promise.reject(err);
		});
}

export const sendKeepaliveAPI = (
	endpoint: string,
	data: Record<string, unknown>
): Promise<void> => {
	const headers = buildHeaders();
	headers.append(contentTypeHeader, 'application/json');
	return fetch(BASE_PATH + endpoint, {
		method: RequestType.POST,
		headers,
		body: JSON.stringify(data),
		keepalive: true
	}).then((response) => {
		if (!response.ok) {
			throw new ResponseError(response.status, retryAfterMs(response.headers.get('Retry-After')));
		}
	});
};

export const sendFileFetchAPI = (
	endpoint: string,
	method: RequestType,
	file: File,
	signal?: AbortSignal,
	optionalFields?: AdditionalHeaders
): Promise<any> => {
	const formData = new FormData();
	formData.append('file', file, charToUnicode(file.name));
	formData.append('contentLength', file.size.toString());
	optionalFields?.description &&
		formData.append('description', charToUnicode(optionalFields.description));
	optionalFields?.messageId && formData.append('messageId', optionalFields.messageId);
	optionalFields?.replyId && formData.append('replyId', optionalFields?.replyId);
	optionalFields?.area && formData.append('area', optionalFields.area);

	return fetch(BASE_PATH + endpoint, {
		method,
		headers: buildHeaders(),
		body: formData,
		signal
	})
		.then((resp: Response) => handleResponse(resp))
		.catch((err: Error) => Promise.reject(err));
};

export const uploadFileFetchAPI = (
	endpoint: string,
	requestType: RequestType,
	file: File,
	signal?: AbortSignal,
	optionalFields?: AdditionalHeaders
): Promise<any> =>
	new Promise<any>((resolve, reject) => {
		const reader = new FileReader();
		reader.addEventListener('load', () => {
			// Headers have to be encoded in unicode to be sent
			const headers = buildHeaders();
			headers.append('fileName', charToUnicode(file.name));
			headers.append('mimeType', file.type || 'application/octet-stream');
			if (optionalFields) {
				optionalFields.description &&
					headers.append('description', charToUnicode(optionalFields.description));
				optionalFields.messageId && headers.append('messageId', optionalFields.messageId);
				optionalFields.replyId && headers.append('replyId', optionalFields.replyId);
				optionalFields.area && headers.append('area', optionalFields.area);
			}

			fetch(BASE_PATH + endpoint, {
				method: requestType,
				headers,
				body: reader.result,
				signal
			})
				.then((resp: Response) => {
					if (!resp.ok) reject(new Error());
					const contentType = resp.headers.get(contentTypeHeader);
					if (includes(contentType, 'image/')) resolve(resp.blob());
					else resolve(resp);
				})
				.catch((err: Error) => reject(err));
		});
		reader.addEventListener('error', () => reject(new Error()));
		reader.readAsArrayBuffer(file);
	});
