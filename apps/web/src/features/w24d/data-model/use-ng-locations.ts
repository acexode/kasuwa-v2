import { useSampleQuery } from '../sample';
import { NG_LGAS, NG_STATES } from './ng-locations.fixtures';

/** Mirrors GET /reference/ng-locations -> { data: string[] } (states), and GET /reference/ng-locations?state=Lagos -> { data: string[] } (its LGAs). */
export const useNgStates = () => useSampleQuery<string[]>(['ng-states'], () => ({ populated: NG_STATES, empty: [] }));
export const useNgLgas = (state: string) => useSampleQuery<string[]>(['ng-lgas', state], () => ({ populated: NG_LGAS[state] ?? [], empty: [] }), !!state);
