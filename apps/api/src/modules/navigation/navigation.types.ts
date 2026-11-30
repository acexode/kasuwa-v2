import { z } from 'zod';

export const NAV_ITEM_TYPES = ['VIEW', 'OBJECT', 'RECORD', 'DASHBOARD', 'LINK', 'FOLDER', 'SECTION'] as const;

export const NavItemInputSchema = z.object({
  type: z.enum(NAV_ITEM_TYPES),
  label: z.string().default(''),
  icon: z.string().nullable().optional(),
  parentId: z.string().uuid().nullable().optional(),
  // VIEW { viewId } | OBJECT { objectApiName } | RECORD { object, recordId } | DASHBOARD { dashboardId } | LINK { url }
  target: z.record(z.string(), z.unknown()).default({}),
  position: z.number().optional(),
  scope: z.enum(['tenant', 'member']).default('member'),
});
export type NavItemInput = z.infer<typeof NavItemInputSchema>;

export type NavItem = {
  id: string; memberId: string | null; parentId: string | null; type: (typeof NAV_ITEM_TYPES)[number];
  label: string; icon: string | null; target: Record<string, unknown>; position: number;
};
export type NavNode = NavItem & { children: NavNode[] };
