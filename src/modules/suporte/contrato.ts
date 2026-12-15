import { z } from 'zod';

/**
 * (extra, E39) Contrato das rotas de suporte do Bitbrain (docs/integracao/pedido-bitbrain-suporte.md). O Bitbrain falso
 * dos testes segue o mesmo texto: mudança aqui é mudança combinada com o Bitbrain.
 */
export const CAMINHO_SUPORTE = '/integracao/devolucoes/suporte';

export const TIPOS_SUPORTE = ['problema', 'melhoria', 'duvida'] as const;
export type TipoSuporte = (typeof TIPOS_SUPORTE)[number];
export const SITUACOES_SUPORTE = ['aberta', 'andamento', 'resolvida'] as const;
export type SituacaoSuporte = (typeof SITUACOES_SUPORTE)[number];

export const ROTULO_SITUACAO: Record<SituacaoSuporte, string> = { aberta: 'Aberto', andamento: 'Em andamento', resolvida: 'Resolvido' };
export const ROTULO_TIPO: Record<TipoSuporte, string> = { problema: 'Problema', melhoria: 'Melhoria', duvida: 'Dúvida' };

export const MOTIVOS_ERRO_SUPORTE = ['campo', 'conta_inativa', 'origem', 'nao_encontrado', 'resolvido', 'arquivo_grande', 'limite_pessoa', 'limite_token'] as const;
export type MotivoErroSuporte = (typeof MOTIVOS_ERRO_SUPORTE)[number];

/** Limites combinados (spec E39, 6.4): até 4 anexos, texto de 1 a 4000. */
export const MAXIMO_ANEXOS = 4;
export const MAXIMO_TEXTO = 4000;

export const esquemaPedidoResumo = z.object({
  id: z.number().int().positive(),
  tipo: z.enum(TIPOS_SUPORTE),
  titulo: z.string(),
  status: z.enum(SITUACOES_SUPORTE),
  referencia: z.string().nullable(),
  tela: z.string().nullable(),
  nao_lidas: z.number().int().nonnegative(),
  atualizada_em: z.string(),
});
export type PedidoResumo = z.infer<typeof esquemaPedidoResumo>;

export const esquemaAnexoSuporte = z.object({
  id: z.number().int().positive(),
  nome: z.string(),
  tipo: z.string(),
  tamanho: z.number().int().nonnegative(),
});
export type AnexoSuporte = z.infer<typeof esquemaAnexoSuporte>;

export const esquemaMensagemSuporte = z.object({
  id: z.number().int().positive(),
  autor: z.enum(['usuario', 'suporte', 'sistema']),
  texto: z.string(),
  criada_em: z.string(),
  anexos: z.array(esquemaAnexoSuporte),
});
export type MensagemSuporte = z.infer<typeof esquemaMensagemSuporte>;

export const esquemaListaPedidos = z.object({ pedidos: z.array(esquemaPedidoResumo) });
export const esquemaConversa = z.object({ pedido: esquemaPedidoResumo, mensagens: z.array(esquemaMensagemSuporte) });
export type ConversaSuporte = z.infer<typeof esquemaConversa>;
export const esquemaCriado = z.object({ pedido_id: z.number().int().positive(), mensagem: esquemaMensagemSuporte });
export const esquemaErro = z.object({ erro: z.string(), motivo: z.enum(MOTIVOS_ERRO_SUPORTE) });
