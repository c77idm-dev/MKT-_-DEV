import { eq } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, itensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDevolucao, type DadosNovaDevolucao, type DevolucaoCriada } from '@/modules/devolucoes/criar';
import { empresaPadraoTeste, type EstadoV2 } from '../helpers/fabricas';

let contador = 0;

/**
 * (E34, Frente E) Cópia de `criarDevolucaoV2` (tests/helpers/fabricas.ts, Frente 0, congelado) COM `fluxo_versao = 2`.
 * A da Frente 0 não grava o fluxo: depois do interruptor `FLUXO_DAS_NOVAS = 1` (dcabc07) a devolução nasce v1 e o CHECK
 * `devolucoes_fluxo_estados_v2` recusa os status novos. Pedido ao integrador: acrescentar `fluxoVersao: 2` no update da
 * fábrica da Frente 0 e apagar esta cópia (as chamadas trocam só o import).
 */
export async function criarDevolucaoV2(
  db: DbOuTx,
  p: {
    status: EstadoV2;
    empresaId?: string;
    criador: UsuarioSessao;
    operador?: UsuarioSessao;
    gestor?: UsuarioSessao;
    dados?: Partial<DadosNovaDevolucao>;
    destino?: 'BOM' | 'PROBLEMA';
  },
): Promise<DevolucaoCriada & { itemIds: string[] }> {
  const empresaId = p.empresaId ?? (await empresaPadraoTeste(db));
  contador += 1;
  const marca = Date.now().toString(36).toUpperCase();
  const criada = await criarDevolucao(
    db,
    {
      canal: 'SHOPEE',
      pedido: `PED-V2E-${contador}-${marca}`,
      reclamacaoId: null,
      rastreio: `V2E${contador}X${marca}`,
      transportadora: 'Correios',
      motivoCliente: null,
      postadaEm: null,
      itens: [{ sku: 'SKU-TESTE', quantidade: 1 }],
      ...p.dados,
    },
    { origem: 'MANUAL', usuario: p.criador, empresaId },
  );
  const agora = new Date();
  const op = p.operador?.id ?? null;
  const ge = p.gestor?.id ?? null;
  const ordem: EstadoV2[] = ['PENDENTE_CHEGADA', 'AGUARDANDO_CONFERENCIA', 'EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'AGUARDANDO_NF'];
  const alcancou = (e: EstadoV2) => ordem.indexOf(p.status) >= ordem.indexOf(e);
  const destino = p.destino ?? 'BOM';
  await db
    .update(devolucoes)
    .set({
      fluxoVersao: 2,
      status: p.status,
      ...(alcancou('AGUARDANDO_CONFERENCIA') ? { recebidaEm: agora, recebidaPor: op } : {}),
      ...(alcancou('EM_CONFERENCIA') ? { conferenteId: op, conferenciaIniciadaEm: agora } : {}),
      ...(alcancou('AGUARDANDO_ANALISE') ? { enviadaAnaliseEm: agora, enviadaAnalisePor: op, dadosVersao: 1 } : {}),
      ...(alcancou('AGUARDANDO_GUARDAR') ? { analisadaEm: agora, analisadaPor: ge, decisaoVersao: 1 } : {}),
      ...(alcancou('AGUARDANDO_NF') ? { guardadaEm: agora, guardadaPor: op, conferidaEm: agora } : {}),
    })
    .where(eq(devolucoes.id, criada.id));
  const itens = await db.select({ id: itensDevolucao.id }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, criada.id));
  if (alcancou('AGUARDANDO_GUARDAR')) {
    await db
      .update(itensDevolucao)
      .set({
        destino,
        motivo: destino === 'PROBLEMA' ? 'AVARIADO' : null,
        ...(alcancou('AGUARDANDO_NF') ? { status: 'AGUARDANDO_NF' as const } : {}),
      })
      .where(eq(itensDevolucao.devolucaoId, criada.id));
  }
  return { ...criada, itemIds: itens.map((i) => i.id) };
}
