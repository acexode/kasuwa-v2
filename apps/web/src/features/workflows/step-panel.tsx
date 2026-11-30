'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { DropdownMenu, Field, Input, CloseIcon, MoreIcon, NumberInput, Select, Switch, Textarea } from '@kasuwa/ui';
import type { WorkflowStep } from './api';
import { specFor, STEP_CATALOG, TRIGGER_CATALOG, type FieldSpec } from './catalog';
import { typeLabel } from './labels';
import { CodeEditor } from './code-editor';
import { TRIGGER_NODE_ID, variableOptions, type Def } from './graph';

const humanize = (s: string) => s.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

type Props = { def: Def; selectedId: string; onChange: (def: Def) => void; onDelete?: (id: string) => void; onDuplicate?: (id: string) => void; onClose?: () => void; readOnly?: boolean };

function VariablePicker({ options, onPick }: { options: { label: string; token: string }[]; onPick: (token: string) => void }) {
  const t = useTranslations('workflows');
  return (
    <Select
      aria-label={t('variables.insert')}
      placeholder={t('variables.insert')}
      value=""
      onValueChange={onPick}
      options={options.map((o) => ({ value: o.token, label: o.label }))}
    />
  );
}

function SettingField({ spec, value, onChange, options, disabled }: { spec: FieldSpec; value: unknown; onChange: (v: unknown) => void; options: { label: string; token: string }[]; disabled?: boolean }) {
  const t = useTranslations('workflows');
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [jsonErr, setJsonErr] = useState<string | null>(null);
  const label = humanize(spec.name);
  const text = typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, spec.kind === 'json' ? 2 : 0);
  const insert = (token: string) => {
    const el = ref.current;
    const cur = typeof value === 'string' ? value : '';
    if (spec.kind === 'json') { onChange(`${text}${token}`); return; }
    const pos = el?.selectionStart ?? cur.length;
    onChange(cur.slice(0, pos) + token + cur.slice(pos));
  };

  if (spec.kind === 'bool') return <Switch label={label} checked={value === true} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} />;
  if (spec.kind === 'select') return <Field label={label}>{(id) => <Select id={id} value={(value as string) ?? ''} disabled={disabled} onValueChange={onChange} options={(spec.options ?? []).map((o) => ({ value: o, label: o }))} />}</Field>;
  if (spec.kind === 'number') return <Field label={label} hint={spec.hint}>{(id) => <NumberInput id={id} value={typeof value === 'number' ? value : null} disabled={disabled} onValueChange={(n) => onChange(n ?? undefined)} />}</Field>;
  if (spec.kind === 'code') return <Field label={label} hint={spec.hint}>{() => <CodeEditor label={label} value={typeof value === 'string' ? value : ''} onChange={onChange} />}</Field>;
  if (spec.kind === 'json')
    return (
      <Field label={label} hint={spec.hint} error={jsonErr ?? undefined}>
        {(id) => (
          <div className="flex flex-col gap-1">
            <Textarea
              id={id}
              ref={(el) => { ref.current = el; }}
              disabled={disabled}
              className="font-mono"
              rows={4}
              defaultValue={text}
              onBlur={(e) => {
                const raw = e.target.value.trim();
                if (!raw) { setJsonErr(null); onChange(undefined); return; }
                try { onChange(JSON.parse(raw)); setJsonErr(null); } catch { setJsonErr(t('errors.invalidJson')); }
              }}
            />
            <VariablePicker options={options} onPick={(tok) => { const el = ref.current; if (el) { const p = el.selectionStart ?? el.value.length; el.value = el.value.slice(0, p) + JSON.stringify(tok) + el.value.slice(p); el.focus(); } }} />
          </div>
        )}
      </Field>
    );
  return (
    <Field label={label} hint={spec.hint}>
      {(id) => (
        <div className="flex flex-col gap-1">
          {spec.kind === 'textarea' ? (
            <Textarea id={id} ref={(el) => { ref.current = el; }} rows={4} disabled={disabled} value={text} onChange={(e) => onChange(e.target.value)} />
          ) : (
            <Input id={id} ref={(el) => { ref.current = el; }} disabled={disabled} value={text} onChange={(e) => onChange(e.target.value)} />
          )}
          <VariablePicker options={options} onPick={insert} />
        </div>
      )}
    </Field>
  );
}

/** Side panel: configures the trigger or the selected step. */
export function StepPanel({ def, selectedId, onChange, onDelete, onDuplicate, onClose, readOnly }: Props) {
  const t = useTranslations('workflows');
  const isTrigger = selectedId === TRIGGER_NODE_ID;
  const step = isTrigger ? undefined : def.steps.find((s) => s.id === selectedId);
  if (!isTrigger && !step) return <p className="p-4 text-fg-muted">{t('panel.selectHint')}</p>;
  const options = variableOptions(def, selectedId);
  const type = isTrigger ? def.trigger.type : step!.type;
  const spec = specFor(type, isTrigger);
  const settings = isTrigger ? def.trigger.settings : step!.settings;

  const setSettings = (name: string, v: unknown) => {
    const next = { ...settings };
    if (v === undefined) delete next[name]; else next[name] = v;
    if (isTrigger) onChange({ ...def, trigger: { ...def.trigger, settings: next } });
    else onChange({ ...def, steps: def.steps.map((s) => (s.id === selectedId ? { ...s, settings: next } : s)) });
  };
  const patchStep = (p: Partial<WorkflowStep>) => onChange({ ...def, steps: def.steps.map((s) => (s.id === selectedId ? { ...s, ...p } : s)) });
  const catalog = isTrigger ? TRIGGER_CATALOG : STEP_CATALOG;

  return (
    <div className="flex flex-col gap-3.5 px-5 py-[18px]" data-testid="step-panel">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-[11px] font-semibold tracking-[0.08em] text-slate uppercase">{isTrigger ? t('flow.panelTrigger', { type: typeLabel(t, type) }) : t('flow.panelStep', { type: typeLabel(t, type) })}</span>
        {!isTrigger && (
          <DropdownMenu
            align="end"
            items={[
              { label: t('panel.duplicate'), disabled: readOnly, onSelect: () => onDuplicate?.(selectedId) },
              { type: 'separator' },
              { label: t('panel.delete'), danger: true, disabled: readOnly, onSelect: () => onDelete?.(selectedId) },
            ]}
            trigger={<button type="button" aria-label={t('flow.stepActions')} className="flex size-[30px] items-center justify-center rounded-[8px] text-slate-strong hover:bg-surface-sunken"><MoreIcon size={16} /></button>}
          />
        )}
        {onClose && <button type="button" aria-label={t('flow.close')} onClick={onClose} className="flex size-[30px] items-center justify-center rounded-[8px] text-slate-strong hover:bg-surface-sunken"><CloseIcon size={16} /></button>}
      </div>
      <h2 className="text-[17px] font-semibold">{isTrigger ? typeLabel(t, type) : step!.name || typeLabel(t, type)}</h2>
      <Field label={t('panel.type')}>
        {(id) => (
          <Select
            id={id}
            value={type}
            disabled={readOnly}
            onValueChange={(v) => (isTrigger ? onChange({ ...def, trigger: { ...def.trigger, type: v, settings: {} } }) : patchStep({ type: v, settings: {} }))}
            options={[...catalog.map((c) => ({ value: c.type, label: typeLabel(t, c.type) })), ...(spec ? [] : [{ value: type, label: type }])]}
          />
        )}
      </Field>
      {!isTrigger && <Field label={t('panel.name')}>{(id) => <Input id={id} disabled={readOnly} value={step!.name} onChange={(e) => patchStep({ name: e.target.value })} />}</Field>}
      {spec ? spec.fields.map((f) => <SettingField key={`${type}.${f.name}`} spec={f} value={settings[f.name]} options={options} disabled={readOnly} onChange={(v) => setSettings(f.name, v)} />) : (
        <Field label={t('panel.rawSettings')}>{(id) => <Textarea id={id} className="font-mono" rows={6} defaultValue={JSON.stringify(settings, null, 2)} onBlur={(e) => { try { const v = JSON.parse(e.target.value); if (isTrigger) onChange({ ...def, trigger: { ...def.trigger, settings: v } }); else patchStep({ settings: v }); } catch { /* keep the previous value */ } }} />}</Field>
      )}
      {!isTrigger && (
        <div className="flex flex-col gap-3 border-t border-divider pt-3">
          <span className="text-[11px] font-semibold tracking-[0.08em] text-slate uppercase">{t('flow.ifFails')}</span>
          <Field label={t('panel.retries')} hint={t('panel.retriesHint')}>{(id) => <NumberInput id={id} min={0} max={3} disabled={readOnly} value={step!.retries} onValueChange={(n) => patchStep({ retries: Math.max(0, Math.min(3, n ?? 0)) })} />}</Field>
          <Switch label={t('panel.continueOnFailure')} checked={step!.continueOnFailure} disabled={readOnly} onCheckedChange={(v) => patchStep({ continueOnFailure: v === true })} />
        </div>
      )}
    </div>
  );
}
