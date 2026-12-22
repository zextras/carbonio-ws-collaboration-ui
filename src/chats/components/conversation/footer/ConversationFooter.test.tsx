/* eslint-disable testing-library/prefer-user-event */
/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React from 'react';

import { act, createEvent, fireEvent, screen, waitFor } from '@testing-library/react';
import { UserEvent } from '@testing-library/user-event';
import type { FirstAttemptOutcome } from '@zextras/carbonio-ws-collaboration-ui-sdk';

import ConversationFooter from './ConversationFooter';
import * as InfoApi from '../../../../network/apis/InfoApi';
import * as api from '../../../../network/apis/RoomsApi';
import { chatClient } from '../../../../network/chatClient/ChatClient';
import { wscSdk } from '../../../../network/sdk/wscSdk';
import {
	catchUpChatState,
	handleChatReconnection
} from '../../../../network/websocket/wsReconnectionHandler';
import { xmppClient } from '../../../../network/xmpp/XMPPClient';
import useStore from '../../../../store/Store';
import {
	createMockAttributesList,
	createMockFile,
	createMockMember,
	createMockRoom,
	createMockTextMessage,
	createMockUser
} from '../../../../tests/createMock';
import { setup } from '../../../../tests/test-utils';
import { RoomBe } from '../../../../types/network/models/roomBeTypes';
import { FileToUpload, messageActionType } from '../../../../types/store/ActiveConversationTypes';
import { Message } from '../../../../types/store/ChatsRegistryTypes';
import { RoomType } from '../../../../types/store/RoomTypes';
import { RootStore } from '../../../../types/store/StoreTypes';
import { User, UserType } from '../../../../types/store/UserTypes';
import * as attachmentUtils from '../../../../utils/attachmentUtils';
import { now } from '../../../../utils/dateUtils';
import * as FetchUtils from '../../../../utils/FetchUtils';

const iconNavigator2 = 'icon: Navigation2';
const initText = 'we are gonna se';
const iconAttach = 'icon: Attach';
const iconCloseOutline = 'icon: CloseOutline';
const messageNotSentLabel = 'Message not sent. Please try again';

const mockedRoom: RoomBe = createMockRoom({
	id: 'roomTest',
	type: RoomType.GROUP,
	members: [
		createMockMember({ userId: 'idPaolo', owner: true }),
		createMockMember({ userId: 'idRoberto' })
	]
});

const guestUser: User = createMockUser({ type: UserType.GUEST });

const mockedRoomTemporary: RoomBe = createMockRoom({
	id: 'roomTest',
	type: RoomType.TEMPORARY,
	members: [
		createMockMember({ userId: 'idPaolo', owner: true }),
		createMockMember({ userId: guestUser.id })
	]
});

const mockedMessage: Message = createMockTextMessage({
	from: 'idPaolo',
	roomId: mockedRoom.id,
	date: now() - 1
});

const otherMockedMessage: Message = createMockTextMessage({
	from: 'idPaolo',
	roomId: mockedRoom.id,
	date: Date.now(),
	text: 'Hi 2'
});

const storeSetupAdvanced = (): { user: UserEvent; store: RootStore } => {
	const store = useStore.getState();
	const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
	return { user, store };
};

const storeSetupGroup = (): { user: UserEvent; store: RootStore } => {
	const store = useStore.getState();
	store.setAttributes(createMockAttributesList({ carbonioWscMessageEditTimeLimit: '5m' }));
	store.setInboxMessages([mockedMessage]);
	store.newMessage(mockedMessage);
	const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
	return { user, store };
};

const marioPicture = createMockFile({ name: 'Mario', options: { type: 'image/png' } });
const luigiPicture = createMockFile({ name: 'Luigi', options: { type: 'image/png' } });
const peachPicture = createMockFile({ name: 'Peach', options: { type: 'image/png' } });

const draftMessage = 'I am a draft message';

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: 'idPaolo', name: 'Paolo' });
	store.addRooms([mockedRoom]);
});

describe('ConversationFooter', () => {
	test('Open/close emoji picker by hovering it', async () => {
		const { user } = setup(<ConversationFooter roomId={'roomId'} />);

		// Initial state
		expect(screen.queryByTestId('emojiPicker')).not.toBeInTheDocument();

		// hover on emoji button
		const emojiButton = screen.getAllByRole('button')[0];
		await user.hover(emojiButton);
		const emojiPicker = await screen.findByTestId('emojiPicker');
		expect(emojiPicker).toBeInTheDocument();

		// hover on emojiPicker
		await user.hover(emojiPicker);
		expect(emojiPicker).toBeInTheDocument();

		// hover on textarea for closing the emojiPicker
		const textArea = await screen.findByRole('textbox');
		await user.hover(textArea);
		await waitFor(() => expect(emojiPicker).not.toBeInTheDocument());
	});

	test('Send message button status - initial status', () => {
		setup(<ConversationFooter roomId={'roomId'} />);
		expect(screen.getByTestId(iconNavigator2).parentNode).toBeDisabled();
	});

	test('Send message button status - spaces and text', async () => {
		const { user } = setup(<ConversationFooter roomId={'roomId'} />);
		const textArea = screen.getByRole('textbox');
		await user.type(textArea, ' hi! ');
		expect(screen.getByTestId(iconNavigator2).parentNode).not.toBeDisabled();
	});

	test('Send message button status - only spaces', async () => {
		const { user } = setup(<ConversationFooter roomId={'roomId'} />);
		const textArea = screen.getByRole('textbox');
		await user.type(textArea, '     ');
		expect(screen.getByTestId(iconNavigator2).parentNode).toBeDisabled();
	});

	test('Select file button', async () => {
		const { user } = setup(<ConversationFooter roomId={'roomId'} />);
		const selectFileButton = screen.getByTestId(iconAttach);
		expect(selectFileButton).toBeVisible();

		// Button status while user writes
		const textArea = screen.getByRole('textbox');
		await user.type(textArea, ' hi! ');
		expect(selectFileButton).toBeVisible();
	});

	test('User type some text in the composer => text is displayed and button to send si enabled', async () => {
		const { user } = setup(<ConversationFooter roomId={'roomId'} />);
		const textArea = screen.getByRole('textbox');
		await user.type(textArea, ' hi! ');
		expect(screen.getByTestId(iconNavigator2).parentNode).not.toBeDisabled();
		const textAreaUpdated = screen.getByRole('textbox');
		expect(textAreaUpdated as HTMLTextAreaElement).toHaveValue(' hi! ');
	});

	test('User copy/paste some text in the text input', async () => {
		const { user } = storeSetupAdvanced();
		const textToPaste = 'some generic text';
		await user.paste(textToPaste);
		const composer = await screen.findByTestId('textAreaComposer');
		expect((composer as HTMLTextAreaElement).value).toBe(textToPaste);
		const uploadManager = screen.queryByTestId('upload_attachment_manager');
		expect(uploadManager).not.toBeInTheDocument();
	});

	test('input has text and user paste other text => text will be concatenated to the previous in the input', async () => {
		const { user } = storeSetupAdvanced();
		const initialText = initText;
		const textToPaste = 'some generic text';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		composerTextArea.focus();
		await user.paste(textToPaste);
		const composer = await screen.findByTestId('textAreaComposer');
		expect((composer as HTMLTextAreaElement).value).toBe(`${initialText}${textToPaste}`);
		const uploadManager = screen.queryByTestId('upload_attachment_manager');
		expect(uploadManager).not.toBeInTheDocument();
	});

	test('User copy/paste an image in the text input', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		storeSetupAdvanced();
		const composerTextArea = screen.getByRole('textbox');
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const composer = await screen.findByTestId('textAreaComposer');
		expect((composer as HTMLTextAreaElement).value).toBe('');
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(1);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		const uploadManager = screen.queryByTestId('upload_attachment_manager');
		expect(uploadManager).toBeInTheDocument();
		expect(imageCopied).toBeInTheDocument();
	});

	test('User copy/paste multiple images in the text input', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		storeSetupAdvanced();
		const composerTextArea = screen.getByRole('textbox');
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture, luigiPicture, peachPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const composer = await screen.findByTestId('textAreaComposer');
		expect((composer as HTMLTextAreaElement).value).toBe('');
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(3);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		const uploadManager = screen.queryByTestId('upload_attachment_manager');
		expect(uploadManager).toBeInTheDocument();
		expect(imageCopied).toBeInTheDocument();
	});

	test('input has text and user paste an image => upload manger will display the image selected with the input focused with the text', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = initText;
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(1);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		const composer = await screen.findByTestId('textAreaComposer');
		expect((composer as HTMLTextAreaElement).value).toBe(initialText);
		expect(imageCopied).toBeInTheDocument();
	});

	test('input has text and user paste more images => upload manger will display the first image selected with the input focused with the text', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = initText;
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture, luigiPicture, peachPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(3);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		const composer = await screen.findByTestId('textAreaComposer');
		expect((composer as HTMLTextAreaElement).value).toBe(initialText);
		expect(imageCopied).toBeInTheDocument();
	});

	test('User can reply to a message attaching a file', async () => {
		const store = useStore.getState();
		// Set reply message
		const originalMessage = createMockTextMessage({
			roomId: mockedRoom.id,
			from: 'senderId',
			id: 'messageId'
		});
		store.newMessage(originalMessage);
		store.setReferenceMessage(mockedRoom.id, {
			messageId: originalMessage.id,
			senderId: originalMessage.from,
			stanzaId: originalMessage.stanzaId,
			actionType: messageActionType.REPLY
		});

		setup(<ConversationFooter roomId={mockedRoom.id} />);

		const attachFileButton = screen.getByTestId('icon: Attach');
		expect(attachFileButton).toBeEnabled();

		const sendButton = screen.getByTestId(iconNavigator2);
		expect(sendButton).toBeEnabled();
	});

	test('User can reply to a message with a message and send it', async () => {
		const store = useStore.getState();
		const spySendChatMessageReply = vi.spyOn(xmppClient, 'sendChatMessageReply');
		const textToSend = 'hi!';
		store.updateHistory(mockedRoom.id, [mockedMessage]);

		// Set reply message
		store.setReferenceMessage(mockedRoom.id, {
			messageId: mockedMessage.id,
			senderId: mockedMessage.from,
			stanzaId: mockedMessage.stanzaId,
			actionType: messageActionType.REPLY
		});
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const textArea = screen.getByRole('textbox');
		await user.type(textArea, textToSend);
		const sendButton = screen.getByTestId(iconNavigator2);
		await user.click(sendButton);
		await waitFor(() => expect(spySendChatMessageReply).toHaveBeenCalled());
	});

	test('A message that cannot be sent goes back to the composer and a snackbar says so', async () => {
		vi.spyOn(chatClient, 'sendChatMessage').mockResolvedValue(false);
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const textArea = screen.getByRole('textbox');
		await user.type(textArea, 'not sent');
		await user.click(screen.getByTestId(iconNavigator2));

		expect(await screen.findByText(messageNotSentLabel)).toBeVisible();
		expect(textArea).toHaveValue('not sent');
	});

	test('A reply that cannot be sent goes back to the composer with its quote', async () => {
		const store = useStore.getState();
		vi.spyOn(chatClient, 'sendChatMessageReply').mockResolvedValue(false);
		store.updateHistory(mockedRoom.id, [mockedMessage]);
		store.setReferenceMessage(mockedRoom.id, {
			messageId: mockedMessage.id,
			senderId: mockedMessage.from,
			stanzaId: mockedMessage.stanzaId,
			actionType: messageActionType.REPLY
		});
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const textArea = screen.getByRole('textbox');
		await user.type(textArea, 'reply not sent');
		await user.click(screen.getByTestId(iconNavigator2));

		expect(await screen.findByText(messageNotSentLabel)).toBeVisible();
		expect(textArea).toHaveValue('reply not sent');
		expect(screen.getByText('Reply to yourself')).toBeVisible();
	});

	test('An edit that cannot be sent goes back to the composer with its quote and a snackbar says it was not edited', async () => {
		const store = useStore.getState();
		vi.spyOn(chatClient, 'sendChatMessageEdit').mockResolvedValue(false);
		store.updateHistory(mockedRoom.id, [mockedMessage]);
		store.setReferenceMessage(mockedRoom.id, {
			messageId: mockedMessage.id,
			senderId: mockedMessage.from,
			stanzaId: mockedMessage.stanzaId,
			actionType: messageActionType.EDIT
		});
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const textArea = screen.getByRole('textbox');
		await user.type(textArea, 'edit not sent');
		await user.click(screen.getByTestId(iconNavigator2));

		expect(await screen.findByText('Message not edited')).toBeVisible();
		expect(screen.queryByText(messageNotSentLabel)).not.toBeInTheDocument();
		expect(textArea).toHaveValue('edit not sent');
		expect(screen.getByText('Edit your message')).toBeVisible();
	});

	test('A message that fails before React clears the composer still goes back to it', async () => {
		vi.spyOn(chatClient, 'sendChatMessage').mockReturnValue(Promise.resolve(false));
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
		const textArea = screen.getByRole('textbox');
		await user.type(textArea, 'failed at once');

		// Outside act, like a browser click: React clears the composer in a later microtask
		const reactActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
		try {
			screen.getByTestId(iconNavigator2).closest('button')?.click();
			await new Promise((resolve) => {
				setTimeout(resolve, 50);
			});
		} finally {
			(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				reactActEnvironment;
		}
		expect(await screen.findByText(messageNotSentLabel)).toBeVisible();
		expect(textArea).toHaveValue('failed at once');
	});

	test('A message that cannot be sent leaves the text written in the meantime', async () => {
		let resolveSend: ((sent: boolean) => void) | undefined;
		vi.spyOn(chatClient, 'sendChatMessage').mockReturnValue(
			new Promise((resolve) => {
				resolveSend = resolve;
			})
		);
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const textArea = screen.getByRole('textbox');
		await user.type(textArea, 'not sent');
		await user.click(screen.getByTestId(iconNavigator2));
		await user.type(textArea, 'written meanwhile');
		act(() => resolveSend?.(false));

		expect(await screen.findByText(messageNotSentLabel)).toBeVisible();
		expect(textArea).toHaveValue('written meanwhile');
	});

	test('User can edit a message and send it', async () => {
		const spySendChatMessageEdit = vi.spyOn(xmppClient, 'sendChatMessageEdit');
		const store = useStore.getState();
		store.updateHistory(mockedRoom.id, [mockedMessage]);

		// Set reply message
		store.setReferenceMessage(mockedRoom.id, {
			messageId: mockedMessage.id,
			senderId: mockedMessage.from,
			stanzaId: mockedMessage.stanzaId,
			actionType: messageActionType.EDIT
		});

		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const textArea = screen.getByRole('textbox');
		await user.type(textArea, ' hi! ');
		const sendButton = screen.getByTestId(iconNavigator2);
		await user.click(sendButton);

		await waitFor(() => expect(spySendChatMessageEdit).toHaveBeenCalled());
	});

	test('User can edit a message and send it as empty to trigger delete modal message', async () => {
		const store = useStore.getState();
		store.updateHistory(mockedRoom.id, [mockedMessage]);

		// Set reply message
		store.setReferenceMessage(mockedRoom.id, {
			messageId: mockedMessage.id,
			senderId: mockedMessage.from,
			stanzaId: mockedMessage.stanzaId,
			actionType: messageActionType.EDIT
		});

		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const textArea = screen.getByRole('textbox');
		await user.clear(textArea);
		const sendButton = screen.getByTestId(iconNavigator2);
		await user.click(sendButton);

		const deleteModalTitle = await screen.findByText(`Delete selected message?`);
		expect(deleteModalTitle).toBeInTheDocument();
	});
});

describe('Send message', () => {
	test('Send a message', async () => {
		const { user } = setup(<ConversationFooter roomId={'roomId'} />);
		const textArea = screen.getByRole('textbox');
		await user.type(textArea, ' hi! ');
		const sendButton = screen.getByTestId(iconNavigator2);
		expect(sendButton).not.toBeDisabled();
		await user.click(sendButton);
		expect(textArea).toHaveValue('');
	});

	test('Send a message with attachment - image', async () => {
		const spyOnAddRoomAttachment = vi.spyOn(api, 'addRoomAttachment');
		const spyOnGetImageSize = vi.spyOn(attachmentUtils, 'getImageSize');
		spyOnGetImageSize.mockImplementation(() => Promise.resolve({ width: 10, height: 10 }));

		const testImageFile = new File(['hello'], 'hello.png', { type: 'image/png' });
		const { user } = storeSetupAdvanced();

		const input = screen.getByTestId('inputSelector') as HTMLInputElement;

		await user.upload(input, testImageFile);
		expect(useStore.getState().activeConversations[mockedRoom.id].filesToAttach).toHaveLength(1);

		const sendButton = screen.getByTestId(iconNavigator2);
		await user.click(sendButton);

		await waitFor(() => {
			expect(spyOnGetImageSize).toHaveBeenCalledTimes(1);
			expect(spyOnAddRoomAttachment).toHaveBeenCalled();
		});
		const updatedStore = useStore.getState();
		expect(updatedStore.activeConversations[mockedRoom.id].filesToAttach).toBeUndefined();
	});

	test('Send a message with attachment - pdf', async () => {
		const spyOnAddRoomAttachment = vi.spyOn(api, 'addRoomAttachment');
		const testPdfFile = new File(['hello'], 'hello.pdf', { type: 'application/pdf' });
		const { user } = storeSetupAdvanced();

		const input = screen.getByTestId('inputSelector') as HTMLInputElement;

		await user.upload(input, testPdfFile);
		expect(useStore.getState().activeConversations[mockedRoom.id].filesToAttach).toHaveLength(1);

		const sendButton = screen.getByTestId(iconNavigator2);
		await user.click(sendButton);

		await waitFor(() => {
			expect(spyOnAddRoomAttachment).toHaveBeenCalledTimes(1);
		});
		const updatedStore = useStore.getState();
		expect(updatedStore.activeConversations[mockedRoom.id].filesToAttach).toBeUndefined();
	});

	test('Send a message with attachment - other extension', async () => {
		const spyOnAddRoomAttachment = vi.spyOn(api, 'addRoomAttachment');
		const testFile = new File(['hello'], 'hello.xls', { type: 'application/ms-excel' });
		const { user } = storeSetupAdvanced();

		const input = screen.getByTestId('inputSelector') as HTMLInputElement;

		await user.upload(input, testFile);
		expect(useStore.getState().activeConversations[mockedRoom.id].filesToAttach).toHaveLength(1);

		const sendButton = screen.getByTestId(iconNavigator2);
		await user.click(sendButton);

		await waitFor(() => {
			expect(spyOnAddRoomAttachment).toHaveBeenCalledTimes(1);
		});
		const updatedStore = useStore.getState();
		expect(updatedStore.activeConversations[mockedRoom.id].filesToAttach).toBeUndefined();
	});

	test("attachment selector shouldn't be present if the user is a guest", () => {
		const store = useStore.getState();
		store.addRooms([mockedRoomTemporary]);
		store.setLoginInfo({ id: guestUser.id, name: guestUser.name, userType: guestUser.type });
		store.setUserInfo([guestUser]);
		setup(<ConversationFooter roomId={mockedRoom.id} />);

		expect(screen.queryByTestId(iconAttach)).not.toBeInTheDocument();
	});

	describe('Files uploaded one after another', () => {
		const sendTwoFiles = async (): Promise<void> => {
			vi.spyOn(attachmentUtils, 'getImageSize').mockResolvedValue({ width: 10, height: 10 });
			const { user } = storeSetupAdvanced();
			const input = screen.getByTestId('inputSelector') as HTMLInputElement;
			await user.upload(input, [
				new File(['a'], 'first.png', { type: 'image/png' }),
				new File(['b'], 'second.png', { type: 'image/png' })
			]);
			await user.click(screen.getByTestId(iconNavigator2));
		};

		test('A first file whose first attempt is uncertain does not hold the next one', async () => {
			const spy = vi
				.spyOn(api, 'addRoomAttachment')
				.mockImplementation((roomId, file, optionalFields, signal, onFirstAttemptSettled) => {
					if (file.name === 'first.png') {
						onFirstAttemptSettled?.('pending');
						return new Promise<{ id: string }>(() => {
							// never settles: a background retry
						});
					}
					return Promise.resolve({ id: 'second' });
				});

			await sendTwoFiles();

			await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
			expect(spy.mock.calls.map((call) => call[1].name)).toEqual(['first.png', 'second.png']);
		});

		test('The next file never starts before the first attempt of the previous one is over', async () => {
			let endFirstAttempt = vi.fn<(outcome: FirstAttemptOutcome) => void>();
			const spy = vi
				.spyOn(api, 'addRoomAttachment')
				.mockImplementation((roomId, file, optionalFields, signal, onFirstAttemptSettled) => {
					if (file.name === 'first.png') {
						if (onFirstAttemptSettled) endFirstAttempt = vi.fn(onFirstAttemptSettled);
						return new Promise<{ id: string }>(() => {
							// never settles: a background retry
						});
					}
					return Promise.resolve({ id: 'second' });
				});

			await sendTwoFiles();
			await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
			await act(
				() =>
					new Promise<void>((resolve) => {
						setTimeout(resolve, 50);
					})
			);
			expect(spy).toHaveBeenCalledTimes(1);

			endFirstAttempt('pending');

			await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
		});

		test('A certain rejection of the first file stops the following ones', async () => {
			const spy = vi
				.spyOn(api, 'addRoomAttachment')
				.mockImplementation((roomId, file, optionalFields, signal, onFirstAttemptSettled) => {
					onFirstAttemptSettled?.('rejected');
					return Promise.reject(new Error('status ko'));
				});

			await sendTwoFiles();

			await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
			await act(
				() =>
					new Promise<void>((resolve) => {
						setTimeout(resolve, 50);
					})
			);
			expect(spy).toHaveBeenCalledTimes(1);
		});
	});

	describe('An upload still retried in the background', () => {
		let confirmLater: (() => void) | undefined;
		let failLater: ((reason: unknown) => void) | undefined;

		const sendPendingFileWithCaption = async (): Promise<UserEvent> => {
			vi.spyOn(api, 'addRoomAttachment').mockImplementation(
				(roomId, file, optionalFields, signal, onFirstAttemptSettled) =>
					new Promise<{ id: string }>((resolve, reject) => {
						confirmLater = (): void => resolve({ id: 'confirmed' });
						failLater = reject;
						signal?.addEventListener('abort', () =>
							reject(new DOMException('aborted', 'AbortError'))
						);
						onFirstAttemptSettled?.('pending');
					})
			);
			const { user } = storeSetupAdvanced();
			await user.type(await screen.findByTestId('textAreaComposer'), 'a caption');
			await user.upload(
				screen.getByTestId('inputSelector') as HTMLInputElement,
				new File(['hello'], 'hello.pdf', { type: 'application/pdf' })
			);
			await user.click(screen.getByTestId(iconNavigator2));
			await waitFor(() => expect(screen.getByTestId('textAreaComposer')).toHaveValue(''));
			return user;
		};

		test('A late rejection gives the caption back to an empty composer', async () => {
			await sendPendingFileWithCaption();

			act(() => failLater?.(Object.assign(new Error('status ko'), { status: 413 })));

			await waitFor(() => expect(screen.getByTestId('textAreaComposer')).toHaveValue('a caption'));
		});

		test('A late rejection keeps what has been written since', async () => {
			const user = await sendPendingFileWithCaption();
			await user.type(screen.getByTestId('textAreaComposer'), 'something new');

			act(() => failLater?.(Object.assign(new Error('status ko'), { status: 413 })));

			expect(await screen.findByText('Something went wrong uploading hello.pdf')).toBeVisible();
			expect(screen.getByTestId('textAreaComposer')).toHaveValue('something new');
		});

		test('The stop button stays while the send is pending and cancels it', async () => {
			await sendPendingFileWithCaption();

			// The first attempt is over: the composer takes new files again
			expect(await screen.findByTestId(iconAttach)).toBeInTheDocument();
			fireEvent.click(screen.getByTestId(iconCloseOutline));

			await waitFor(() => expect(screen.queryByTestId(iconCloseOutline)).not.toBeInTheDocument());
			expect(screen.getByTestId('textAreaComposer')).toHaveValue('a caption');
		});

		test('The stop button goes away once the pending send is confirmed', async () => {
			await sendPendingFileWithCaption();
			expect(screen.getByTestId(iconCloseOutline)).toBeInTheDocument();

			act(() => confirmLater?.());

			await waitFor(() => expect(screen.queryByTestId(iconCloseOutline)).not.toBeInTheDocument());
			expect(screen.getByTestId('textAreaComposer')).toHaveValue('');
		});
	});

	test('File description is preserved in input when upload failed', async () => {
		useStore
			.getState()
			.setAttributes(createMockAttributesList({ carbonioWscMaxAttachmentSize: '1' }));

		const size = 1024 * 1024 * 2;
		const blob = new ArrayBuffer(size);
		const file = new File([blob], 'test.bin', { type: 'application/octet-stream' });

		const { user } = storeSetupAdvanced();
		const composerTextArea = await screen.findByTestId('textAreaComposer');
		await user.type(composerTextArea, 'text');

		const inputFile = screen.getByTestId('inputSelector') as HTMLInputElement;
		await user.upload(inputFile, file);
		const filesToAttach = useStore.getState().activeConversations[mockedRoom.id]?.filesToAttach;
		expect(filesToAttach).toHaveLength(1);

		const filePreview = await screen.findByTestId(
			`previewFileUpload-${file.name}-${filesToAttach?.[0].fileId}`
		);
		await user.click(filePreview);

		const sendButton = screen.getByTestId(iconNavigator2);
		await user.click(sendButton);

		const updatedStore = useStore.getState();
		expect(updatedStore.activeConversations[mockedRoom.id].filesToAttach).toBeUndefined();

		await waitFor(() => {
			expect(screen.getByTestId('textAreaComposer')).toHaveValue('text');
		});
	});
});

describe('Paste on textbox', () => {
	test('Paste some text at the end of the text present in the composer', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = 'we are gonna see ';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		await user.paste('later');
		const composerUpdated = screen.getByRole('textbox');
		expect(composerUpdated as HTMLTextAreaElement).toHaveValue('we are gonna see later');
	});

	test('Paste some text in the middle of the text present in the composer', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = 'we are gonna later';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(
			composerTextArea,
			`${initialText}{arrowleft}{arrowleft}{arrowleft}{arrowleft}{arrowleft}`
		);
		await user.paste('check ');
		const composerUpdated = screen.getByRole('textbox');
		expect(composerUpdated as HTMLTextAreaElement).toHaveValue('we are gonna check later');
	});

	test('Paste some text at the beginning of the text present in the composer', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = 'Sam';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, `${initialText}{arrowleft}{arrowleft}{arrowleft}`);
		await user.paste('Hi ');
		const composerUpdated = screen.getByRole('textbox');
		expect(composerUpdated as HTMLTextAreaElement).toHaveValue('Hi Sam');
	});

	test('Paste single attachment at the beginning of the text present in the composer', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = 'Hi';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		await user.type(composerTextArea, `{arrowleft}{arrowleft}`);
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const composerUpdated = screen.getByRole('textbox');
		expect(composerUpdated as HTMLTextAreaElement).toHaveValue('Hi');
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(1);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		expect(imageCopied).toBeInTheDocument();
	});

	test('Paste single attachment at the end of the text present in the composer', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = 'Hi';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const composerUpdated = screen.getByRole('textbox');
		expect(composerUpdated as HTMLTextAreaElement).toHaveValue('Hi');
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(1);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		expect(imageCopied).toBeInTheDocument();
	});

	test('Paste single attachment in the middle of the text present in the composer', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = 'Hi Red';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		await user.type(composerTextArea, `{arrowleft}{arrowleft}{arrowleft}`);
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const composerUpdated = screen.getByRole('textbox');
		expect(composerUpdated as HTMLTextAreaElement).toHaveValue('Hi Red');
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(1);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		expect(imageCopied).toBeInTheDocument();
	});

	test('Paste more attachments at the beginning of the text present in the composer', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = 'Hi';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		await user.type(composerTextArea, `{arrowleft}{arrowleft}`);
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture, luigiPicture, peachPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const composerUpdated = screen.getByRole('textbox');
		expect(composerUpdated as HTMLTextAreaElement).toHaveValue('Hi');
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(3);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		expect(imageCopied).toBeInTheDocument();
	});

	test('Paste more attachments at the end of the text present in the composer', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = 'Hi';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture, luigiPicture, peachPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const composerUpdated = screen.getByRole('textbox');
		expect(composerUpdated as HTMLTextAreaElement).toHaveValue('Hi');
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(3);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		expect(imageCopied).toBeInTheDocument();
	});

	test('Paste more attachments in the middle of the text present in the composer', async () => {
		const navigatorSetter = vi.spyOn(navigator, 'platform', 'get');
		navigatorSetter.mockReturnValue('MacIntel');
		const { user } = storeSetupAdvanced();
		const initialText = 'Hi Red';
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, initialText);
		await user.type(composerTextArea, `{arrowleft}{arrowleft}{arrowleft}`);
		const eventProperties = {
			clipboardData: {
				getData: vi.fn(),
				files: [marioPicture, luigiPicture, peachPicture]
			}
		};
		const pasteEvent = createEvent.paste(composerTextArea, eventProperties);
		fireEvent(composerTextArea, pasteEvent);
		const composerUpdated = screen.getByRole('textbox');
		expect(composerUpdated as HTMLTextAreaElement).toHaveValue('Hi Red');
		const updatedStore = useStore.getState();
		const { filesToAttach } = updatedStore.activeConversations[mockedRoom.id];
		expect(filesToAttach?.length).toBe(3);
		const imageCopied = await screen.findByTestId(
			`previewImage-${(filesToAttach as FileToUpload[])[0].file.name}-${
				(filesToAttach as FileToUpload[])[0].fileId
			}`
		);
		expect(imageCopied).toBeInTheDocument();
	});
});

describe('MessageComposer - isWriting events', () => {
	test('sendIsWriting is called immediately when user start writing', async () => {
		const spySendIsWriting = vi.spyOn(xmppClient, 'sendIsWriting');
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, 'Hi');
		expect(spySendIsWriting).toHaveBeenCalled();
	});

	test('sendIsWriting is called every 3 seconds', async () => {
		const spySendIsWriting = vi.spyOn(xmppClient, 'sendIsWriting');
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
		const composerTextArea = screen.getByRole('textbox');

		// User type for 5 seconds
		await user.type(composerTextArea, 'Hi');
		vi.advanceTimersByTime(500);
		await user.type(composerTextArea, '!');
		vi.advanceTimersByTime(500);
		await user.type(composerTextArea, ':)');
		vi.advanceTimersByTime(2000);
		await user.type(composerTextArea, 'How are you?');
		vi.advanceTimersByTime(2000);
		await user.type(composerTextArea, 'I am fine');
		expect(spySendIsWriting).toHaveBeenCalledTimes(2);
		vi.advanceTimersByTime(1000);
		expect(spySendIsWriting).toHaveBeenCalledTimes(3);
	});

	test('sendStopWriting is called after 3.5 seconds after user stops writing', async () => {
		const spySendPaused = vi.spyOn(xmppClient, 'sendPaused');

		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
		const composerTextArea = screen.getByRole('textbox');

		await user.type(composerTextArea, 'Hi');
		vi.advanceTimersByTime(4000);
		expect(spySendPaused).toHaveBeenCalledTimes(1);
	});

	test('sendStopWriting is called immediately when user sends the message', async () => {
		const spySendPaused = vi.spyOn(xmppClient, 'sendPaused');
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
		const composerTextArea = screen.getByRole('textbox');

		await user.type(composerTextArea, 'Hi');
		const sendButton = screen.getByTestId(iconNavigator2);
		await user.click(sendButton);
		expect(spySendPaused).toHaveBeenCalledTimes(1);
	});

	test('sendIsWriting is not called when pressing system shortcuts like Cmd+R', async () => {
		const spySendIsWriting = vi.spyOn(xmppClient, 'sendIsWriting');
		setup(<ConversationFooter roomId={mockedRoom.id} />);
		const composerTextArea = screen.getByRole('textbox');
		// Use fireEvent instead of user.keyboard because JSDOM does not suppress
		// character insertion for Meta-modified keys as real browsers do.
		fireEvent.keyDown(composerTextArea, { key: 'r', metaKey: true });
		expect(spySendIsWriting).not.toHaveBeenCalled();
	});

	test('sendIsWriting is not called when pressing Ctrl shortcuts', async () => {
		const spySendIsWriting = vi.spyOn(xmppClient, 'sendIsWriting');
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
		const composerTextArea = screen.getByRole('textbox');
		await user.click(composerTextArea);
		await user.keyboard('{Control>}c{/Control}');
		expect(spySendIsWriting).not.toHaveBeenCalled();
	});

	test('sendIsWriting is called when typing a normal character', async () => {
		const spySendIsWriting = vi.spyOn(xmppClient, 'sendIsWriting');
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
		const composerTextArea = screen.getByRole('textbox');
		await user.type(composerTextArea, 'a');
		expect(spySendIsWriting).toHaveBeenCalled();
	});
});

describe('Draft message', () => {
	test('The composer should have the draft message in the text area on opening the conversation', () => {
		const store = useStore.getState();
		store.setDraftMessage(mockedRoom.id, draftMessage);

		setup(<ConversationFooter roomId={mockedRoom.id} />);

		const composerTextArea = screen.getByRole('textbox');
		expect(composerTextArea as HTMLTextAreaElement).toHaveValue(draftMessage);
	});

	test('The cursor position is in the end of the draft message on opening the conversation', async () => {
		const store = useStore.getState();
		store.setDraftMessage(mockedRoom.id, draftMessage);

		const { rerender } = setup(<ConversationFooter roomId="anotherRoomId" />);
		rerender(<ConversationFooter roomId={mockedRoom.id} />);

		const composerTextArea = screen.getByRole('textbox');
		expect((composerTextArea as HTMLTextAreaElement).selectionStart).toBe(draftMessage.length);
	});

	test('ArrowUp triggers edit when last message is sent by me', async () => {
		const { user } = storeSetupGroup();
		await user.keyboard('{ArrowUp}');

		const composerTextArea = screen.getByRole('textbox');
		await waitFor(() =>
			expect((composerTextArea as HTMLTextAreaElement).selectionStart).toBe(
				mockedMessage.text.length
			)
		);
		await waitFor(() => expect((composerTextArea as HTMLTextAreaElement).value).toBe('Hi'));
	});

	test('ArrowUp do not triggers edit when last message is not mine', async () => {
		const { user, store } = storeSetupGroup();

		const messageByRoberto: Message = createMockTextMessage({
			from: 'idRoberto',
			roomId: mockedRoom.id,
			date: Date.now()
		});
		act(() => store.setInboxMessages([messageByRoberto]));

		await user.keyboard('{ArrowUp}');

		const composerTextArea = screen.getByRole('textbox');
		await waitFor(() => expect((composerTextArea as HTMLTextAreaElement).value).toBe(''));
	});
});

describe('Forward footer', () => {
	test('adding a message to the forward list triggers the footer', async () => {
		const store = useStore.getState();
		store.newMessage(mockedMessage);

		setup(<ConversationFooter roomId={mockedRoom.id} />);

		act(() => {
			store.setForwardMessageList(mockedRoom.id, mockedMessage);
		});

		const forwardButton = await screen.findByRole('button', { name: 'Forward' });
		expect(forwardButton).toBeInTheDocument();
	});

	test('adding more than a message to the forward list triggers the footer with the updated label', async () => {
		const store = useStore.getState();
		store.newMessage(mockedMessage);
		store.newMessage(otherMockedMessage);
		store.setForwardMessageList(mockedRoom.id, mockedMessage);
		setup(<ConversationFooter roomId={mockedRoom.id} />);

		act(() => {
			store.setForwardMessageList(mockedRoom.id, otherMockedMessage);
		});

		const forwardButton = await screen.findByRole('button', { name: 'forward 2 messages' });
		expect(forwardButton).toBeInTheDocument();
	});

	test('clicking the exit button restore the normal composer', async () => {
		const store = useStore.getState();
		store.newMessage(mockedMessage);
		store.newMessage(otherMockedMessage);
		store.setForwardMessageList(mockedRoom.id, mockedMessage);
		store.setForwardMessageList(mockedRoom.id, otherMockedMessage);
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const exitButton = await screen.findByRole('button', { name: 'Exit Selection Mode' });
		expect(exitButton).toBeInTheDocument();

		await user.click(exitButton);

		expect(screen.queryByRole('button', { name: 'Exit Selection Mode' })).not.toBeInTheDocument();
	});
});

describe('Reconnection on a WSC 2.0.0 backend', () => {
	afterEach(() => {
		// The zustand store survives across tests: leave the version un-negotiated
		useStore.setState({ session: { ...useStore.getState().session, apiVersion: undefined } });
	});

	test('The catch-up after a reconnection keeps the text being written and its quote', async () => {
		vi.spyOn(wscSdk, 'fetchInbox').mockResolvedValue(undefined);
		const store = useStore.getState();
		store.setApiVersion('2.0.0');
		store.updateHistory(mockedRoom.id, [mockedMessage]);
		store.setReferenceMessage(mockedRoom.id, {
			messageId: mockedMessage.id,
			senderId: mockedMessage.from,
			stanzaId: mockedMessage.stanzaId,
			actionType: messageActionType.REPLY
		});
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const textArea = screen.getByRole('textbox');
		await user.type(textArea, 'still writing');
		act(() => catchUpChatState());

		expect(textArea).toHaveValue('still writing');
		expect(screen.getByText('Reply to yourself')).toBeVisible();
	});

	test('A reply sent after the catch-up, before its quoted message reloads, is still a reply', async () => {
		vi.spyOn(wscSdk, 'fetchInbox').mockResolvedValue(undefined);
		const sendReply = vi.spyOn(chatClient, 'sendChatMessageReply').mockResolvedValue(true);
		const sendPlain = vi.spyOn(chatClient, 'sendChatMessage');
		const store = useStore.getState();
		store.setApiVersion('2.0.0');
		store.updateHistory(mockedRoom.id, [mockedMessage]);
		store.setReferenceMessage(mockedRoom.id, {
			messageId: mockedMessage.id,
			senderId: mockedMessage.from,
			stanzaId: mockedMessage.stanzaId,
			actionType: messageActionType.REPLY
		});
		const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);

		const textArea = screen.getByRole('textbox');
		await user.type(textArea, 'answer');
		act(() => catchUpChatState());
		await user.click(screen.getByTestId(iconNavigator2));

		expect(sendReply).toHaveBeenCalledWith(
			mockedRoom.id,
			'answer',
			mockedMessage.from,
			mockedMessage.stanzaId
		);
		expect(sendPlain).not.toHaveBeenCalled();
	});

	describe('A send still pending when the backend goes back to 1.x', () => {
		const flipBackTo1x = (): void => {
			vi.spyOn(InfoApi, 'getToken').mockResolvedValue({ zmToken: 'token' });
			vi.spyOn(xmppClient, 'connect').mockImplementation(() => undefined);
			useStore.getState().setApiVersion('1.6.14');
			act(() => handleChatReconnection(true));
		};

		test('A message returns to the composer and a snackbar says it was not sent', async () => {
			// No answer: the SDK keeps the send pending
			vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(() => {}));
			useStore.getState().setApiVersion('2.0.0');
			const { user } = setup(<ConversationFooter roomId={mockedRoom.id} />);
			const textArea = screen.getByRole('textbox');
			await user.type(textArea, 'still pending');
			await user.click(screen.getByTestId(iconNavigator2));
			await waitFor(() => expect(textArea).toHaveValue(''));

			const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
			flipBackTo1x();

			expect(await screen.findByText(messageNotSentLabel)).toBeVisible();
			expect(textArea).toHaveValue('still pending');
			expect(errorSpy).toHaveBeenCalledWith(
				'chatClient.sendChatMessage: message send failed',
				expect.objectContaining({ name: 'ResetError' })
			);
		});

		test('An upload retried in the background loses its stop button and gives the caption back', async () => {
			// An uncertain failure: the SDK schedules a retry and reports the first attempt as pending
			vi.spyOn(FetchUtils, 'sendAttachmentFetchAPI').mockRejectedValue(
				new TypeError('Failed to fetch')
			);
			useStore.getState().setApiVersion('2.0.0');
			const { user } = storeSetupAdvanced();
			await user.type(await screen.findByTestId('textAreaComposer'), 'a caption');
			await user.upload(
				screen.getByTestId('inputSelector') as HTMLInputElement,
				new File(['hello'], 'hello.txt', { type: 'text/plain' })
			);
			await user.click(screen.getByTestId(iconNavigator2));
			await waitFor(() => expect(screen.getByTestId('textAreaComposer')).toHaveValue(''));
			expect(screen.getByTestId(iconCloseOutline)).toBeInTheDocument();

			flipBackTo1x();

			await waitFor(() => expect(screen.queryByTestId(iconCloseOutline)).not.toBeInTheDocument());
			expect(screen.getByTestId('textAreaComposer')).toHaveValue('a caption');
			expect(await screen.findByText('Something went wrong uploading hello.txt')).toBeVisible();
		});
	});
});

describe('First message of a new 1:1 on a WSC 2.0.0 backend', () => {
	afterEach(() => {
		// The zustand store survives across tests: leave the version un-negotiated
		useStore.setState({ session: { ...useStore.getState().session, apiVersion: undefined } });
	});

	test('A message that cannot be sent once the room exists goes back to the new room', async () => {
		const newRoom = createMockRoom({
			id: 'room-new',
			type: RoomType.ONE_TO_ONE,
			members: [createMockMember({ userId: 'idPaolo' }), createMockMember({ userId: 'idRoberto' })]
		});
		vi.spyOn(api, 'replacePlaceholderRoom').mockImplementation(() => {
			useStore.getState().addRooms([newRoom]);
			useStore.getState().removePlaceholderRoom('idRoberto');
			return Promise.resolve(newRoom);
		});
		// The room is created, the send in it is refused
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 403 }));
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const store = useStore.getState();
		store.setApiVersion('2.0.0');
		store.setPlaceholderRoom('idRoberto');
		const { user } = setup(<ConversationFooter roomId="placeholder-idRoberto" />);

		await user.type(screen.getByRole('textbox'), 'first message');
		await user.click(screen.getByTestId(iconNavigator2));

		expect(await screen.findByText(messageNotSentLabel)).toBeVisible();
		expect(useStore.getState().activeConversations[newRoom.id]?.draftMessage?.text).toBe(
			'first message'
		);
		expect(
			useStore.getState().activeConversations['placeholder-idRoberto']?.draftMessage
		).toBeUndefined();
		expect(errorSpy).toHaveBeenCalled();
	});
});
