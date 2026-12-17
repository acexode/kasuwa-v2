import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Avatar, AvatarGroup, Badge, Breadcrumb, Card, Chip, formatShortcut, initials, KbdShortcut, ScrollArea, Separator, Tabs, Tag } from './display';

describe('display', () => {
  it('Tag dot is the 24px record-table pill', () => {
    render(<Tag dot color="green">Qualified</Tag>);
    const pill = screen.getByText('Qualified').parentElement!;
    expect(pill.className).toContain('h-6');
    expect(pill.className).toContain('rounded-full');
  });

  it('Tag renders and removes', async () => {
    const fn = vi.fn();
    render(<Tag color="green" onRemove={fn}>Won</Tag>);
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(fn).toHaveBeenCalled();
  });

  it('Chip is a toggle button when clickable', async () => {
    const fn = vi.fn();
    render(<Chip selected onClick={fn}>Mine</Chip>);
    const b = screen.getByRole('button', { name: 'Mine' });
    expect(b).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(b);
    expect(fn).toHaveBeenCalled();
  });

  it('Badge shows its content', () => {
    render(<Badge tone="accent">3</Badge>);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('initials handles one, two and many words', () => {
    expect(initials('ada')).toBe('A');
    expect(initials('Ada Lovelace')).toBe('AL');
    expect(initials('Ada B Lovelace')).toBe('AL');
    expect(initials('')).toBe('?');
    expect(initials('Ngozi Eze (Lagos office)')).toBe('NE');
    expect(initials('(e2e)')).toBe('E');
    expect(initials('- Ada')).toBe('A');
  });

  it('Avatar falls back to initials; AvatarGroup collapses overflow', () => {
    render(<><Avatar name="Ada Lovelace" /><AvatarGroup max={2} people={[{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }]} /></>);
    expect(screen.getByText('AL')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
  });

  it('Card, Separator and ScrollArea render', () => {
    render(<><Card>card-text</Card><Separator /><ScrollArea>scroll-text</ScrollArea></>);
    expect(screen.getByText('card-text')).toBeInTheDocument();
    expect(screen.getByText('scroll-text')).toBeInTheDocument();
  });

  it('Tabs switch panels and are keyboard operable', async () => {
    render(<Tabs items={[{ value: 'a', label: 'A', content: 'Panel A' }, { value: 'b', label: 'B', content: 'Panel B' }]} />);
    expect(screen.getByText('Panel A')).toBeInTheDocument();
    await userEvent.tab();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByText('Panel B')).toBeInTheDocument();
  });

  it('Breadcrumb marks the last crumb as current page', () => {
    render(<Breadcrumb items={[{ label: 'Home', href: '/' }, { label: 'People' }]} />);
    expect(screen.getByText('People')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
  });

  it('KbdShortcut formats per platform', () => {
    expect(formatShortcut('mod+k', true)).toEqual(['⌘', 'K']);
    expect(formatShortcut('mod+shift+k', false)).toEqual(['Ctrl', 'Shift', 'K']);
    render(<KbdShortcut combo="mod+k" />);
    expect(screen.getAllByText(/K/).length).toBeGreaterThan(0);
  });
});
