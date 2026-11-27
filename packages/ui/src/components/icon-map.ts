import {
  Activity, AlarmClock, Archive, AtSign, BarChart3, Bell, Bookmark, Briefcase, Building2, Calendar, Camera, CheckSquare, Clipboard,
  Clock, Cloud, Coins, Contact, CreditCard, Database, File, FileText, Filter, Flag, Folder, Gift, Globe, Handshake, Heart, HelpCircle,
  Home, Inbox, Key, Layers, LayoutDashboard, LifeBuoy, Link, List, Lock, Mail, Map, MapPin, Megaphone, MessageSquare, Package, Paperclip,
  Phone, PieChart, Puzzle, Receipt, Rocket, Search, Settings, Shield, ShoppingCart, Star, StickyNote, Store, Tag, Target, Ticket, Truck,
  User, Users, Wallet, Wrench, Zap, Workflow, type LucideIcon,
} from 'lucide-react';

/** Curated icon set addressable by name (object/nav icons in metadata are stored as these names). */
export const ICON_MAP: Record<string, LucideIcon> = {
  activity: Activity, alarm: AlarmClock, archive: Archive, 'at-sign': AtSign, chart: BarChart3, bell: Bell, bookmark: Bookmark,
  briefcase: Briefcase, building: Building2, calendar: Calendar, camera: Camera, 'check-square': CheckSquare, clipboard: Clipboard,
  clock: Clock, cloud: Cloud, coins: Coins, contact: Contact, 'credit-card': CreditCard, database: Database, file: File,
  'file-text': FileText, filter: Filter, flag: Flag, folder: Folder, gift: Gift, globe: Globe, handshake: Handshake, heart: Heart,
  help: HelpCircle, home: Home, inbox: Inbox, key: Key, layers: Layers, dashboard: LayoutDashboard, lifebuoy: LifeBuoy, link: Link,
  list: List, lock: Lock, mail: Mail, map: Map, 'map-pin': MapPin, megaphone: Megaphone, message: MessageSquare, package: Package,
  paperclip: Paperclip, phone: Phone, 'pie-chart': PieChart, puzzle: Puzzle, receipt: Receipt, rocket: Rocket, search: Search,
  settings: Settings, shield: Shield, cart: ShoppingCart, star: Star, note: StickyNote, store: Store, tag: Tag, target: Target,
  ticket: Ticket, truck: Truck, user: User, users: Users, wallet: Wallet, wrench: Wrench, zap: Zap, workflow: Workflow,
};

/** Unknown names fall back to a generic icon, so bad metadata never crashes the UI. */
export const getIcon = (name?: string | null): LucideIcon => (name && ICON_MAP[name]) || File;
