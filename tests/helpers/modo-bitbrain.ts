import { vi } from 'vitest';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { configMLTeste } from './fabricas-ml';

/** Liga o modo bitbrain com o Bitbrain falso no process.env (o configML() lê a cada chamada). Use vi.unstubAllEnvs() no afterEach. */
export function usarModoBitbrain(): void {
  vi.stubEnv('ML_CONECTOR', 'bitbrain');
  vi.stubEnv('BITBRAIN_URL', URL_BITBRAIN_FALSO);
  vi.stubEnv('BITBRAIN_TOKEN', TOKEN_BITBRAIN_FALSO);
  vi.stubEnv('PERMITIR_FALSOS', '1');
}

/** (extra) Além do modo bitbrain: as quatro variáveis que liberam a conexão direta com o ML (a chave é a de configMLTeste, a mesma da contaDiretaTeste). */
export function usarMLDireto(): void {
  vi.stubEnv('ML_CLIENT_ID', 'APP-TESTE');
  vi.stubEnv('ML_CLIENT_SECRET', 'SEGREDO-TESTE');
  vi.stubEnv('ML_REDIRECT_URI', 'http://localhost/api/ml/retorno');
  vi.stubEnv('CHAVE_CRIPTOGRAFIA', configMLTeste().chaveBase64);
}
