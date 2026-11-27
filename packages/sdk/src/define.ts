import type { AppManifestInput, LogicFunctionTrigger, ManifestFrontComponent } from '@kasuwa/shared/app-manifest';
import type { FunctionEvent, LogicFunctionContext } from './runtime';

type Item<K extends keyof AppManifestInput> = NonNullable<AppManifestInput[K]> extends (infer T)[] ? T : NonNullable<AppManifestInput[K]>;

/** Helpers return plain objects (defaults are applied by the manifest parser) so they stay trivially serialisable. */
export const defineObject = (o: Item<'objects'>) => o;
export const defineField = (f: NonNullable<Item<'objects'>['fields']>[number]) => f;
/** Adds a field to an object this app does not own. `universalId` is the extension's id; the inner field keeps its own. */
export const defineFieldExtension = (e: Item<'fieldExtensions'>) => e;
export const defineView = (v: Item<'views'>) => v;
export const definePageLayout = (l: Item<'pageLayouts'>) => l;
export const defineNavigationItem = (n: Item<'navigationItems'>) => n;
export const defineCommandItem = (c: Item<'commandItems'>) => c;
export const defineRole = (r: NonNullable<AppManifestInput['role']>) => r;
export const defineVariable = (v: Item<'variables'>) => v;

export type LogicFunctionHandler<E = unknown, R = unknown> = (event: FunctionEvent<E>, ctx: LogicFunctionContext) => R | Promise<R>;

export type LogicFunctionDefinition = {
  universalId: string;
  name: string;
  description?: string;
  timeoutMs?: number;
  memoryMb?: number;
  networkAllowlist?: string[];
  triggers?: LogicFunctionTrigger[];
  handler: LogicFunctionHandler;
};

export type DefinedLogicFunction = LogicFunctionDefinition & { readonly __kind: 'logicFunction' };

export function defineLogicFunction(def: LogicFunctionDefinition): DefinedLogicFunction {
  return { ...def, __kind: 'logicFunction' };
}

/** A front component's render function runs in the sandboxed worker; see the `@kasuwa/sdk/ui` helpers. */
export type FrontComponentDefinition = Omit<ManifestFrontComponent, 'code' | 'source' | 'slots'> & {
  slots?: ManifestFrontComponent['slots'];
  render: (props: Record<string, unknown>, api: FrontComponentApi) => unknown;
};
export type DefinedFrontComponent = FrontComponentDefinition & { readonly __kind: 'frontComponent' };

export type FrontComponentApi = {
  /** Calls a platform API path as the viewing user (host-mediated; only /records and the app's own routes). */
  records: LogicFunctionContext['records'];
  navigate(path: string): void;
  toast(message: string): void;
  rerender(): void;
};

export function defineFrontComponent(def: FrontComponentDefinition): DefinedFrontComponent {
  return { ...def, __kind: 'frontComponent' };
}

export type AppDefinition = Omit<AppManifestInput, 'logicFunctions' | 'frontComponents' | 'role'> & {
  logicFunctions?: DefinedLogicFunction[];
  frontComponents?: DefinedFrontComponent[];
  role?: Parameters<typeof defineRole>[0];
};

/** The built app: the manifest-shaped definition plus the handlers the build step bundles. */
export type DefinedApp = AppDefinition & { readonly __kind: 'app' };

export function defineApp(def: AppDefinition): DefinedApp {
  return { ...def, __kind: 'app' };
}

/** Strips handlers/render functions so the result is a pure manifest (without bundled code). */
export function toManifestInput(app: DefinedApp): AppManifestInput {
  const { logicFunctions, frontComponents, __kind: _k, ...rest } = app;
  return {
    ...rest,
    logicFunctions: (logicFunctions ?? []).map(({ handler: _h, __kind: _fk, ...fn }) => fn),
    frontComponents: (frontComponents ?? []).map(({ render: _r, __kind: _fk, ...fc }) => fc),
  } as AppManifestInput;
}

export function isDefinedApp(v: unknown): v is DefinedApp {
  return typeof v === 'object' && v !== null && (v as { __kind?: string }).__kind === 'app';
}
