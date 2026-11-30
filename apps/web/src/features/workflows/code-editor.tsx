'use client';

import dynamic from 'next/dynamic';
import { Textarea } from '@kasuwa/ui';

type Props = { value: string; onChange: (v: string) => void; language?: string; height?: number; label: string; dark?: boolean };

function Fallback({ value, onChange, label }: Props) {
  return <Textarea aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="font-mono" rows={8} />;
}

// Monaco is large and browser-only: load it on demand, show a plain textarea meanwhile.
const Monaco = dynamic(() => import('@monaco-editor/react').then((m) => m.default), { ssr: false, loading: () => null });

export function CodeEditor(props: Props) {
  const { value, onChange, language = 'typescript', height = 220, label, dark } = props;
  if (typeof window === 'undefined' || process.env.NODE_ENV === 'test') return <Fallback {...props} />;
  return (
    <div aria-label={label} className="overflow-hidden rounded-md border border-border">
      <Monaco height={height} theme={dark ? 'vs-dark' : 'light'} language={language} value={value} onChange={(v) => onChange(v ?? '')} options={{ minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, tabSize: 2 }} />
    </div>
  );
}
