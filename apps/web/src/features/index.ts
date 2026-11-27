/**
 * Feature registration barrel. Each feature stream adds ONE line here (keep alphabetical):
 *   import './<feature>/register';
 * A register module calls registerNavItem / registerCommand / registerSidePanelPage / registerSearchProvider at import time.
 */
import './_example/register';
import './layouts/register';
import './navigation/register';
import './objects/register';
import './record-page/register';
