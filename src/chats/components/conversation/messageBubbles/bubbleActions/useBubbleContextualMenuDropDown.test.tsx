/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { screen, renderHook } from '@testing-library/react';

import useBubbleContextualMenuDropDown from './useBubbleContextualMenuDropDown';
import * as attachmentsApi from '../../../../../network/apis/AttachmentsApi';
import { chatClient } from '../../../../../network/chatClient/ChatClient';
import useStore from '../../../../../store/Store';
import {
	createMockAttributesList,
	createMockRoom,
	createMockTextMessage
} from '../../../../../tests/createMock';
import { ProvidersWrapper, setup } from '../../../../../tests/test-utils';
import { RoomBe } from '../../../../../types/network/models/roomBeTypes';
import { messageActionType } from '../../../../../types/store/ActiveConversationTypes';
import { TextMessage } from '../../../../../types/store/ChatsRegistryTypes';
import { RoomType } from '../../../../../types/store/RoomTypes';
import { RootStore } from '../../../../../types/store/StoreTypes';

const iconArrowIosDownward = 'icon: ArrowIosDownward';
const messageNotDeleted = 'Message not deleted';

const mockedRoom: RoomBe = createMockRoom({
	id: 'roomId',
	type: RoomType.GROUP
});

const mySessionId = 'mySessionId';

const simpleMyTextMessage: TextMessage = createMockTextMessage({
	roomId: mockedRoom.id,
	date: Date.now() - 6000
});

const repliedMyTextMessage: TextMessage = createMockTextMessage({
	roomId: mockedRoom.id,
	replyTo: 'replyToId',
	date: Date.now() - 6000,
	repliedMessage: createMockTextMessage({ id: 'replyToId', roomId: mockedRoom.id })
});

const forwardedMyTextMessage: TextMessage = createMockTextMessage({
	roomId: mockedRoom.id,
	from: mySessionId,
	date: Date.now() - 6000,
	forwarded: { id: 'forwardedId', date: 1661441294393, from: 'userId2', count: 1 }
});

const attachmentMyTextMessage: TextMessage = createMockTextMessage({
	roomId: mockedRoom.id,
	date: Date.now() - 6000,
	attachment: { id: 'id', name: 'file', mimeType: 'image/png', size: 122312 }
});

const myMessagesTypes: Array<[string, TextMessage]> = [
	['simple', simpleMyTextMessage],
	['replied', repliedMyTextMessage],
	['forwarded', forwardedMyTextMessage],
	['attachment', attachmentMyTextMessage]
];

const simpleTextMessage: TextMessage = createMockTextMessage({
	roomId: mockedRoom.id,
	from: mySessionId,
	date: Date.now() - 60
});

const repliedTextMessage: TextMessage = createMockTextMessage({
	roomId: mockedRoom.id,
	from: mySessionId,
	date: Date.now() - 6000,
	replyTo: 'replyToId',
	repliedMessage: createMockTextMessage({ id: 'replyToId', roomId: mockedRoom.id })
});

const forwardedTextMessage: TextMessage = createMockTextMessage({
	roomId: mockedRoom.id,
	from: mySessionId,
	date: Date.now() - 6000,
	forwarded: { id: 'forwardedId', date: 1661441294393, from: 'userId2', count: 1 }
});

const attachmentTextMessage: TextMessage = createMockTextMessage({
	roomId: mockedRoom.id,
	from: mySessionId,
	date: Date.now() - 60,
	attachment: { id: 'id', name: 'file', mimeType: 'image/png', size: 122312 }
});

const messageTypes: Array<[string, TextMessage]> = [
	['simple', simpleTextMessage],
	['replied', repliedTextMessage],
	['forwarded', forwardedTextMessage],
	['attachment', attachmentTextMessage]
];

beforeEach(() => {
	const store: RootStore = useStore.getState();
	store.addRooms([mockedRoom]);
	store.setAttributes(createMockAttributesList());
});

describe('Bubble Contextual Menu - other user messages', () => {
	test.each(messageTypes)('Test %s text message', async (msgType, msg) => {
		useStore.getState().newMessage(msg);
		const { result } = renderHook(() => useBubbleContextualMenuDropDown(msg, false), {
			wrapper: ProvidersWrapper
		});
		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		// Actions
		const replyAction = screen.getByText(/Reply/i);
		expect(replyAction).toBeInTheDocument();
		const copyAction = screen.getByText(/Copy/i);
		expect(copyAction).toBeInTheDocument();
		const forwardAction = screen.getByText(/Forward/i);
		expect(forwardAction).toBeInTheDocument();
		const downloadAction = screen.queryByText(/Download/i);
		const previewAction = screen.queryByText(/Preview/i);

		const editAction = screen.queryByText(/Edit/i);
		const deleteForAllAction = screen.queryByText(/Delete for all/i);
		if (msg.attachment) {
			expect(editAction).not.toBeInTheDocument();
			expect(deleteForAllAction).not.toBeInTheDocument();
			expect(downloadAction).toBeInTheDocument();
			expect(previewAction).toBeInTheDocument();
		} else {
			expect(editAction).not.toBeInTheDocument();
			expect(deleteForAllAction).not.toBeInTheDocument();
			expect(downloadAction).not.toBeInTheDocument();
			expect(previewAction).not.toBeInTheDocument();
		}
	});

	test('If forward mode is active, the forward action should not be present', async () => {
		const store: RootStore = useStore.getState();
		store.newMessage(simpleTextMessage);
		store.setForwardMessageList(mockedRoom.id, simpleTextMessage);

		const { result } = renderHook(() => useBubbleContextualMenuDropDown(simpleTextMessage, false), {
			wrapper: ProvidersWrapper
		});
		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		expect(screen.queryByText(/Forward/i)).not.toBeInTheDocument();
	});

	test('Reply a message after starting an edit should reset the input', async () => {
		const store: RootStore = useStore.getState();
		store.newMessage(simpleTextMessage);
		store.setDraftMessage(simpleTextMessage.roomId, simpleTextMessage.text);
		store.setReferenceMessage(simpleTextMessage.roomId, {
			messageId: simpleTextMessage.id,
			senderId: simpleTextMessage.from,
			stanzaId: simpleTextMessage.stanzaId,
			actionType: messageActionType.EDIT,
			attachment: simpleTextMessage.attachment
		});

		const { result } = renderHook(() => useBubbleContextualMenuDropDown(simpleTextMessage, false), {
			wrapper: ProvidersWrapper
		});

		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		const replyAction = screen.getByText(/Reply/i);
		await user.click(replyAction);

		const { draftMessage } = useStore.getState().activeConversations[simpleTextMessage.roomId];
		expect(draftMessage).toBeUndefined();
	});
});

describe('Bubble Contextual Menu - my messages', () => {
	test.each(myMessagesTypes)('Test %s text message', async (msgType, msg) => {
		const { result } = renderHook(() => useBubbleContextualMenuDropDown(msg, true), {
			wrapper: ProvidersWrapper
		});

		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		// Actions
		const replyAction = screen.getByText(/Reply/i);
		expect(replyAction).toBeInTheDocument();
		const copyAction = screen.getByText(/Copy/i);
		expect(copyAction).toBeInTheDocument();
		const forwardAction = screen.getByText(/Forward/i);
		expect(forwardAction).toBeInTheDocument();
		const deleteForAllAction = screen.getByText(/Delete for all/i);
		expect(deleteForAllAction).toBeInTheDocument();

		if (msg.forwarded) {
			expect(screen.queryByText(/Edit/i)).not.toBeInTheDocument();
		} else {
			expect(screen.getByText(/Edit/i)).toBeInTheDocument();
		}

		const downloadAction = screen.queryByText(/Download/i);
		const previewAction = screen.queryByText(/Preview/i);
		if (msg.attachment) {
			expect(downloadAction).toBeInTheDocument();
			expect(previewAction).toBeInTheDocument();
		} else {
			expect(downloadAction).not.toBeInTheDocument();
			expect(previewAction).not.toBeInTheDocument();
		}
	});

	test('if the server refuses the deletion, the user is told that the message was not deleted', async () => {
		vi.spyOn(chatClient, 'sendChatMessageDeletion').mockResolvedValue(false);
		const { result } = renderHook(
			() => useBubbleContextualMenuDropDown(simpleMyTextMessage, true),
			{
				wrapper: ProvidersWrapper
			}
		);
		const { user } = setup(result.current.MenuDropdown);
		await user.click(screen.getByTestId(iconArrowIosDownward));

		await user.click(screen.getByText(/Delete for all/i));

		expect(await screen.findByText(messageNotDeleted)).toBeVisible();
	});

	test('if the deletion of the attachment is refused, the user is told that the message was not deleted', async () => {
		vi.spyOn(attachmentsApi, 'deleteAttachment').mockRejectedValue(new Error('refused'));
		const { result } = renderHook(
			() => useBubbleContextualMenuDropDown(attachmentMyTextMessage, true),
			{
				wrapper: ProvidersWrapper
			}
		);
		const { user } = setup(result.current.MenuDropdown);
		await user.click(screen.getByTestId(iconArrowIosDownward));

		await user.click(screen.getByText(/Delete for all/i));

		expect(await screen.findByText(messageNotDeleted)).toBeVisible();
	});

	test('if the deletion rejects, the user is told that the message was not deleted', async () => {
		vi.spyOn(chatClient, 'sendChatMessageDeletion').mockRejectedValue(new Error('rejected'));
		const { result } = renderHook(
			() => useBubbleContextualMenuDropDown(simpleMyTextMessage, true),
			{
				wrapper: ProvidersWrapper
			}
		);
		const { user } = setup(result.current.MenuDropdown);
		await user.click(screen.getByTestId(iconArrowIosDownward));

		await user.click(screen.getByText(/Delete for all/i));

		expect(await screen.findByText(messageNotDeleted)).toBeVisible();
	});

	test('if that message is being edited, the delete for all action should not be present', async () => {
		const store: RootStore = useStore.getState();
		store.newMessage(simpleTextMessage);
		store.setDraftMessage(simpleTextMessage.roomId, simpleTextMessage.text);
		store.setReferenceMessage(simpleTextMessage.roomId, {
			messageId: simpleTextMessage.id,
			senderId: simpleTextMessage.from,
			stanzaId: simpleTextMessage.stanzaId,
			actionType: messageActionType.EDIT,
			attachment: simpleTextMessage.attachment
		});

		const { result } = renderHook(() => useBubbleContextualMenuDropDown(simpleTextMessage, true), {
			wrapper: ProvidersWrapper
		});
		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		expect(screen.queryByText(/Delete for all/i)).not.toBeInTheDocument();
	});

	test('if that message is being replied, the delete action should not be present', async () => {
		const store: RootStore = useStore.getState();
		store.newMessage(simpleTextMessage);
		store.setDraftMessage(simpleTextMessage.roomId, simpleTextMessage.text);
		store.setReferenceMessage(simpleTextMessage.roomId, {
			messageId: simpleTextMessage.id,
			senderId: simpleTextMessage.from,
			stanzaId: simpleTextMessage.stanzaId,
			actionType: messageActionType.REPLY,
			attachment: simpleTextMessage.attachment
		});

		const { result } = renderHook(() => useBubbleContextualMenuDropDown(simpleTextMessage, true), {
			wrapper: ProvidersWrapper
		});
		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		expect(screen.queryByText(/Delete for all/i)).not.toBeInTheDocument();
	});

	test('if forward mode is active, the forward action should not be present', async () => {
		const store: RootStore = useStore.getState();
		store.newMessage(simpleTextMessage);
		store.setForwardMessageList(mockedRoom.id, simpleTextMessage);

		const { result } = renderHook(() => useBubbleContextualMenuDropDown(simpleTextMessage, true), {
			wrapper: ProvidersWrapper
		});
		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		expect(screen.queryByText(/Forward/i)).not.toBeInTheDocument();
	});

	test('Forward mode is turned on', async () => {
		const store: RootStore = useStore.getState();
		store.newMessage(simpleTextMessage);

		const { result } = renderHook(() => useBubbleContextualMenuDropDown(simpleTextMessage, true), {
			wrapper: ProvidersWrapper
		});
		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		const forwardAction = await screen.findByText(/Forward/i);
		await user.click(forwardAction);

		const storeUpdated = useStore.getState();

		expect(storeUpdated.activeConversations[mockedRoom.id].forwardMessageList).toStrictEqual([
			simpleTextMessage
		]);
	});
	test('Edit a message', async () => {
		const store: RootStore = useStore.getState();
		store.newMessage(simpleTextMessage);

		const { result } = renderHook(() => useBubbleContextualMenuDropDown(simpleTextMessage, true), {
			wrapper: ProvidersWrapper
		});
		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		const editAction = await screen.findByText(/Edit/i);
		await user.click(editAction);

		const storeUpdated = useStore.getState();

		expect(storeUpdated.activeConversations[mockedRoom.id].referenceMessage).toBeDefined();
	});
	test('Copy a message', async () => {
		const store: RootStore = useStore.getState();
		store.newMessage(simpleTextMessage);
		const { result } = renderHook(() => useBubbleContextualMenuDropDown(simpleTextMessage, true), {
			wrapper: ProvidersWrapper
		});
		const { user } = setup(result.current.MenuDropdown);
		const arrowButton = screen.getByTestId(iconArrowIosDownward);
		await user.click(arrowButton);

		const copyAction = await screen.findByText(/Copy/i);
		await user.click(copyAction);

		const copiedText = await window.navigator.clipboard.readText();
		expect(copiedText).toEqual(simpleTextMessage.text);
	});
});
