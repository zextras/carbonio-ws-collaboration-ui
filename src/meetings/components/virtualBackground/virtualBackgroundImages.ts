/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { VirtualBackgroundType } from '../../../types/store/ActiveMeetingTypes';
import Coworking from '../../assets/virtualBackgrounds/Coworking.png';
import Home from '../../assets/virtualBackgrounds/Home.png';
import Ivy from '../../assets/virtualBackgrounds/Ivy.png';
import JalMahal from '../../assets/virtualBackgrounds/JalMahal.png';
import LivingRoom from '../../assets/virtualBackgrounds/LivingRoom.png';
import Mountains from '../../assets/virtualBackgrounds/Mountains.png';
import Office from '../../assets/virtualBackgrounds/Office.png';

export const virtualBackgroundImages: Record<VirtualBackgroundType, string> = {
	[VirtualBackgroundType.NONE]: '',
	[VirtualBackgroundType.BLUR]: '',
	[VirtualBackgroundType.HOME]: Home,
	[VirtualBackgroundType.JAL_MAHAL]: JalMahal,
	[VirtualBackgroundType.LIVING_ROOM]: LivingRoom,
	[VirtualBackgroundType.MOUNTAINS]: Mountains,
	[VirtualBackgroundType.OFFICE]: Office,
	[VirtualBackgroundType.COWORKING]: Coworking,
	[VirtualBackgroundType.IVY]: Ivy
};
