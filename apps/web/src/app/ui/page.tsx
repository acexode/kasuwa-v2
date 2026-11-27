import { UiPreview } from './preview';

export const metadata = { title: 'UI kit preview' };

// Replaces Storybook for now: every kit component in light and dark side by side.
export default function Page() {
  return <UiPreview />;
}
