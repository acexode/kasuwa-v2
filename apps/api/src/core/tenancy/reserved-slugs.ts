/**
 * Workspace slugs that would shadow a top-level route of the web app or the API. The workspace root is `/<slug>`, so a
 * workspace called "portal" would collide with `/portal/...`. reserved-slugs.test.ts compares this list against the
 * web app's route folders so a new top-level route cannot be added without reserving its name.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  // top-level routes of apps/web/src/app
  'book', 'portal', 'tv', 'sign', 'survey', 'unsubscribe', 'optin', 'mcp', 'ui', 'i', 'p',
  'confirm-email', 'create-workspace', 'invite', 'join', 'sign-in', 'sign-up',
  // API, auth and framework paths
  'api', 'auth', 'public', 'health', 'webhooks', 'oauth', 'static', 'assets', '_next',
  'sw.js', 'offline.html', 'favicon.ico', 'robots.txt', 'sitemap.xml', 'manifest.json',
  // names that would confuse people or impersonate the product
  'admin', 'app', 'www', 'kasuwa', 'login', 'logout', 'signin', 'signup', 'settings', 'support', 'status', 'help', 'docs', 'billing',
]);

export const isReservedSlug = (slug: string): boolean => RESERVED_SLUGS.has(slug.toLowerCase());
