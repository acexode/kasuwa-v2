/**
 * Feature registration barrel. Each feature stream adds ONE line here (keep alphabetical):
 *   import './<feature>/register';
 * A register module calls registerNavItem / registerCommand / registerSidePanelPage / registerSearchProvider at import time.
 */
import './_example/register';
import './calendar/register';
import './campaigns/register';
import './email/register';
import './objects/register';
import './settings-accounts/register';
