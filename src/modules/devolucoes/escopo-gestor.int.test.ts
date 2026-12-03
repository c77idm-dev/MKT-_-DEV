import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { devolucoes, itensDevolucao, itensRetiradaFull, reclamacoesMl } from '@/db/schema';
import { carregarAlertas } from '@/modules/acabamento/alertas';
import { contarSemFornecedor } from '@/modules/acabamento/alertas-devolucoes';
import { contarApagadas } from '@/modules/apagadas/consultas';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { Escopo } from '@/modules/empresas/tipos';
import { registrarEvento } from '@/modules/historico/eventos';
import { contarContestacoes, obterContestacao } from '@/modules/mercado-livre/contestacoes';
import { contarRespostasParaDarNoML } from '@/modules/mercado-livre/respostas-manuais';
import { obterRetirada } from '@/modules/retiradas/consultas';
import { resumirVoltaAoArmazem } from '@/modules/volta-armazem/consulta';
import { escopoTeste } from '../../../tests/apoio-e34e/escopo';
import { criarDevolucaoV2 } from '../../../tests/apoio-e34e/fabricas-v2';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarContestacaoTeste, criarNotaRejeitadaTeste } from '../../../tests/helpers/fabricas-acabamento';
import { criarRetiradaTeste } from '../../../tests/helpers/fabricas-retiradas';
import { obterDadosCorrecao } from './correcoes-tela';
import { obterDetalheDoUsuario } from './detalhe';
import { FUNCOES_ESCOPADAS_FRENTE_E } from './escopo-gestor.manifesto';
import { contarEstoque } from './quadro';
import { contarAfetamReputacao } from './reputacao';

/**
 * (E34, Frente E; contrato §3.3 e §11) Teste de vazamento das consultas do Gestor, com DADOS ESPELHADOS nas duas empresas:
 * cada função da lista da Frente E, com o escopo de A e o de B, enxerga só os registros da própria empresa e nunca vê
 * nada. As contagens dão 1 em cada empresa (2 no total). O acesso por id de outra empresa responde "não encontrada".
 */
const { db, sql } = criarDbTeste();
const AGORA = new Date();
const horas = (n: number) => new Date(AGORA.getTime() + n * 3600_000);

type Espelho = { escopo: Escopo; ids: Set<string>; codigoDev: string; codigoRetirada: string; contestacaoId: string; devolucaoId: string };
let A: Espelho;
let B: Espelho;
let gestor: UsuarioSessao;
let opA: UsuarioSessao;

async function semear(nome: string, operador: UsuarioSessao): Promise<Espelho> {
  const empresaId = await criarEmpresaTeste(db, { nome });
  const ids = new Set<string>();
  const marcar = <T extends { id: string }>(x: T) => {
    ids.add(x.id);
    return x;
  };
  // 1. Pendente com prazo do ML vencendo e entregue pelo canal há dias (alertas e quadro etapa 1), da conta que afeta a reputação.
  const pendente = marcar(await criarDevolucaoTeste(db, gestor, { canal: 'MERCADO_LIVRE' }, empresaId));
  await db
    .update(devolucoes)
    .set({ prazoConferenciaCanal: horas(2), entregueSegundoCanalEm: horas(-24 * 10) })
    .where(eq(devolucoes.id, pendente.id));
  await db.insert(reclamacoesMl).values({ claimId: `CL-${nome}`, devolucaoId: pendente.id, sincronizadaEm: AGORA, afetaReputacao: 'AFETA' });
  // 2. Aguardando NF com unidade no Estoque Bom (estoque, volta ao armazém) e "OK" pendente no ML.
  const noEstoque = marcar(await criarDevolucaoV2(db, { status: 'AGUARDANDO_NF', empresaId, criador: gestor, operador, gestor }));
  for (const i of noEstoque.itemIds) ids.add(i);
  await db.insert(reclamacoesMl).values({ claimId: `OK-${nome}`, devolucaoId: noEstoque.id, sincronizadaEm: AGORA, respostaPendente: 'OK' });
  await criarNotaRejeitadaTeste(db, { devolucaoId: noEstoque.id });
  // 3. Análise parada e decidida há dias (alertas novos).
  const parada = marcar(await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', empresaId, criador: gestor }));
  await db.update(devolucoes).set({ enviadaAnaliseEm: horas(-48) }).where(eq(devolucoes.id, parada.id));
  const decidida = marcar(await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId, criador: gestor, gestor }));
  await db.update(devolucoes).set({ analisadaEm: horas(-72) }).where(eq(devolucoes.id, decidida.id));
  // 4. Contestação esperando o Gestor, com prazo, e unidade sem fornecedor.
  const contestada = marcar(await criarDevolucaoV2(db, { status: 'AGUARDANDO_NF', empresaId, criador: gestor, gestor, destino: 'PROBLEMA' }));
  for (const i of contestada.itemIds) ids.add(i);
  await db.update(itensDevolucao).set({ status: 'SEM_FORNECEDOR' }).where(eq(itensDevolucao.devolucaoId, contestada.id));
  const contestacao = await criarContestacaoTeste(db, contestada.id, { status: 'AGUARDANDO_GESTOR', prazo: horas(3) });
  ids.add(contestacao.id);
  // 5. Eventos que viram alerta (status do ML depois da chegada, NF cancelada com o lote adiante).
  await registrarEvento(db, { entidade: 'devolucao', entidadeId: contestada.id, acao: 'ml_status_apos_chegada', usuarioId: null, em: horas(-1), dados: { statusCanal: 'cancelled/cancelled' } });
  await registrarEvento(db, { entidade: 'devolucao', entidadeId: contestada.id, acao: 'lote_alerta_nf_cancelada', usuarioId: null, em: horas(-1) });
  // 6. Apagada.
  const apagada = marcar(await criarDevolucaoTeste(db, gestor, {}, empresaId));
  await db.update(devolucoes).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(devolucoes.id, apagada.id));
  // 7. Retirada do Full conferida, com um item Bom e um Problema.
  const retirada = marcar(
    await criarRetiradaTeste(db, operador, {
      empresaId,
      concluidaEm: AGORA,
      etiqueta: `FULL-${nome}`,
      itens: [
        { descricao: 'Bom', quantidade: 2, destino: 'BOM' },
        { descricao: 'Problema', quantidade: 1, destino: 'PROBLEMA', motivo: 'USADO' },
      ],
    }),
  );
  for (const i of await db.select({ id: itensRetiradaFull.id }).from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, retirada.id))) ids.add(i.id);
  return {
    escopo: await escopoTeste(db, empresaId, gestor),
    ids,
    codigoDev: pendente.codigo,
    codigoRetirada: retirada.codigo,
    contestacaoId: contestacao.id,
    devolucaoId: pendente.id,
  };
}

beforeAll(async () => {
  await limparTabelas(sql);
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  const operador = await criarUsuarioTeste(db, 'OPERADOR');
  A = await semear('Empresa A', operador);
  B = await semear('Empresa B', operador);
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A.escopo.empresaId);
});
afterAll(() => sql.end());

describe('vazamento entre empresas: as consultas do Gestor (Frente E)', () => {
  it.each(FUNCOES_ESCOPADAS_FRENTE_E.map((f) => [f.nome, f] as const))('%s: cada empresa vê só o que é dela, e vê', async (_nome, f) => {
    const doA = await f.ids(db, A.escopo);
    const doB = await f.ids(db, B.escopo);
    expect(doA.length, 'com dados espelhados, a função tem que achar algo em A').toBeGreaterThan(0);
    expect(doB.length).toBeGreaterThan(0);
    expect(doA.filter((id) => !A.ids.has(id)), 'nada de fora da empresa A').toEqual([]);
    expect(doB.filter((id) => !B.ids.has(id)), 'nada de fora da empresa B').toEqual([]);
  });

  it('contagens: 1 em cada empresa', async () => {
    for (const e of [A, B]) {
      // A unidade Problema da contestada está SEM_FORNECEDOR (fora de Aguardando NF): não conta no estoque da etapa 4.
      expect(await contarEstoque(db, e.escopo)).toEqual({ bom: 1, problema: 0 });
      expect(await contarAfetamReputacao(db, e.escopo)).toBe(1);
      expect(await contarApagadas(db, e.escopo)).toEqual({ devolucoes: 1, retiradas: 0 });
      expect((await contarContestacoes(db, e.escopo)).AGUARDANDO_GESTOR).toBe(1);
      expect(await contarRespostasParaDarNoML(db, e.escopo)).toBe(2);
      expect(await contarSemFornecedor(db, e.escopo)).toBe(1);
      expect(await resumirVoltaAoArmazem(db, e.escopo, { de: '2000-01-01', ate: '2099-12-31' })).toEqual({ linhas: 2, unidades: 3 });
    }
  });

  it('o painel de alertas conta só a empresa do escopo', async () => {
    const alertas = await carregarAlertas(db, A.escopo, AGORA, { usoDisco: async () => null });
    const quantidade = (id: string) => alertas.find((a) => a.id === id)?.quantidade;
    expect(quantidade('guarda_vencida')).toBe(1);
    expect(quantidade('analise_parada')).toBe(1);
    expect(quantidade('sem_fornecedor')).toBe(1);
    // Prazo do ML: a pendente e a contestação da empresa A (as da B não entram).
    expect(quantidade('prazo_ml')).toBe(2);
  });
});

describe('acesso por id: fora do acesso é "não encontrada"', () => {
  it('detalhe, Corrigir e contestação de outra empresa, para o Operador de A', async () => {
    expect(await obterDetalheDoUsuario(db, opA, B.codigoDev)).toBeNull();
    expect((await obterDetalheDoUsuario(db, opA, A.codigoDev))?.empresa?.nome).toBe('Empresa A');
    expect(await obterDadosCorrecao(db, opA, B.devolucaoId)).toBeNull();
    expect(await obterContestacao(db, opA, B.contestacaoId)).toBeNull();
    expect(await obterRetirada(db, B.codigoRetirada, { usuario: opA })).toBeNull();
    expect(await obterRetirada(db, A.codigoRetirada, { usuario: opA })).not.toBeNull();
  });

  it('o Gestor acessa as duas, e o detalhe diz de qual empresa é (para o aviso "Esta devolução é da empresa X")', async () => {
    expect((await obterDetalheDoUsuario(db, gestor, B.codigoDev))?.empresa?.nome).toBe('Empresa B');
    expect(await obterContestacao(db, gestor, B.contestacaoId)).not.toBeNull();
  });
});
