import type { HoursPreview } from './use-hours-preview';

/** Lagos support desk: Mon to Fri 08:00-17:00, Saturday half day. Due time is computed by `previewFor` in the hook. */
export const WEEKLY_FIXTURE: HoursPreview['weekly'] = {
  mon: [['08:00', '17:00']], tue: [['08:00', '17:00']], wed: [['08:00', '17:00']], thu: [['08:00', '17:00']], fri: [['08:00', '17:00']],
  sat: [['09:00', '13:00']], sun: [],
};

export const WEEKLY_EMPTY_FIXTURE: HoursPreview['weekly'] = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
