// Single import point for the workflow contracts. Once S0 adds `export * from './workflow'` to
// packages/shared/src/index.ts, replace this with `export * from '@kasuwa/shared'`.
export * from '../../../../../packages/shared/src/workflow';
export type { Filter } from '@kasuwa/shared';
export { evaluateFilter } from '@kasuwa/shared';
