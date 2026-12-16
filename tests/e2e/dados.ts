import { existsSync } from 'node:fs';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '../../src/lib/env';

// O playwright.config.ts importa este arquivo antes de carregar o .env, então o .env é lido aqui.
if (existsSync('.env')) process.loadEnvFile('.env');

export const PORTA_E2E = Number(process.env.PORTA_E2E || 3100);
export const URL_E2E = `http://localhost:${PORTA_E2E}`;

export const USUARIOS_E2E = {
  gestor: { nome: 'Gestora Teste', email: 'gestor@teste.local', senha: 'senha-gestor-123', perfil: 'GESTOR' as const },
  operador: { nome: 'Operador Teste', email: 'operador@teste.local', senha: 'senha-operador-123', perfil: 'OPERADOR' as const },
  fiscal: { nome: 'Fiscal Teste', email: 'fiscal@teste.local', senha: 'senha-fiscal-123', perfil: 'FISCAL' as const },
};

/**
 * Ambiente do servidor e do worker do e2e: mídia no disco local (.dados-e2e), links assinados e os falsos.
 * PERMITIR_FALSOS=1 é o que deixa o build de produção do e2e (`next start`) aceitar os falsos (contrato §10, E1).
 * É o ÚNICO lugar que define essa variável.
 */
export const AMBIENTE_E2E = {
  ARMAZENAMENTO: 'disco',
  MIDIA_DIR: '.dados-e2e/midia',
  MIDIA_TMP_DIR: '.dados-e2e/tmp',
  SEGREDO_LINKS: 'segredo-dos-testes-ponta-a-ponta-com-mais-de-32-caracteres',
  ML_CONECTOR: 'falso',
  EMISSOR_NFE: 'falso',
  PERMITIR_FALSOS: '1',
} as const;

/** (extra) Segredo do passe do Bitbrain, só dos testes (o spec assina os passes com ele; não há Bitbrain no ar). */
export const SEGREDO_PASSE_E2E = 'segredo-do-passe-bitbrain-dos-testes-e2e-0123456789';
export const URL_ENTRADA_BITBRAIN_E2E = 'https://app.bitbrain.com.br/devolucoes/entrar';

export type ModoE2E = 'falso' | 'bitbrain' | 'so-bitbrain';

/** O ambiente do servidor e do worker do e2e. No modo bitbrain, o ML chega pelo Bitbrain falso (D3, só com PERMITIR_FALSOS=1). */
export function ambienteE2E(modo: ModoE2E = 'falso'): Record<string, string> {
  if (modo === 'falso') return { ...AMBIENTE_E2E };
  const bitbrain = {
    ...AMBIENTE_E2E,
    ML_CONECTOR: 'bitbrain',
    BITBRAIN_URL: URL_BITBRAIN_FALSO,
    BITBRAIN_TOKEN: TOKEN_BITBRAIN_FALSO,
    // (extra) Conexão direta por conta: as quatro variáveis que liberam "Conectar direto no ML" (valores só do e2e, com o ML falso).
    ML_CLIENT_ID: 'app-falso-e2e',
    ML_CLIENT_SECRET: 'segredo-falso-e2e',
    ML_REDIRECT_URI: `${URL_E2E}/api/ml/retorno`,
    CHAVE_CRIPTOGRAFIA: Buffer.alloc(32, 7).toString('base64'),
    // (extra) Entrada pelo Bitbrain: liga /entrar, o emblema do login e o link do menu.
    BITBRAIN_PASSE_SEGREDO: SEGREDO_PASSE_E2E,
    BITBRAIN_ENTRADA_URL: URL_ENTRADA_BITBRAIN_E2E,
    // (extra, E39) Suporte pelo Bitbrain: o falso responde às rotas de suporte em memória.
    SUPORTE_BITBRAIN: '1',
  };
  // (extra, fase 2) A chave é do servidor inteiro e os specs do modo bitbrain entram por senha: ela só liga neste terceiro modo.
  return modo === 'so-bitbrain' ? { ...bitbrain, LOGIN_SO_PELO_BITBRAIN: '1' } : bitbrain;
}
