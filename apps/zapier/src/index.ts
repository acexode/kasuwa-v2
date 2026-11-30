import { app } from './app';

// Zapier loads the integration with require(); it needs the app object itself, not a module namespace.
export = app;
