'use client';

import { useState, type ReactNode } from 'react';
import {
  AlertDialog, Avatar, AvatarGroup, Badge, Banner, Breadcrumb, Button, Calendar, Card, Checkbox, Chip, ColorPicker, Combobox, CurrencyInput,
  DataGrid, DatePicker, DateTimePicker, Dialog, DropdownMenu, EmptyState, Field, IconButton, IconPicker, Input, KbdShortcut, MultiSelect,
  NumberInput, PhoneInput, Popover, ProgressBar, RadioGroup, ResizablePanels, ScrollArea, Select, Separator, Sheet, Skeleton, Spinner, Switch,
  TAG_COLORS, Tabs, Tag, Textarea, toast, Tooltip, getIcon, type GridColumn, type MoneyValue, type TagColor, MyWorkIcon, NotificationsIcon, PlusIcon, SearchIcon, SettingsIcon, TrashIcon,
} from '@kasuwa/ui';

const cities = ['Lagos', 'Abuja', 'Kano', 'Port Harcourt', 'Ibadan', 'Enugu'].map((c) => ({ value: c.toLowerCase(), label: c }));

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold tracking-wide text-fg-subtle uppercase">{title}</h3>
      <div className="flex flex-wrap items-start gap-3">{children}</div>
    </section>
  );
}

type Row = { id: string; name: string; city: string; amount: number };
const rows: Row[] = Array.from({ length: 2000 }, (_, i) => ({ id: String(i), name: `Contact ${i + 1}`, city: cities[i % cities.length]!.label, amount: (i * 7919) % 100000 }));
const gridCols: GridColumn<Row>[] = [
  { id: 'name', header: 'Name', width: 160, cell: ({ row }) => row.name },
  { id: 'city', header: 'City', width: 140, cell: ({ row }) => <Tag color={TAG_COLORS[row.city.length % TAG_COLORS.length]}>{row.city}</Tag> },
  { id: 'amount', header: 'Amount', width: 120, align: 'right', cell: ({ row }) => row.amount.toLocaleString() },
  { id: 'id', header: 'Id', width: 100, cell: ({ row }) => row.id },
];

function Showcase() {
  const [city, setCity] = useState<string | null>('lagos');
  const [multi, setMulti] = useState<string[]>(['abuja']);
  const [date, setDate] = useState<string | null>('2026-03-10');
  const [dt, setDt] = useState<string | null>(null);
  const [money, setMoney] = useState<MoneyValue>({ amountMinor: '125000000', currencyCode: 'NGN' });
  const [phone, setPhone] = useState('+2348012345678');
  const [num, setNum] = useState<number | null>(3);
  const [color, setColor] = useState<TagColor>('green');
  const [icon, setIcon] = useState('store');
  const [dialog, setDialog] = useState(false);
  const [alert, setAlert] = useState(false);
  const [sheet, setSheet] = useState(false);
  const Ic = getIcon(icon);

  return (
    <div className="flex flex-col gap-6 p-4">
      <Section title="Buttons">
        <Button variant="primary">Primary</Button>
        <Button variant="accent">Accent</Button>
        <Button>Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger" leftIcon={<TrashIcon size={14} />}>Danger</Button>
        <Button variant="primary" loading>Loading</Button>
        <Button size="sm">Small</Button>
        <Button size="lg">Large</Button>
        <IconButton label="Notifications" icon={<NotificationsIcon size={16} />} />
      </Section>

      <Section title="Text input">
        <Field label="Name" hint="As on the ID card" className="w-56">{(id) => <Input id={id} placeholder="Ada Lovelace" />}</Field>
        <Field label="Email" error="Enter a valid email" className="w-56">{(id) => <Input id={id} defaultValue="nope" aria-invalid />}</Field>
        <Field label="Notes" className="w-56">{(id) => <Textarea id={id} />}</Field>
        <Field label="Quantity" className="w-32">{(id) => <NumberInput id={id} value={num} onValueChange={setNum} min={0} max={10} />}</Field>
        <Field label="Stage" className="w-44">{(id) => <Select id={id} value="won" options={[{ value: 'new', label: 'New' }, { value: 'won', label: 'Won' }]} />}</Field>
        <Field label="City (combobox)" className="w-48">{(id) => <Combobox id={id} options={cities} value={city} onValueChange={setCity} placeholder="Pick a city" />}</Field>
        <Field label="Cities (multi)" className="w-64">{(id) => <MultiSelect id={id} options={cities} value={multi} onValueChange={setMulti} placeholder="Pick cities" />}</Field>
      </Section>

      <Section title="Toggles">
        <Checkbox label="Checkbox" defaultChecked />
        <Checkbox label="Indeterminate" checked="indeterminate" />
        <Switch label="Switch" defaultChecked />
        <RadioGroup defaultValue="a" options={[{ value: 'a', label: 'Option A' }, { value: 'b', label: 'Option B' }]} />
      </Section>

      <Section title="Pickers">
        <Field label="Date" className="w-48">{(id) => <DatePicker id={id} value={date} onValueChange={setDate} />}</Field>
        <Field label="Date and time" className="w-56">{(id) => <DateTimePicker id={id} value={dt} onValueChange={setDt} />}</Field>
        <Field label="Amount" className="w-56">{(id) => <CurrencyInput id={id} value={money} onValueChange={setMoney} currencies={['NGN', 'GHS', 'KES', 'USD']} />}</Field>
        <Field label="Phone" className="w-72">{(id) => <PhoneInput id={id} value={phone} onValueChange={setPhone} />}</Field>
        <Card className="p-2"><Calendar value={date} onSelect={setDate} /></Card>
        <div className="flex flex-col gap-2">
          <ColorPicker value={color} onValueChange={setColor} />
          <IconPicker value={icon} onValueChange={setIcon} trigger={<Button leftIcon={<Ic size={14} />}>Choose icon</Button>} />
        </div>
      </Section>

      <Section title="Tags, chips, badges, avatars">
        {TAG_COLORS.map((c) => <Tag key={c} color={c}>{c}</Tag>)}
        <Chip selected>Selected</Chip>
        <Chip onClick={() => undefined}>Clickable</Chip>
        <Badge>4</Badge><Badge tone="primary">New</Badge><Badge tone="accent">12</Badge><Badge tone="danger">!</Badge>
        <Avatar name="Ada Lovelace" /><Avatar name="Chinedu Okeke" size="lg" />
        <AvatarGroup people={[{ name: 'Ada L' }, { name: 'Bola T' }, { name: 'Chi O' }, { name: 'Dayo A' }]} />
      </Section>

      <Section title="Overlays">
        <Tooltip content="Helpful hint"><Button>Hover me</Button></Tooltip>
        <Popover trigger={<Button>Popover</Button>}>Popover content</Popover>
        <DropdownMenu
          trigger={<Button>Menu</Button>}
          items={[
            { label: 'Edit', icon: <SettingsIcon size={14} />, shortcut: 'E' },
            { label: 'More', children: [{ label: 'Nested one' }, { label: 'Nested two', children: [{ label: 'Deeper' }] }] },
            { type: 'separator' },
            { label: 'Delete', danger: true, icon: <TrashIcon size={14} /> },
          ]}
        />
        <Button onClick={() => setDialog(true)}>Dialog</Button>
        <Button onClick={() => setAlert(true)}>Alert dialog</Button>
        <Button onClick={() => setSheet(true)}>Sheet</Button>
        <Dialog open={dialog} onOpenChange={setDialog} title="Dialog" description="Dialog description" footer={<Button variant="primary" onClick={() => setDialog(false)}>Done</Button>}>
          <Input placeholder="Focus lands here" />
        </Dialog>
        <AlertDialog open={alert} onOpenChange={setAlert} title="Delete record?" description="This cannot be undone." confirmLabel="Delete" confirmVariant="danger" onConfirm={() => setAlert(false)} />
        <Sheet open={sheet} onOpenChange={setSheet} title="Sheet">Side panel body</Sheet>
      </Section>

      <Section title="Navigation">
        <Tabs className="w-72" items={[{ value: 'a', label: 'Overview', content: 'Overview panel' }, { value: 'b', label: 'Activity', content: 'Activity panel' }]} />
        <Breadcrumb items={[{ label: 'People', href: '#' }, { label: 'Ada Lovelace' }]} />
      </Section>

      <Section title="Feedback">
        <Button onClick={() => toast({ title: 'Saved', description: 'Your changes are live', variant: 'success' })}>Success toast</Button>
        <Button onClick={() => toast({ title: 'Could not save', variant: 'error' })}>Error toast</Button>
        <Button onClick={() => toast({ title: 'Deal deleted', action: { label: 'Undo', onClick: () => undefined } })}>Undo toast</Button>
        <Skeleton className="h-4 w-40" /><Spinner />
        <ProgressBar value={60} label="Progress" className="w-48" />
        <Banner tone="info" title="Heads up" className="w-full">Banner message with detail.</Banner>
        <Banner tone="warning" className="w-full">Warning banner.</Banner>
        <Card className="w-full"><EmptyState icon={<MyWorkIcon size={20} />} title="Nothing here yet" description="Create your first record." action={<Button variant="primary" leftIcon={<PlusIcon size={14} />}>Create</Button>} /></Card>
      </Section>

      <Section title="Layout and utilities">
        <div className="h-24 w-full overflow-hidden rounded-lg border border-border"><ResizablePanels panels={[<div key="a" className="p-2">Left</div>, <div key="b" className="p-2">Right</div>]} /></div>
        <ScrollArea className="h-16 w-48 rounded border border-border p-2"><p>Scrollable. {'Lorem ipsum '.repeat(30)}</p></ScrollArea>
        <Separator /><KbdShortcut combo="mod+k" /><KbdShortcut combo="mod+shift+p" /><SearchIcon size={16} aria-hidden />
      </Section>

      <Section title="DataGrid (2,000 rows, virtualised)">
        <DataGrid aria-label="Demo grid" columns={gridCols} rows={rows} getRowId={(r) => r.id} className="h-64 w-full rounded-lg border border-border" />
      </Section>
    </div>
  );
}

export function UiPreview() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      {(['light', 'dark'] as const).map((t) => (
        <div key={t} data-theme={t} className="bg-bg text-fg">
          <h2 className="border-b border-border px-4 py-3 text-lg font-semibold capitalize">{t} theme</h2>
          <Showcase />
        </div>
      ))}
    </div>
  );
}
