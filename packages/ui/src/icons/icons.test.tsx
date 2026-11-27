import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { getIcon, ICON_MAP } from '../components/icon-map';
import { AccountsIcon, KASUWA_ICONS, SearchIcon, StarIcon, StopIcon } from './index';

// Names stored in object/nav metadata before the design icon set existed; they must keep resolving.
const LEGACY_NAMES = [
  'activity', 'alarm', 'archive', 'at-sign', 'chart', 'bell', 'bookmark', 'briefcase', 'building', 'calendar', 'camera', 'check-square',
  'clipboard', 'clock', 'cloud', 'coins', 'contact', 'credit-card', 'database', 'file', 'file-text', 'filter', 'flag', 'folder', 'gift',
  'globe', 'handshake', 'heart', 'help', 'home', 'inbox', 'key', 'layers', 'dashboard', 'lifebuoy', 'link', 'list', 'lock', 'mail', 'map',
  'map-pin', 'megaphone', 'message', 'package', 'paperclip', 'phone', 'pie-chart', 'puzzle', 'receipt', 'rocket', 'search', 'settings',
  'shield', 'cart', 'star', 'note', 'store', 'tag', 'target', 'ticket', 'truck', 'user', 'users', 'wallet', 'wrench', 'zap', 'workflow',
];

const pathsOf = (el: Element) => [...el.querySelectorAll('path')].map((p) => p.getAttribute('d'));

describe('design icon set', () => {
  it('resolves every legacy and design name', () => {
    for (const name of [...LEGACY_NAMES, ...Object.keys(KASUWA_ICONS)]) expect(ICON_MAP[name], name).toBeDefined();
    for (const [name, Icon] of Object.entries(ICON_MAP)) {
      const { container, unmount } = render(<Icon />);
      expect(container.querySelector('svg'), name).not.toBeNull();
      unmount();
    }
  });

  it('falls back to the file icon for unknown names', () => {
    expect(getIcon('nope')).toBe(KASUWA_ICONS.file);
    expect(getIcon(null)).toBe(KASUWA_ICONS.file);
  });

  it('keeps the design drawing, viewBox and stroke, in currentColor', () => {
    const { container } = render(<AccountsIcon />);
    const svg = container.querySelector('svg')!;
    expect(pathsOf(svg)).toEqual(['M4 21V5l8-3 8 3v16M9 21v-5h6v5']);
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('stroke-width')).toBe('2.2');
    expect(svg.getAttribute('stroke-linecap')).toBe('round');
    expect(svg.getAttribute('width')).toBe('16');
  });

  it('takes size, strokeWidth, className and labelling props', () => {
    const { container } = render(<SearchIcon size={20} strokeWidth={1.5} className="x" aria-label="Find" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('width')).toBe('20');
    expect(svg.getAttribute('stroke-width')).toBe('1.5');
    expect(svg.getAttribute('class')).toBe('x');
    expect(svg.getAttribute('aria-label')).toBe('Find');
    expect(svg.getAttribute('aria-hidden')).toBeNull();
  });

  it('is decorative unless labelled', () => {
    const { container } = render(<SearchIcon />);
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('lets the caller fill the favourite star and keeps the stop square filled', () => {
    const star = render(<StarIcon fill="currentColor" />).container.querySelector('svg')!;
    expect(star.getAttribute('fill')).toBe('currentColor');
    const stop = render(<StopIcon />).container.querySelector('svg')!;
    expect(stop.getAttribute('viewBox')).toBe('0 0 12 12');
    expect(stop.querySelector('rect')!.getAttribute('fill')).toBe('currentColor');
  });
});
