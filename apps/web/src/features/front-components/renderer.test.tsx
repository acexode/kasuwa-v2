import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderTree } from './renderer';
import { validateUiTree } from './ui-tree';

describe('front component renderer', () => {
  it('draws allow-listed components and dispatches handler ids', async () => {
    const tree = validateUiTree({
      tag: 'card', props: {}, children: [
        { tag: 'heading', props: { level: 3 }, children: ['Greetings'] },
        { tag: 'text', props: { tone: 'muted' }, children: ['2 so far'] },
        { tag: 'button', props: { variant: 'primary', onClick: { $fn: 'h7' } }, children: ['Add'] },
        { tag: 'input', props: { label: 'Name', onChange: { $fn: 'h8' } } },
      ],
    });
    const dispatch = vi.fn();
    render(<>{renderTree(tree, dispatch)}</>);
    expect(screen.getByRole('heading', { name: 'Greetings' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(dispatch).toHaveBeenCalledWith('h7');
    await userEvent.type(screen.getByLabelText('Name'), 'A');
    expect(dispatch).toHaveBeenCalledWith('h8', { value: 'A' });
  });

  it('never renders markup from text', () => {
    const tree = validateUiTree({ tag: 'text', props: {}, children: ['<img src=x onerror=alert(1)>'] });
    const { container } = render(<>{renderTree(tree, vi.fn())}</>);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img');
  });
});
