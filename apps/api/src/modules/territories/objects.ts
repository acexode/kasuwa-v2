import { registerStandardObject } from '../../core/metadata/standard-objects';

registerStandardObject({
  apiName: 'territoryModel', labelSingular: 'Territory model', labelPlural: 'Territory models', icon: 'map', tableName: 'territory_model',
  labelIdentifierField: 'name', programmeScoped: true,
  fields: [
    { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'description', label: 'Description', type: 'TEXT' },
    {
      apiName: 'status', label: 'Status', type: 'SELECT', isNullable: false, defaultValue: 'PLANNING',
      options: [
        { value: 'PLANNING', label: 'Planning', color: 'gray', position: 0 },
        { value: 'ACTIVE', label: 'Active', color: 'green', position: 1 },
        { value: 'ARCHIVED', label: 'Archived', color: 'orange', position: 2 },
      ],
    },
    { apiName: 'activatedAt', label: 'Activated at', type: 'DATE_TIME' },
  ],
});

registerStandardObject({
  apiName: 'territory', labelSingular: 'Territory', labelPlural: 'Territories', icon: 'map-pin', tableName: 'territory',
  labelIdentifierField: 'name', programmeScoped: true,
  fields: [
    { apiName: 'name', label: 'Name', type: 'TEXT', isNullable: false, defaultValue: '' },
    { apiName: 'description', label: 'Description', type: 'TEXT' },
    { apiName: 'modelId', label: 'Model', type: 'RELATION', isNullable: false, relation: { kind: 'MANY_TO_ONE', targetObject: 'territoryModel', onDelete: 'RESTRICT' } },
    { apiName: 'parentId', label: 'Parent territory', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'territory' } },
    { apiName: 'criteria', label: 'Assignment rules', type: 'RAW_JSON', description: 'Filter on account fields (country, state, industry, size).' },
  ],
});
