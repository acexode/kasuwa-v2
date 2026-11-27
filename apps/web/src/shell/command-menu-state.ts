import { createStore } from './registry/store';

const open = createStore(false);
export const useCommandMenuOpen = () => open.use();
export const setCommandMenuOpen = (v: boolean) => open.set(v);
/** Open the palette from anywhere (e.g. the sidebar search entry). */
export const openCommandMenu = () => open.set(true);
export const toggleCommandMenu = () => open.set((v) => !v);

const help = createStore(false);
export const useHelpOpen = () => help.use();
export const setHelpOpen = (v: boolean) => help.set(v);
