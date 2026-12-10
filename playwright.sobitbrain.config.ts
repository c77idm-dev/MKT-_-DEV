import { configE2E } from './playwright.config';

/** (extra, fase 2) e2e do modo "só pelo Bitbrain": o ambiente do modo bitbrain mais LOGIN_SO_PELO_BITBRAIN=1. `npm run test:e2e:sobitbrain`. */
export default configE2E('so-bitbrain');
