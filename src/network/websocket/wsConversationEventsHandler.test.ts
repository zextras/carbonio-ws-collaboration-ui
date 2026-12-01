/*
 * SPDX-FileCopyrightText: 2023 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { waitFor } from '@testing-library/react';
import type { Mock } from 'vitest';

import * as presenceRefresh from './presenceRefresh';
import { wsConversationEventsHandler } from './wsConversationEventsHandler';
import { wsEventsHandler } from './wsEventsHandler';
import { getMeetingByRoomId } from '../../store/selectors/MeetingSelectors';
import useStore from '../../store/Store';
import {
	createMockMarker,
	createMockMeeting,
	createMockRoom,
	createMockTextMessage,
	createMockUser
} from '../../tests/createMock';
import { MeetingBe } from '../../types/network/models/meetingBeTypes';
import { RoomBe } from '../../types/network/models/roomBeTypes';
import {
	RoomCreatedEvent,
	RoomDescriptionChangedEvent,
	RoomHistoryClearedEvent,
	RoomMemberAddedEvent,
	RoomMemberRemovedEvent,
	RoomNameChangedEvent,
	RoomPictureChangedEvent,
	RoomPictureDeletedEvent,
	RoomUpdatedEvent
} from '../../types/network/websocket/wsConversationEvents';
import { WsEventType } from '../../types/network/websocket/wsEvents';
import { MessageType, OperationType } from '../../types/store/ChatsRegistryTypes';
import { RoomType } from '../../types/store/RoomTypes';
import * as api from '../index';
import { wscSdk } from '../sdk/wscSdk';

// Server ids of the system events: the read marker only takes server ids
const SYS_1_ID = '7e9eaf50-9262-5daf-86d5-48f24d8ae9c7';
const SYS_2_ID = 'a32a94b4-a8ff-59cb-964f-30f9bf86a1ea';
const SYS_ADD_ID = '41963473-a2c1-5cc4-8e64-02a24a921c5c';
const SYS_LIVE_ID = '1f62208b-7f82-5994-99d4-1f6eebd05a5e';

const SENT_DATE = '2023-01-01T00:00:00.000Z';
const OLDER_AT = '2026-11-04T12:00:00.000000Z';
const NEWER_AT = '2026-11-04T12:00:00.600000Z';

const sessionUser = createMockUser({ id: 'sessionUserId', name: 'session user' });

const meeting: MeetingBe = createMockMeeting({
	id: 'meetingId',
	roomId: 'roomId'
});

const room: RoomBe = createMockRoom({
	id: 'roomId',
	name: 'Room With Me',
	meetingId: meeting.id
});

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: sessionUser.id, name: sessionUser.name });
	store.addRooms([room]);
});

describe('wsConversationEventHandler tests', () => {
	test('ROOM_MEMBER_ADDED: session user is added in a room with an ongoing meeting', async () => {
		const spyOnGetRoom = vi.spyOn(api, 'getRoom');
		const spyOnGetMeeting = vi.spyOn(api, 'getMeeting');
		spyOnGetRoom.mockImplementation(() => Promise.resolve(room));
		spyOnGetMeeting.mockImplementation(() => Promise.resolve(meeting));

		wsConversationEventsHandler({
			type: WsEventType.ROOM_MEMBER_ADDED,
			roomId: room.id,
			userId: sessionUser.id,
			sentDate: SENT_DATE
		} as RoomMemberAddedEvent);
		await waitFor(() => {
			const meeting = getMeetingByRoomId(useStore.getState(), room.id);
			expect(meeting).toBeDefined();
		});
	});

	describe('a failed room reload is logged, not left unhandled', () => {
		test('ROOM_MEMBER_ADDED of the session user, getRoom failing', async () => {
			const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
			const failure = new Error('status ko');
			vi.spyOn(api, 'getRoom').mockRejectedValue(failure);

			wsConversationEventsHandler({
				type: WsEventType.ROOM_MEMBER_ADDED,
				roomId: room.id,
				userId: sessionUser.id,
				sentDate: SENT_DATE
			} as RoomMemberAddedEvent);

			await waitFor(() =>
				expect(errorSpy).toHaveBeenCalledWith('RoomMemberAdded: room reload failed', failure)
			);
		});

		test('ROOM_MEMBER_ADDED of the session user, getMeeting failing', async () => {
			const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
			const failure = new Error('status ko');
			vi.spyOn(api, 'getRoom').mockResolvedValue(room);
			vi.spyOn(api, 'getMeeting').mockRejectedValue(failure);

			wsConversationEventsHandler({
				type: WsEventType.ROOM_MEMBER_ADDED,
				roomId: room.id,
				userId: sessionUser.id,
				sentDate: SENT_DATE
			} as RoomMemberAddedEvent);

			await waitFor(() =>
				expect(errorSpy).toHaveBeenCalledWith('RoomMemberAdded: room reload failed', failure)
			);
		});

		test('ROOM_CREATED, getRoom failing', async () => {
			const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
			const failure = new Error('status ko');
			vi.spyOn(api, 'getRoom').mockRejectedValue(failure);

			wsConversationEventsHandler({
				type: WsEventType.ROOM_CREATED,
				roomId: 'newRoom',
				sentDate: SENT_DATE
			} as never);

			await waitFor(() =>
				expect(errorSpy).toHaveBeenCalledWith('RoomCreated: room reload failed', failure)
			);
		});
	});

	test('ROOM_MEMBER_REMOVED: session user is removed from a room with an ongoing meeting', async () => {
		useStore.getState().addMeetings([meeting]);
		wsEventsHandler({
			type: WsEventType.ROOM_MEMBER_REMOVED,
			sentDate: SENT_DATE,
			roomId: room.id,
			userId: sessionUser.id
		} as RoomMemberRemovedEvent);
		await waitFor(() => {
			const meeting = getMeetingByRoomId(useStore.getState(), room.id);
			expect(meeting).toBeUndefined();
		});
	});

	describe('presence refresh on a v2 backend', () => {
		beforeEach(() => {
			useStore.getState().setApiVersion('2.0.0');
		});
		afterEach(() => {
			useStore.setState({ session: { ...useStore.getState().session, apiVersion: undefined } });
		});

		test('ROOM_CREATED fetches the presence of the members', async () => {
			const refreshSpy = vi.spyOn(presenceRefresh, 'refreshPresence').mockImplementation(() => {});
			vi.spyOn(api, 'getRoom').mockResolvedValue(
				createMockRoom({ id: 'newRoom', members: [{ userId: 'a', owner: true }] })
			);

			wsConversationEventsHandler({
				type: WsEventType.ROOM_CREATED,
				roomId: 'newRoom',
				sentDate: SENT_DATE
			} as never);

			await waitFor(() => expect(refreshSpy).toHaveBeenCalledWith(['a']));
		});

		test('ROOM_MEMBER_ADDED of another user fetches that user presence', () => {
			const refreshSpy = vi.spyOn(presenceRefresh, 'refreshPresence').mockImplementation(() => {});

			wsConversationEventsHandler({
				type: WsEventType.ROOM_MEMBER_ADDED,
				roomId: room.id,
				userId: 'other',
				sentDate: SENT_DATE
			} as RoomMemberAddedEvent);

			expect(refreshSpy).toHaveBeenCalledWith(['other']);
		});

		test('ROOM_MEMBER_ADDED of the session user fetches the presence of the room members', async () => {
			const refreshSpy = vi.spyOn(presenceRefresh, 'refreshPresence').mockImplementation(() => {});
			vi.spyOn(api, 'getRoom').mockResolvedValue(
				createMockRoom({ id: 'roomId', members: [{ userId: 'x', owner: false }] })
			);

			wsConversationEventsHandler({
				type: WsEventType.ROOM_MEMBER_ADDED,
				roomId: room.id,
				userId: sessionUser.id,
				sentDate: SENT_DATE
			} as RoomMemberAddedEvent);

			await waitFor(() => expect(refreshSpy).toHaveBeenCalledWith(['x']));
		});

		test('nothing is fetched on 1.6.x', () => {
			useStore.getState().setApiVersion('1.6.14');
			const refreshSpy = vi.spyOn(presenceRefresh, 'refreshPresence');

			wsConversationEventsHandler({
				type: WsEventType.ROOM_MEMBER_ADDED,
				roomId: room.id,
				userId: 'other',
				sentDate: SENT_DATE
			} as RoomMemberAddedEvent);

			expect(refreshSpy).not.toHaveBeenCalled();
		});
	});

	describe('system lines on a v2 backend', () => {
		const otherUser = 'other';
		const newMember = 'new-member';
		const newName = 'New name';
		const newDescription = 'New description';

		beforeEach(() => {
			useStore.getState().setApiVersion('2.0.0');
			vi.spyOn(presenceRefresh, 'refreshPresence').mockImplementation(() => {});
			wscSdk.reset();
		});
		afterEach(() => {
			useStore.setState({ session: { ...useStore.getState().session, apiVersion: undefined } });
		});

		function memberAdded(
			roomId: string,
			userId: string,
			addedBy: string,
			systemEventId?: string
		): RoomMemberAddedEvent {
			return {
				type: WsEventType.ROOM_MEMBER_ADDED,
				roomId,
				userId,
				isOwner: false,
				addedBy,
				systemEventId,
				systemEventCreatedAt: SENT_DATE
			} as RoomMemberAddedEvent;
		}

		function roomCreated(roomId: string): RoomCreatedEvent {
			return { type: WsEventType.ROOM_CREATED, roomId, sentDate: SENT_DATE } as RoomCreatedEvent;
		}

		function memberRemoved(
			roomId: string,
			userId: string,
			removedBy?: string,
			systemEventId?: string
		): RoomMemberRemovedEvent {
			return {
				type: WsEventType.ROOM_MEMBER_REMOVED,
				roomId,
				userId,
				removedBy,
				systemEventId,
				systemEventCreatedAt: SENT_DATE
			} as RoomMemberRemovedEvent;
		}

		test("ROOM_MEMBER_ADDED by another user lands the line as the room's last message and counts it", () => {
			wsConversationEventsHandler(memberAdded('room-add', newMember, otherUser, SYS_ADD_ID));

			const registry = useStore.getState().chatsRegistry['room-add'];
			expect(registry?.messages).toEqual([
				expect.objectContaining({
					id: SYS_ADD_ID,
					type: MessageType.CONFIGURATION_MSG,
					operation: OperationType.MEMBER_ADDED,
					value: newMember,
					from: otherUser
				})
			]);
			expect(registry?.lastMessage?.id).toBe(SYS_ADD_ID);
			expect(registry?.unread).toBe(1);
		});

		test('ROOM_MEMBER_ADDED by the session user lands the line without counting it', () => {
			wsConversationEventsHandler(
				memberAdded(
					'room-add-own',
					newMember,
					sessionUser.id,
					'75def872-c83b-5d5d-9687-c65cd6aea366'
				)
			);

			const registry = useStore.getState().chatsRegistry['room-add-own'];
			expect(registry?.lastMessage?.id).toBe('75def872-c83b-5d5d-9687-c65cd6aea366');
			expect(registry?.unread ?? 0).toBe(0);
		});

		test('a bulk add lands and counts its single line once', () => {
			wsConversationEventsHandler(
				memberAdded('room-bulk', 'first', otherUser, '0bbcdf1b-aaef-5bc2-b590-0e1db5751e92')
			);
			wsConversationEventsHandler(
				memberAdded('room-bulk', 'second', otherUser, '0bbcdf1b-aaef-5bc2-b590-0e1db5751e92')
			);

			const registry = useStore.getState().chatsRegistry['room-bulk'];
			expect(registry?.messages).toEqual([expect.objectContaining({ value: 'first' })]);
			expect(registry?.unread).toBe(1);
		});

		test('ROOM_MEMBER_REMOVED by another user lands the line and counts it', () => {
			wsConversationEventsHandler(
				memberRemoved('room-rem', 'gone', otherUser, 'da7f0c8d-cde9-587b-ba23-764724eb78e3')
			);

			const registry = useStore.getState().chatsRegistry['room-rem'];
			expect(registry?.lastMessage).toMatchObject({
				id: 'da7f0c8d-cde9-587b-ba23-764724eb78e3',
				operation: OperationType.MEMBER_REMOVED,
				value: 'gone',
				from: otherUser
			});
			expect(registry?.unread).toBe(1);
		});

		test('an automatic removal lands no line', () => {
			wsConversationEventsHandler(memberRemoved('room-auto', 'gone'));

			expect(useStore.getState().chatsRegistry['room-auto']).toBeUndefined();
		});

		test('no line is landed on 1.6.x, where XMPP brings it', () => {
			useStore.getState().setApiVersion('1.6.14');

			wsConversationEventsHandler(
				memberAdded('room-v1', newMember, otherUser, 'a89374c7-015c-58e1-a320-33d8273a974b')
			);

			expect(useStore.getState().chatsRegistry['room-v1']).toBeUndefined();
		});

		test('ROOM_NAME_CHANGED by another user lands the name line with the new name and counts it', () => {
			wsConversationEventsHandler({
				type: WsEventType.ROOM_NAME_CHANGED,
				roomId: room.id,
				name: newName,
				updatedBy: otherUser,
				systemEventId: '02f6d295-8472-59f9-829a-eb7cce389f89',
				systemEventCreatedAt: SENT_DATE
			} as RoomNameChangedEvent);

			const registry = useStore.getState().chatsRegistry[room.id];
			expect(registry?.lastMessage).toMatchObject({
				id: '02f6d295-8472-59f9-829a-eb7cce389f89',
				type: MessageType.CONFIGURATION_MSG,
				operation: OperationType.ROOM_NAME_CHANGED,
				value: newName,
				from: otherUser
			});
			expect(registry?.unread).toBe(1);
			expect(useStore.getState().rooms[room.id]?.name).toBe(newName);
			expect(useStore.getState().rooms[room.id]?.description).toBe(room.description);
		});

		test('ROOM_DESCRIPTION_CHANGED lands the description line and edits only the description', () => {
			wsConversationEventsHandler({
				type: WsEventType.ROOM_DESCRIPTION_CHANGED,
				roomId: room.id,
				description: newDescription,
				updatedBy: otherUser,
				systemEventId: 'e6426b75-c333-5b47-85bc-9c9a47bc47a9',
				systemEventCreatedAt: SENT_DATE
			} as RoomDescriptionChangedEvent);

			const registry = useStore.getState().chatsRegistry[room.id];
			expect(registry?.lastMessage).toMatchObject({
				id: 'e6426b75-c333-5b47-85bc-9c9a47bc47a9',
				operation: OperationType.ROOM_DESCRIPTION_CHANGED,
				value: newDescription,
				from: otherUser
			});
			expect(registry?.unread).toBe(1);
			expect(useStore.getState().rooms[room.id]?.description).toBe(newDescription);
			expect(useStore.getState().rooms[room.id]?.name).toBe(room.name);
		});

		test('ROOM_DESCRIPTION_CHANGED with an empty description clears it and lands the line', () => {
			wsConversationEventsHandler({
				type: WsEventType.ROOM_DESCRIPTION_CHANGED,
				roomId: room.id,
				description: '',
				updatedBy: otherUser,
				systemEventId: '2cdd07f3-398d-5a6b-a8c9-2c1aa82cbe7f',
				systemEventCreatedAt: SENT_DATE
			} as RoomDescriptionChangedEvent);

			const registry = useStore.getState().chatsRegistry[room.id];
			expect(registry?.lastMessage).toMatchObject({
				id: '2cdd07f3-398d-5a6b-a8c9-2c1aa82cbe7f',
				operation: OperationType.ROOM_DESCRIPTION_CHANGED
			});
			expect(useStore.getState().rooms[room.id]?.description).toBe('');
		});

		test('ROOM_NAME_CHANGED by the session user lands the line without counting it', () => {
			wsConversationEventsHandler({
				type: WsEventType.ROOM_NAME_CHANGED,
				roomId: 'room-own-name',
				name: newName,
				updatedBy: sessionUser.id,
				systemEventId: '6e6aeb5e-4d38-503c-8749-f8ef8b815fdb',
				systemEventCreatedAt: SENT_DATE
			} as RoomNameChangedEvent);

			const registry = useStore.getState().chatsRegistry['room-own-name'];
			expect(registry?.lastMessage?.id).toBe('6e6aeb5e-4d38-503c-8749-f8ef8b815fdb');
			expect(registry?.unread ?? 0).toBe(0);
		});

		test('ROOM_UPDATED edits name and description and does not ask the SDK for lines', () => {
			const nameSpy = vi.spyOn(wscSdk, 'handleRoomNameChanged');
			const descriptionSpy = vi.spyOn(wscSdk, 'handleRoomDescriptionChanged');

			wsConversationEventsHandler({
				type: WsEventType.ROOM_UPDATED,
				roomId: room.id,
				name: newName,
				description: newDescription,
				sentDate: SENT_DATE
			} as RoomUpdatedEvent);

			expect(useStore.getState().rooms[room.id]?.name).toBe(newName);
			expect(useStore.getState().rooms[room.id]?.description).toBe(newDescription);
			expect(nameSpy).not.toHaveBeenCalled();
			expect(descriptionSpy).not.toHaveBeenCalled();
			expect(useStore.getState().chatsRegistry[room.id]).toBeUndefined();
		});

		test('ROOM_PICTURE_CHANGED by another user lands the picture line and counts it', () => {
			wsConversationEventsHandler({
				type: WsEventType.ROOM_PICTURE_CHANGED,
				roomId: 'room-picture',
				updatedAt: SENT_DATE,
				updatedBy: otherUser,
				systemEventId: '740ee2f3-581a-5af0-9e0e-c132c8347ca6',
				systemEventCreatedAt: SENT_DATE
			} as RoomPictureChangedEvent);

			const registry = useStore.getState().chatsRegistry['room-picture'];
			expect(registry?.lastMessage).toMatchObject({
				id: '740ee2f3-581a-5af0-9e0e-c132c8347ca6',
				operation: OperationType.ROOM_PICTURE_UPDATED,
				from: otherUser
			});
			expect(registry?.unread).toBe(1);
		});

		test('ROOM_PICTURE_DELETED by another user lands the picture removal line and counts it', () => {
			wsConversationEventsHandler({
				type: WsEventType.ROOM_PICTURE_DELETED,
				roomId: 'room-no-picture',
				deletedBy: otherUser,
				systemEventId: 'd18f931d-55b8-5d07-b8f9-fd275524f5c2',
				systemEventCreatedAt: SENT_DATE
			} as RoomPictureDeletedEvent);

			const registry = useStore.getState().chatsRegistry['room-no-picture'];
			expect(registry?.lastMessage).toMatchObject({
				id: 'd18f931d-55b8-5d07-b8f9-fd275524f5c2',
				operation: OperationType.ROOM_PICTURE_DELETED,
				from: otherUser
			});
			expect(registry?.unread).toBe(1);
		});

		test('ROOM_HISTORY_CLEARED of a temporary room by its owner leaves only the clear line and counts it', () => {
			const temporaryRoom = createMockRoom({ id: 'room-temporary', type: RoomType.TEMPORARY });
			useStore.getState().addRooms([temporaryRoom]);
			useStore.getState().newMessage(
				createMockTextMessage({
					id: 'old-message',
					roomId: temporaryRoom.id,
					date: 1661441294393
				})
			);

			wsConversationEventsHandler({
				type: WsEventType.ROOM_HISTORY_CLEARED,
				roomId: temporaryRoom.id,
				clearedAt: SENT_DATE,
				clearedBy: otherUser,
				systemEventId: 'e8bd42ee-9498-56bb-bf24-2ea0aa8084ea',
				systemEventCreatedAt: SENT_DATE
			} as RoomHistoryClearedEvent);

			const registry = useStore.getState().chatsRegistry[temporaryRoom.id];
			expect(registry?.messages.find((message) => message.id === 'old-message')).toBeUndefined();
			expect(registry?.lastMessage).toMatchObject({
				id: 'e8bd42ee-9498-56bb-bf24-2ea0aa8084ea',
				operation: OperationType.CLEARED_HISTORY,
				from: otherUser
			});
			expect(registry?.unread).toBe(1);
		});

		test('ROOM_HISTORY_CLEARED of a temporary room removes the pin through the SDK, versioned by clearedAt', () => {
			const temporaryRoom = createMockRoom({ id: 'room-temporary-pin', type: RoomType.TEMPORARY });
			useStore.getState().addRooms([temporaryRoom]);
			useStore
				.getState()
				.setPinnedMessage(
					temporaryRoom.id,
					createMockTextMessage({ id: 'pinned', roomId: temporaryRoom.id })
				);
			const clearSpy = vi.spyOn(wscSdk, 'clearPinnedBanner');

			wsConversationEventsHandler({
				type: WsEventType.ROOM_HISTORY_CLEARED,
				roomId: temporaryRoom.id,
				clearedAt: NEWER_AT,
				clearedBy: otherUser,
				systemEventId: '2d7ed58a-ff13-5a6b-b3e8-0845dba74c1a',
				systemEventCreatedAt: NEWER_AT
			} as RoomHistoryClearedEvent);

			expect(clearSpy).toHaveBeenCalledWith(temporaryRoom.id, NEWER_AT);
			expect(
				useStore.getState().activeConversations[temporaryRoom.id]?.messagePinned
			).toBeUndefined();
		});

		test('the per-user ROOM_HISTORY_CLEARED lands no line', () => {
			wsConversationEventsHandler({
				type: WsEventType.ROOM_HISTORY_CLEARED,
				roomId: room.id,
				clearedAt: SENT_DATE,
				sentDate: SENT_DATE
			} as RoomHistoryClearedEvent);

			expect(useStore.getState().chatsRegistry[room.id]).toBeUndefined();
		});

		function nameChanged(name: string, id: string, at: string): RoomNameChangedEvent {
			return {
				type: WsEventType.ROOM_NAME_CHANGED,
				roomId: room.id,
				name,
				updatedBy: otherUser,
				systemEventId: id,
				systemEventCreatedAt: at
			} as RoomNameChangedEvent;
		}

		test('an older ROOM_NAME_CHANGED delivered late lands its line but keeps the newer name', () => {
			wsConversationEventsHandler(nameChanged('Second', SYS_2_ID, NEWER_AT));
			wsConversationEventsHandler(nameChanged('First', SYS_1_ID, OLDER_AT));

			expect(useStore.getState().rooms[room.id]?.name).toBe('Second');
			expect(
				useStore.getState().chatsRegistry[room.id]?.messages.map((message) => message.id)
			).toEqual(expect.arrayContaining([SYS_1_ID, SYS_2_ID]));
		});

		test('an older ROOM_DESCRIPTION_CHANGED delivered late keeps the newer description', () => {
			const event = (description: string, id: string, at: string): RoomDescriptionChangedEvent =>
				({
					type: WsEventType.ROOM_DESCRIPTION_CHANGED,
					roomId: room.id,
					description,
					updatedBy: otherUser,
					systemEventId: id,
					systemEventCreatedAt: at
				}) as RoomDescriptionChangedEvent;

			wsConversationEventsHandler(event('Second', SYS_2_ID, NEWER_AT));
			wsConversationEventsHandler(event('First', SYS_1_ID, OLDER_AT));

			expect(useStore.getState().rooms[room.id]?.description).toBe('Second');
		});

		test('a room snapshot older than an applied rename keeps the newer name', () => {
			wsConversationEventsHandler(nameChanged('Live', SYS_LIVE_ID, NEWER_AT));

			api.addRoomSnapshots([createMockRoom({ ...room, name: 'Snapshot', updatedAt: OLDER_AT })]);

			expect(useStore.getState().rooms[room.id]?.name).toBe('Live');
		});

		test('a rename seen before the room is stored wins over an older snapshot of that room', () => {
			const fresh = createMockRoom({ id: 'room-fresh', name: 'Created', updatedAt: OLDER_AT });
			wsConversationEventsHandler({
				type: WsEventType.ROOM_NAME_CHANGED,
				roomId: fresh.id,
				name: 'Live',
				updatedBy: otherUser,
				systemEventId: '244067b1-dd9c-5ad6-ab25-1d35cc769c9d',
				systemEventCreatedAt: NEWER_AT
			} as RoomNameChangedEvent);

			api.addRoomSnapshots([fresh]);

			expect(useStore.getState().rooms[fresh.id]?.name).toBe('Live');
		});

		test('a room snapshot newer than the applied rename replaces the name', () => {
			wsConversationEventsHandler(nameChanged('Live', SYS_LIVE_ID, OLDER_AT));

			api.addRoomSnapshots([createMockRoom({ ...room, name: 'Snapshot', updatedAt: NEWER_AT })]);

			expect(useStore.getState().rooms[room.id]?.name).toBe('Snapshot');
		});

		test('a rename older than the room snapshot is not applied', () => {
			api.addRoomSnapshots([createMockRoom({ ...room, name: 'Snapshot', updatedAt: NEWER_AT })]);

			wsConversationEventsHandler(
				nameChanged('Late', '9d4e6eff-ddfd-5524-8f0f-b29262606be2', OLDER_AT)
			);

			expect(useStore.getState().rooms[room.id]?.name).toBe('Snapshot');
		});

		const inboxWith = (name: string, updatedAt: string): Response =>
			new Response(
				JSON.stringify({
					conversations: [
						{
							roomId: room.id,
							room: {
								id: room.id,
								type: 'group',
								members: [],
								name,
								description: 'Desc',
								updatedAt
							},
							unreadCount: 0,
							markers: []
						}
					]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);

		test('the inbox refresh applies a rename whose event was missed', async () => {
			(global.fetch as Mock).mockResolvedValueOnce(inboxWith('Missed', NEWER_AT));

			await wscSdk.fetchInbox();

			expect(useStore.getState().rooms[room.id]?.name).toBe('Missed');
			expect(useStore.getState().rooms[room.id]?.description).toBe('Desc');
		});

		test('the inbox refresh keeps a rename newer than its snapshot', async () => {
			wsConversationEventsHandler(nameChanged('Live', SYS_LIVE_ID, NEWER_AT));
			(global.fetch as Mock).mockResolvedValueOnce(inboxWith('Older', OLDER_AT));

			await wscSdk.fetchInbox();

			expect(useStore.getState().rooms[room.id]?.name).toBe('Live');
		});

		test('a line older than the own read marker does not count as unread', () => {
			useStore.getState().updateReadStatus(room.id, [
				createMockMarker({
					from: sessionUser.id,
					messageId: SYS_2_ID,
					markerDate: Date.parse('2026-11-04T12:00:01.000Z')
				})
			]);

			wsConversationEventsHandler(nameChanged('First', SYS_1_ID, OLDER_AT));

			expect(useStore.getState().chatsRegistry[room.id]?.unread ?? 0).toBe(0);
		});

		test('a line newer than the own read marker counts as unread', () => {
			useStore.getState().updateReadStatus(room.id, [
				createMockMarker({
					from: sessionUser.id,
					messageId: '9c084380-eeac-567e-b6ad-365baa4e111a',
					markerDate: Date.parse('2026-11-04T11:00:00.000Z')
				})
			]);

			wsConversationEventsHandler(nameChanged('First', SYS_1_ID, OLDER_AT));

			expect(useStore.getState().chatsRegistry[room.id]?.unread).toBe(1);
		});

		test('no room change line is landed on 1.6.x, where XMPP brings it', () => {
			useStore.getState().setApiVersion('1.6.14');

			wsConversationEventsHandler({
				type: WsEventType.ROOM_NAME_CHANGED,
				roomId: 'room-v1-name',
				name: newName,
				updatedBy: otherUser,
				systemEventId: 'a5f65864-08d5-5472-b4da-1ee1848a345b',
				systemEventCreatedAt: SENT_DATE
			} as RoomNameChangedEvent);

			expect(useStore.getState().chatsRegistry['room-v1-name']).toBeUndefined();
		});

		test('ROOM_CREATED asks the SDK for the last message of the new room', () => {
			vi.spyOn(api, 'getRoom').mockResolvedValue(createMockRoom({ id: 'room-new' }));
			const handleRoomCreatedSpy = vi
				.spyOn(wscSdk, 'handleRoomCreated')
				.mockResolvedValue(undefined);
			const event = roomCreated('room-new');

			wsConversationEventsHandler(event);

			expect(handleRoomCreatedSpy).toHaveBeenCalledWith(event);
		});

		test('no last message is requested for a new room on 1.6.x, where XMPP brings the creation lines', () => {
			useStore.getState().setApiVersion('1.6.14');
			vi.spyOn(api, 'getRoom').mockResolvedValue(createMockRoom({ id: 'room-v1-new' }));
			const handleRoomCreatedSpy = vi.spyOn(wscSdk, 'handleRoomCreated');

			wsConversationEventsHandler(roomCreated('room-v1-new'));

			expect(handleRoomCreatedSpy).not.toHaveBeenCalled();
		});
	});
});
