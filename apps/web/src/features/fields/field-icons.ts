import { Braces, Crosshair, Fingerprint, ListFilter, Sigma, Tags, Timer, UserCog } from 'lucide-react';
import { AddTaskIcon, AttachIcon, CalendarIcon, CallIcon, ClockIcon, CurrencyIcon, EmailIcon, FileTextIcon, HashIcon, IconComponent, LinkIcon, ListIcon, PersonIcon, SortIcon, StarIcon, TerritoriesIcon, TypeIcon } from '@kasuwa/ui';
import type { FieldType } from '@/lib/contracts';

/** One icon per field type: column headers, field labels and pickers use the same glyphs. */
export const FIELD_TYPE_ICON: Record<FieldType, IconComponent> = {
  TEXT: TypeIcon, NUMBER: HashIcon, NUMERIC: HashIcon, BOOLEAN: AddTaskIcon, DATE: CalendarIcon, DATE_TIME: ClockIcon, SELECT: ListFilter, MULTI_SELECT: Tags,
  RATING: StarIcon, CURRENCY: CurrencyIcon, ADDRESS: TerritoriesIcon, EMAILS: EmailIcon, PHONES: CallIcon, LINKS: LinkIcon, FULL_NAME: PersonIcon, ACTOR: UserCog,
  RICH_TEXT: FileTextIcon, FILES: AttachIcon, ARRAY: ListIcon, RAW_JSON: Braces, UUID: Fingerprint, RELATION: LinkIcon, MORPH_RELATION: LinkIcon,
  POSITION: SortIcon, FORMULA: Sigma, DURATION: Timer, GEOLOCATION: Crosshair,
};

export const fieldIcon = (type: string): IconComponent => FIELD_TYPE_ICON[type as FieldType] ?? TypeIcon;
