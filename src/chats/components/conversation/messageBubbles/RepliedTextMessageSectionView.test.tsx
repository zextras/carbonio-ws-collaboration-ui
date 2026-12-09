/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act } from '@testing-library/react';

import RepliedTextMessageSectionView from './RepliedTextMessageSectionView';
import useStore from '../../../../store/Store';
import {
	createMockMember,
	createMockRoom,
	createMockTextMessage
} from '../../../../tests/createMock';
import { screen, setup } from '../../../../tests/test-utils';
import { RoomType } from '../../../../types/store/RoomTypes';
import * as attachmentUtils from '../../../../utils/attachmentUtils';

const room = createMockRoom({
	id: 'room-replied',
	type: RoomType.ONE_TO_ONE,
	members: [createMockMember({ userId: 'user1', owner: true })]
});

const attachment = { id: 'attachmentId', name: 'photo.png', mimeType: 'image/png', size: 1024 };

const quoted = createMockTextMessage({
	id: 'msg-quoted',
	roomId: room.id,
	from: 'user2',
	date: Date.UTC(2026, 0, 1),
	attachment,
	text: ''
});

const EYE_ICON = 'icon: EyeOutline';

describe('Quoted attachment older than the visibility floor', () => {
	beforeEach(() => {
		useStore.getState().setLoginInfo({ id: 'user1', name: 'user1' });
		useStore.getState().addRooms([room]);
	});

	afterEach(() => {
		act(() => {
			useStore.setState({ session: { ...useStore.getState().session, apiVersion: undefined } });
		});
	});

	test('On 2.0.0 the quote shows the name and the icon only, without thumbnail, preview or download', () => {
		useStore.getState().setApiVersion('2.0.0');
		useStore.getState().clearConversation(room.id, '2026-06-01T00:00:00.000Z');
		const spyThumbnail = vi.spyOn(attachmentUtils, 'getAttachmentThumbnailURL');

		setup(<RepliedTextMessageSectionView repliedMessageRef={quoted} isMyMessage={false} />);

		expect(screen.getByText(attachment.name)).toBeVisible();
		expect(screen.queryByTestId(EYE_ICON)).not.toBeInTheDocument();
		expect(screen.queryByTestId('icon: DownloadOutline')).not.toBeInTheDocument();
		expect(spyThumbnail).not.toHaveBeenCalled();
	});

	test('On 2.0.0 the quote keeps the preview when the quoted message is newer than the floor', () => {
		useStore.getState().setApiVersion('2.0.0');
		useStore.getState().clearConversation(room.id, '2025-06-01T00:00:00.000Z');

		setup(<RepliedTextMessageSectionView repliedMessageRef={quoted} isMyMessage={false} />);

		expect(screen.getByTestId(EYE_ICON)).toBeInTheDocument();
	});

	test('On 1.x the quoted attachment is unchanged', () => {
		useStore.getState().setApiVersion('1.6.14');
		useStore.getState().clearConversation(room.id, '2026-06-01T00:00:00.000Z');

		setup(<RepliedTextMessageSectionView repliedMessageRef={quoted} isMyMessage={false} />);

		expect(screen.getByTestId(EYE_ICON)).toBeInTheDocument();
	});
});
