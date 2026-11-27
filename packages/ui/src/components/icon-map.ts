import {
  AlarmClock, AtSign, Bookmark, Camera, Clipboard, Cloud, Contact, Database, Flag, Folder, Gift, Heart, Key, Layers,
  LayoutDashboard, Map, Puzzle, Rocket, Shield, ShoppingCart, Tag, Wrench,
} from 'lucide-react';
import { KASUWA_ICONS, type IconComponent } from '../icons';

const K = KASUWA_ICONS;

/**
 * Curated icon set addressable by name (object/nav icons in metadata are stored as these names).
 * Every design icon is addressable by its own name. The legacy names below keep working and point at the design drawing
 * that means the same thing. Names with no drawing in the designs yet stay on lucide (marked below).
 */
export const ICON_MAP: Record<string, IconComponent> = {
  ...K,
  // legacy names -> design icons
  activity: K.realtime, archive: K.archive, chart: K['bar-chart'], bell: K.notifications, briefcase: K.briefcase, building: K.accounts,
  calendar: K.calendar, 'check-square': K['add-task'], clock: K.clock, coins: K.currency, 'credit-card': K.card, file: K.file,
  'file-text': K['file-text'], filter: K.filter, globe: K.webchat, help: K.help, home: K.home, inbox: K['my-work'], link: K.link,
  list: K.list, lock: K.lock, mail: K.email, 'map-pin': K.territories, megaphone: K.broadcasts, message: K.sms, package: K.catalogue,
  paperclip: K.attach, phone: K.call, 'pie-chart': K.segments, receipt: K.invoices, search: K.search, settings: K.settings, star: K.star,
  note: K['log-activity'], store: K.store, ticket: K.tickets, user: K.contacts, users: K.contacts, zap: K.trigger, workflow: K.workflows,
  // object metadata also stores lucide-style kebab names; the Contact object is stored as 'user' and shows the design's Contacts drawing
  'sticky-note': K['log-activity'], 'message-square': K.sms, 'message-circle': K.conversations, 'user-plus': K.leads, target: K.opportunities,
  'phone-off': K['end-call'], pencil: K.edit, 'list-ordered': K['numbered-list'], 'life-buoy': K.tickets, 'git-branch': K.automation,
  'calendar-days': K.calendar, 'book-open': K['knowledge-base'], 'arrow-right-left': K.transfer, 'alert-triangle': K.warning,
  swords: K.competitors, 'pen-tool': K['e-signature'], 'file-check': K['deal-registration'], wallet: K['mdf-requests'], handshake: K.partners,
  truck: K['purchase-orders'], repeat: K.subscriptions, 'clipboard-list': K['sales-orders'],
  undo: K['rotate-ccw'], smile: K.emoji, columns: K.table, lifebuoy: K.tickets, banknote: K['record-payment'], 'file-spreadsheet': K.invoices,
  // no design counterpart yet: lucide
  alarm: AlarmClock, 'at-sign': AtSign, bookmark: Bookmark, camera: Camera, clipboard: Clipboard, cloud: Cloud, contact: Contact,
  database: Database, flag: Flag, folder: Folder, gift: Gift, heart: Heart, key: Key, layers: Layers,
  dashboard: LayoutDashboard, map: Map, puzzle: Puzzle, rocket: Rocket, shield: Shield, cart: ShoppingCart, tag: Tag,
  wrench: Wrench,
};

/** Unknown names fall back to a generic icon, so bad metadata never crashes the UI. */
export const getIcon = (name?: string | null): IconComponent => (name && ICON_MAP[name]) || K.file;
