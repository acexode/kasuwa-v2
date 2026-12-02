import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TrendChart } from './bpo-portal';

const pts = (v: (number | null)[]) => v.map((value, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, value }));

describe('BPO trend chart', () => {
  it('draws a line for consecutive days and breaks it at a day with no value', () => {
    const { container } = render(<TrendChart trend={{ key: 'sla', label: 'SLA', unit: 'percent', points: pts([90, 95, null, 80, 85]) }} label="Daily trend: SLA" />);
    expect(screen.getByRole('img', { name: 'Daily trend: SLA' })).toBeTruthy();
    expect(container.querySelectorAll('polyline')).toHaveLength(2);
  });
  it('shows a lone day as a dot and falls back to text when there is no data', () => {
    const one = render(<TrendChart trend={{ key: 'qa', label: 'QA', unit: 'percent', points: pts([null, 70, null]) }} label="QA" />);
    expect(one.container.querySelectorAll('circle')).toHaveLength(1);
    const none = render(<TrendChart trend={{ key: 'qa', label: 'QA', unit: 'percent', points: pts([null, null]) }} label="No data yet" />);
    expect(none.getByText('No data yet')).toBeTruthy();
  });
});
