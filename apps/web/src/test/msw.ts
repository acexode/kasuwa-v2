import { setupServer } from 'msw/node';

/** Shared MSW server. Register per-test handlers with `server.use(http.post('/api/v1/...', ...))`. */
export const server = setupServer();
