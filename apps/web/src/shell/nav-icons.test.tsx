import { render } from '@testing-library/react';
import { getIcon } from '@kasuwa/ui';
import '@/features';
import { getNavState } from '@/shell/registry/nav';

// The drawings (path data) the app-shell and record-index designs show for each nav item. Hard-coded on purpose:
// this fails if a sidebar item drifts from the design icon.
const NAV_PATHS: Record<string, string[]> = {
  "inbox": ["M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.6A8 8 0 1 1 21 12z"], // conversations
  "sales.board": ["M4 6h16","M6 12h12","M9 18h6"], // pipeline
  "calls": ["M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"], // call
  "qa": ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM8 11l2 2 3.5-4","M20 20l-3.5-3.5"], // qa-inspect (Kasuwa extension; the circle-tick reads as Help at 16px)
  "quotes": ["M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4"], // file-text
  "gamification": ["M9 11h6v10H9zM3 15h6v6H3zM15 17h6v4h-6z","M12 3l.9 1.9 2.1.3-1.5 1.4.4 2.1-1.9-1-1.9 1 .4-2.1L9 5.2l2.1-.3z"], // podium (Kasuwa extension, so the Leaderboard is not another bar chart)
  "forecast": ["M3 17l6-6 4 4 8-8M14 7h7v7"], // forecast
  "territories": ["M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"], // territory-map (Kasuwa extension; the pin belongs to Check-ins)
  "invoices": ["M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"], // invoices
  "payments": ["M3 6h18v12H3zM3 10h18M7 15h3"], // payments
  "catalog": ["M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"], // catalogue
  "marketplace": ["M4 7h16l-1 13H5zM9 7a3 3 0 0 1 6 0"], // marketplace
  "chatbots": ["M5 8h14v10H5zM12 4v4M9 13h.01M15 13h.01"], // chatbots
  "workflows": ["M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM18 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 8v8M16.5 11.5 7.5 16.5"], // workflows
  "approvals": ["M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6zM9 12l2 2 4-4"], // approvals
  "knowledge": ["M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-6M20 4v14h-6"], // knowledge-base
  "surveys": ["M9 11l3 3 8-8M20 12v7H4V5h11"], // surveys
  "wallboards": ["M3 4h18v13H3zM8 21h8M12 17v4"], // wallboard
  "service": ["M4 5h16v11H8l-4 4z","M9 10h6"], // tickets
  "campaigns": ["M5 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM19 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z","M2 16a3 3 0 0 1 6 0M9 16a3 3 0 0 1 6 0M16 16a3 3 0 0 1 6 0","M4 20l3 2 3-2"], // queue-line (Kasuwa extension; the sitemap calls this page Queues)
  "marketing": ["M3 11v2a1 1 0 0 0 1 1h3l9 5V5L7 10H4a1 1 0 0 0-1 1zM19 9a3 3 0 0 1 0 6"], // broadcasts
  "calendar": ["M3 5h18v16H3zM3 10h18M8 3v4M16 3v4"], // calendar
  "reports": ["M3 20h18","M6 16v-5","M11 16V6","M16 16v-8","M21 16v-3"], // reports
};

// Items the shell registers itself, and object icon names stored in metadata, for the objects the designs show.
const NAMED_ICON_PATHS: Record<string, string[]> = {
  "my-work": ["M3 13h5l1 3h6l1-3h5M5 5h14l2 8v6H3v-6z"], // my-work
  "today": ["M12 3v2M12 19v2M5 12H3M21 12h-2M6.3 6.3 4.9 4.9M19.1 19.1l-1.4-1.4M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"], // today
  "settings": ["M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"], // settings
  "building": ["M4 21V5l8-3 8 3v16M9 21v-5h6v5"], // accounts
  "user-plus": ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0M19 8v6M16 11h6"], // leads
  "user": ["M9 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"], // contacts
  "target": ["M4 6h16M6 12h12M9 18h6"], // opportunities
};

const drawn = (Icon: ReturnType<typeof getIcon>) => {
  const { container, unmount } = render(<Icon />);
  const d = [...container.querySelectorAll('path')].map((p) => p.getAttribute('d'));
  unmount();
  return d;
};

describe('sidebar icons follow the designs', () => {
  const items = () => new Map([...getNavState().sources.values()].flat().map((i) => [i.id, i]));

  it.each(Object.entries(NAV_PATHS))('nav item %s draws the design icon', (id, paths) => {
    const item = items().get(id);
    expect(item, `nav item ${id} is registered`).toBeDefined();
    const Icon = typeof item!.icon === 'function' ? item!.icon : getIcon(item!.icon);
    expect(drawn(Icon)).toEqual(paths);
  });

  it.each(Object.entries(NAMED_ICON_PATHS))('icon name %s draws the design icon', (name, paths) => {
    expect(drawn(getIcon(name))).toEqual(paths);
  });
});
