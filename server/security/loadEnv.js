// Importé en tout premier par server.js et simulator.js : les modules
// suivants (db.js, secrets...) voient ainsi les valeurs de server/.env.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from './env.js';

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnvFile(process.env.ENV_FILE || path.join(here, '..', '.env'));
