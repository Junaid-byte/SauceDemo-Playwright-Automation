// Page objects are no longer registered per case: a spec constructs the one page object it is
// testing directly from the `page` fixture (`const xPage = new XPage(page)`), so a fixture entry
// would be a second, drifting way to obtain the same object. This layer stays in the chain purely
// so `base.fixture` -> `pages.fixture` -> `components.fixture` remains the import path every
// generated spec already uses, and so a future page-scoped fixture has an obvious home.
export { test, expect } from './base.fixture.js';
