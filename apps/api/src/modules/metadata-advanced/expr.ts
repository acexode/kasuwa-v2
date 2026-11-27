// TEMPORARY SHIM: `@kasuwa/shared` does not yet re-export the expression language (S3 may not edit shared's index).
// Once the orchestrator adds `export * from './expression'` to packages/shared/src/index.ts, replace this file's
// body with `export * from '@kasuwa/shared';` (every S3 module imports expression symbols from here).
export * from '../../../../../packages/shared/src/expression/index';
