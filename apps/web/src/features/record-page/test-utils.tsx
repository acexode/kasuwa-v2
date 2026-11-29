import type { ReactElement } from 'react';
import { messages, renderApp } from '@/test/render';
import actions from '../../../messages/en/actions.json';
import ai from '../../../messages/en/ai.json';
import blueprint from '../../../messages/en/blueprint.json';
import contact360 from '../../../messages/en/contact360.json';
import dashboards from '../../../messages/en/dashboards.json';
import filter from '../../../messages/en/filter.json';
import recordPage from '../../../messages/en/recordPage.json';
import views from '../../../messages/en/views.json';
import workflows from '../../../messages/en/workflows.json';

/** `renderApp` plus the S4 message catalog (the shared helper only knows the shell namespaces). */
export function renderS4(ui: ReactElement) {
  return renderApp(ui, { msgs: { ...messages, contact360, actions, recordPage, ai, blueprint, dashboards, filter, views, workflows } });
}

export const objectMeta = {
  id: 'obj-company',
  apiName: 'company',
  labelSingular: 'Company',
  labelPlural: 'Companies',
  icon: 'building',
  isSystem: true,
  isCustom: false,
  isActive: true,
  labelIdentifierField: 'name',
  fields: [
    { id: 'f-name', objectId: 'obj-company', apiName: 'name', label: 'Name', type: 'TEXT', isSystem: false, isCustom: false, isNullable: false, isActive: true, position: 1 },
    { id: 'f-emp', objectId: 'obj-company', apiName: 'employees', label: 'Employees', type: 'NUMBER', isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 2 },
    { id: 'f-stage', objectId: 'obj-company', apiName: 'tier', label: 'Tier', type: 'SELECT', isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 3,
      options: [{ value: 'GOLD', label: 'Gold' }, { value: 'SILVER', label: 'Silver' }] },
    { id: 'f-created', objectId: 'obj-company', apiName: 'createdAt', label: 'Created at', type: 'DATE_TIME', isSystem: true, isCustom: false, isNullable: false, isActive: true, position: 4 },
  ],
} as const;

export const defaultLayout = {
  id: 'layout-1',
  name: 'Company page',
  type: 'RECORD_PAGE',
  objectId: 'obj-company',
  recordTypeId: null,
  roleIds: [],
  programmeIds: [],
  isDefault: true,
  tabs: [
    { id: 't-home', title: 'Home', layoutMode: 'vertical', position: 0, widgets: [
      { id: 'w-fields', type: 'FIELDS', title: 'Fields', config: {}, grid: { x: 0, y: 0, w: 12, h: 6 }, position: 0 },
      { id: 'w-gold', type: 'RICH_TEXT', title: 'Gold only', config: {}, grid: { x: 0, y: 6, w: 12, h: 2 }, position: 1, conditionalDisplay: { tier: { eq: 'GOLD' } } },
    ] },
    { id: 't-notes', title: 'Notes', layoutMode: 'vertical', position: 1, widgets: [
      { id: 'w-notes', type: 'NOTES', title: 'Notes', config: {}, grid: { x: 0, y: 0, w: 12, h: 6 }, position: 0 },
    ] },
  ],
} as const;
