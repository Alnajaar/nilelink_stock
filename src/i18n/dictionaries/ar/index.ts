import { arCommon } from './common';
import { arAuth } from './auth';
import { arNavigation } from './navigation';
import { arMisc } from './misc';

export { arCommon, arAuth, arNavigation, arMisc };

/** The Arabic dictionary. It is typed against the English keys. */
export const ar = {
  ...arCommon,
  ...arAuth,
  ...arNavigation,
  ...arMisc
};
