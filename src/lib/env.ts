import { z } from 'zod';

/** "CHAVE=" vazio no .env vale como ausente: assim o padrão é usado. */
function vazioComoAusente(valor: unknown): unknown {
  return typeof valor === 'string' && valor.trim() === '' ? undefined : valor;
}
const opcional = () => z.preprocess(vazioComoAusente, z.string().optional());
const comPadrao = (padrao: string) => z.preprocess(vazioComoAusente, z.string().default(padrao));
function lista<const T extends readonly [string, ...string[]]>(valores: T, padrao: T[number]) {
  return z.preprocess(vazioComoAusente, z.enum(valores).default(padrao));
}

/** Só para desenvolvimento e testes. Em produção, SEGREDO_LINKS é obrigatório. */
export const SEGREDO_LINKS_DESENVOLVIMENTO = 'segredo-de-desenvolvimento-nao-usar-em-producao';

/** Só para testes (contrato §10, E1; plano Bitbrain D3): o Bitbrain falso. Esta URL só vale com PERMITIR_FALSOS=1. */
export const URL_BITBRAIN_FALSO = 'http://bitbrain-falso.invalid';
/** Token que o Bitbrain falso aceita. Não é segredo: só serve para o falso. */
export const TOKEN_BITBRAIN_FALSO = 'token-do-bitbrain-falso-so-para-testes';

/** Todas as variáveis das Fases 2 a 4 (contrato §3). Variável nova só por emenda ao contrato. */
const esquema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatório'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Porta do servidor do e2e (só no PC de desenvolvimento). Não libera os falsos: isso é o PERMITIR_FALSOS. */
  PORTA_E2E: z.preprocess(vazioComoAusente, z.coerce.number().int().positive().optional()),
  /** "1" libera ML_CONECTOR/EMISSOR_NFE "falso" num build de produção. Só o e2e define (AMBIENTE_E2E); nunca no .env nem na VPS. */
  PERMITIR_FALSOS: lista(['0', '1'] as const, '0'),
  // Mídia (Fase 2)
  ARMAZENAMENTO: lista(['disco', 's3'] as const, 'disco'),
  MIDIA_DIR: comPadrao('.dados/midia'),
  MIDIA_TMP_DIR: comPadrao('.dados/tmp'),
  SEGREDO_LINKS: opcional(),
  S3_ENDPOINT: opcional(),
  S3_REGIAO: opcional(),
  S3_BUCKET: opcional(),
  S3_CHAVE_ID: opcional(),
  S3_CHAVE_SECRETA: opcional(),
  FFMPEG_PATH: comPadrao('ffmpeg'),
  FFPROBE_PATH: comPadrao('ffprobe'),
  // Mercado Livre (Fase 3)
  ML_CONECTOR: lista(['api', 'bitbrain', 'falso'] as const, 'api'),
  ML_CLIENT_ID: opcional(),
  ML_CLIENT_SECRET: opcional(),
  ML_REDIRECT_URI: opcional(),
  ML_USAR_PKCE: lista(['true', 'false'] as const, 'false'),
  CHAVE_CRIPTOGRAFIA: opcional(),
  // (segurança) Segredo do webhook público /api/ml/notificacoes. Vazio/ausente = como antes (só filtro por application_id).
  // Com valor, a URL cadastrada no ML precisa ser …/api/ml/notificacoes?k=<segredo> e o resto é recusado (404).
  ML_NOTIFICACOES_SEGREDO: opcional(),
  // Bitbrain (integração de 18/11): só com ML_CONECTOR=bitbrain. O token é o DEVOLUCOES_TOKEN do Bitbrain.
  BITBRAIN_URL: opcional(),
  BITBRAIN_TOKEN: opcional(),
  // (extra) Entrada pelo Bitbrain: sem BITBRAIN_PASSE_SEGREDO, nada muda. Valem para qualquer ML_CONECTOR.
  BITBRAIN_PASSE_SEGREDO: opcional(),
  BITBRAIN_ENTRADA_URL: opcional(),
  // (extra, fase 2) "1" = a única entrada é pelo Bitbrain (só vale com a entrada ligada e o endereço preenchido). "0", vazio ou ausente = como antes. Outro valor recusa, citando o nome.
  LOGIN_SO_PELO_BITBRAIN: lista(['0', '1'] as const, '0'),
  // (extra, E39) "1" liga o Suporte do sistema pelo Bitbrain (exige BITBRAIN_URL e BITBRAIN_TOKEN). "0", vazio ou ausente = como antes.
  SUPORTE_BITBRAIN: lista(['0', '1'] as const, '0'),
  // Focus NFe (Fase 4)
  EMISSOR_NFE: lista(['focus', 'falso'] as const, 'focus'),
  FOCUS_TOKEN_HOMOLOGACAO: opcional(),
  FOCUS_TOKEN_PRODUCAO: opcional(),
});

type EnvLido = z.infer<typeof esquema>;
export type Env = Omit<EnvLido, 'SEGREDO_LINKS'> & { SEGREDO_LINKS: string };

const VARIAVEIS_S3 = ['S3_ENDPOINT', 'S3_REGIAO', 'S3_BUCKET', 'S3_CHAVE_ID', 'S3_CHAVE_SECRETA'] as const;

function protocoloDe(url: string): string {
  try {
    return new URL(url).protocol;
  } catch {
    return '';
  }
}

/** As mensagens nunca trazem o valor das variáveis (o token é segredo). */
function problemasBitbrain(e: EnvLido): string[] {
  const erros: string[] = [];
  const url = e.BITBRAIN_URL;
  if (!url) erros.push('BITBRAIN_URL: obrigatório com ML_CONECTOR=bitbrain');
  else if (url === URL_BITBRAIN_FALSO) {
    if (e.PERMITIR_FALSOS !== '1') erros.push('BITBRAIN_URL: o Bitbrain falso só vale com PERMITIR_FALSOS=1 (testes)');
  } else {
    const protocolo = protocoloDe(url);
    if (protocolo !== 'https:' && protocolo !== 'http:') erros.push('BITBRAIN_URL: precisa ser um endereço http(s) válido');
    else if (e.NODE_ENV === 'production' && protocolo !== 'https:') erros.push('BITBRAIN_URL: em produção precisa começar com https://');
  }
  if (!e.BITBRAIN_TOKEN) erros.push('BITBRAIN_TOKEN: obrigatório com ML_CONECTOR=bitbrain');
  return erros;
}

/** (extra) Entrada pelo Bitbrain. As mensagens nunca trazem o valor (o segredo assina os passes). */
function problemasEntradaBitbrain(e: EnvLido): string[] {
  const erros: string[] = [];
  if (e.BITBRAIN_PASSE_SEGREDO && e.BITBRAIN_PASSE_SEGREDO.trim().length < 32) {
    erros.push('BITBRAIN_PASSE_SEGREDO: precisa ter 32 caracteres ou mais (gere com: openssl rand -hex 32)');
  }
  const url = e.BITBRAIN_ENTRADA_URL;
  if (url) {
    const protocolo = protocoloDe(url);
    if (protocolo !== 'https:' && protocolo !== 'http:') erros.push('BITBRAIN_ENTRADA_URL: precisa ser um endereço http(s) válido');
    else if (e.NODE_ENV === 'production' && protocolo !== 'https:') erros.push('BITBRAIN_ENTRADA_URL: em produção precisa começar com https://');
  }
  return erros;
}

function problemas(e: EnvLido): string[] {
  const erros: string[] = [];
  if (e.NODE_ENV === 'production') {
    // Contrato §10, E1: a liberação dos falsos é explícita (só o e2e define PERMITIR_FALSOS=1).
    if (e.PERMITIR_FALSOS !== '1') {
      if (e.ML_CONECTOR === 'falso') erros.push('ML_CONECTOR: "falso" não é aceito em produção');
      if (e.EMISSOR_NFE === 'falso') erros.push('EMISSOR_NFE: "falso" não é aceito em produção');
    }
    if (!e.SEGREDO_LINKS || e.SEGREDO_LINKS.length < 32) {
      erros.push('SEGREDO_LINKS: obrigatório em produção, com 32 caracteres ou mais (gere com: openssl rand -hex 32)');
    }
  }
  if (e.ARMAZENAMENTO === 's3') {
    for (const nome of VARIAVEIS_S3) if (!e[nome]) erros.push(`${nome}: obrigatório com ARMAZENAMENTO=s3`);
  }
  if (e.CHAVE_CRIPTOGRAFIA && Buffer.from(e.CHAVE_CRIPTOGRAFIA, 'base64').length !== 32) {
    erros.push('CHAVE_CRIPTOGRAFIA: precisa ter 32 bytes em base64 (gere com: openssl rand -base64 32)');
  }
  if (e.ML_NOTIFICACOES_SEGREDO && e.ML_NOTIFICACOES_SEGREDO.trim().length < 16) {
    erros.push('ML_NOTIFICACOES_SEGREDO: precisa ter 16 caracteres ou mais (gere com: openssl rand -hex 16)');
  }
  if (e.ML_CONECTOR === 'bitbrain') erros.push(...problemasBitbrain(e));
  // (extra, E39) O suporte usa a mesma URL e o mesmo token; com o conector bitbrain, a URL já foi conferida acima.
  if (e.SUPORTE_BITBRAIN === '1') {
    if (!e.BITBRAIN_URL || !e.BITBRAIN_TOKEN) erros.push('SUPORTE_BITBRAIN: precisa de BITBRAIN_URL e BITBRAIN_TOKEN');
    else if (e.ML_CONECTOR !== 'bitbrain') erros.push(...problemasBitbrain(e));
  }
  erros.push(...problemasEntradaBitbrain(e));
  return erros;
}

export function lerEnv(fonte: Record<string, string | undefined> = process.env): Env {
  const resultado = esquema.safeParse(fonte);
  if (!resultado.success) {
    const detalhes = resultado.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`).join('; ');
    throw new Error(`Variáveis de ambiente inválidas: ${detalhes}`);
  }
  const erros = problemas(resultado.data);
  if (erros.length > 0) throw new Error(`Variáveis de ambiente inválidas: ${erros.join('; ')}`);
  return { ...resultado.data, SEGREDO_LINKS: resultado.data.SEGREDO_LINKS ?? SEGREDO_LINKS_DESENVOLVIMENTO };
}
