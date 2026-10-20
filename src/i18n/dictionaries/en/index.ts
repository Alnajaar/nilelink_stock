import { enCommon } from './common';
import { enAuth } from './auth';
import { enNavigation } from './navigation';
import { enMisc } from './misc';

export { enCommon, enAuth, enNavigation, enMisc };

/**
 * Every user facing string in the app lives here. The Arabic dictionary is
 * typed against these keys, so a missing translation is a compile error.
 */
export const en = {
  ...enCommon,
  ...enAuth,
  ...enNavigation,
  ...enMisc
};

export type TranslationKey = keyof typeof en;
