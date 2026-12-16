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
/**
 * O nginx da VPS aceita 6 MB por pedido (client_max_body_size 6m), contando o texto e os separadores do formulário. As
 * fotos juntas ficam 64 KB abaixo disso (4000 caracteres ocupam até 16 KB). O servidor e as telas conferem o mesmo número.
 */
export const LIMITE_FOTOS_JUNTAS_BYTES = 6 * 1024 * 1024 - 64 * 1024;
export const MENSAGEM_FOTOS_GRANDES = 'As fotos passam de 6 MB juntas. Mande menos fotos.';
/** Os tipos de foto aceitos (spec E39, 6.4). O servidor confere pelo conteúdo; a tela, pelo tipo do arquivo. */
export const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MENSAGEM_TIPO_FOTO = 'Só fotos JPEG, PNG ou WebP.';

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

/** O id do anexo no Bitbrain: texto com 32 caracteres hex (a chave do Suporte; Bitbrain `baf663f`). */
export const ID_ANEXO = /^[0-9a-f]{32}$/;

export const esquemaAnexoSuporte = z.object({
  id: z.string().regex(ID_ANEXO),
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
