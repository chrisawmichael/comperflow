import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@mechris3/glassbox';

// glassbox resolves the journeys glob against the working directory, and `npm run e2e:*`
// runs from the repo root, so the glob is anchored to this file instead.
const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  journeys: join(here, 'journeys', '**', '*.journey.ts').replaceAll('\\', '/'),
});
