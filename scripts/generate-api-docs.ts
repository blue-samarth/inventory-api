import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderEndpointTable } from '../src/docs/endpointTable';

writeFileSync(join(__dirname, '..', 'docs', 'api-endpoints.md'), renderEndpointTable());
console.log('docs/api-endpoints.md written');
