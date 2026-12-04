// (extra, E34) `npm run test:e2e:v2 [-- argumentos do playwright]`: a bateria e2e com a chave do fluxo novo ligada.
// FLUXO_DAS_NOVAS=2 chega ao servidor (webServer do playwright.config.ts), ao worker (global-setup) e às fábricas dos
// testes, como na produção depois da Parte 9. O `npm run test:e2e` continua sem a chave (o fluxo antigo, o da produção hoje).
// Script em vez de `FLUXO_DAS_NOVAS=2 playwright test` porque o npm do Windows roda os scripts no cmd.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const r = spawnSync(process.execPath, [cli, 'test', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, FLUXO_DAS_NOVAS: '2' },
});
process.exit(r.status ?? 1);
