import { ArrowUpDown, Braces, Calendar, CheckSquare, Clock, Coins, Crosshair, FileText, Fingerprint, Hash, Link, Link2, List, ListFilter, Mail, MapPin, Paperclip, Phone, Sigma, Star, Tags, Timer, Type, User, UserCog, type LucideIcon } from 'lucide-react';
import type { FieldType } from '@/lib/contracts';

/** One icon per field type: column headers, field labels and pickers use the same glyphs. */
export const FIELD_TYPE_ICON: Record<FieldType, LucideIcon> = {
  TEXT: Type, NUMBER: Hash, NUMERIC: Hash, BOOLEAN: CheckSquare, DATE: Calendar, DATE_TIME: Clock, SELECT: ListFilter, MULTI_SELECT: Tags,
  RATING: Star, CURRENCY: Coins, ADDRESS: MapPin, EMAILS: Mail, PHONES: Phone, LINKS: Link, FULL_NAME: User, ACTOR: UserCog,
  RICH_TEXT: FileText, FILES: Paperclip, ARRAY: List, RAW_JSON: Braces, UUID: Fingerprint, RELATION: Link2, MORPH_RELATION: Link2,
  POSITION: ArrowUpDown, FORMULA: Sigma, DURATION: Timer, GEOLOCATION: Crosshair,
};

export const fieldIcon = (type: string): LucideIcon => FIELD_TYPE_ICON[type as FieldType] ?? Type;
