import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql as sqlDrizzle } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { definirConectorParaTestes } from '@/conectores/marketplace/registro';
import { contestacoesCanal, devolucoes, evidencias, itensDevolucao, lotes, notasFiscais, reclamacoesMl } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { concluirConferencia } from '@/modules/conferencia/concluir';
import { salvarItem } from '@/modules/conferencia/itens';
import type { EntradaItem } from '@/modules/conferencia/regras';
import { iniciarConferencia } from '@/modules/conferencia/trava';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { listarEventos } from '@/modules/historico/eventos';
import { listarContestacoes, revisarEEnviar } from '@/modules/mercado-livre/contestacoes';
import { listarOkPendentes, marcarOkRespondido } from '@/modules/mercado-livre/respostas-manuais';
import { processarResultadoConferencia } from '@/modules/mercado-livre/resultado';
import { obterArmazenamento } from '@/modules/midia/armazenamento';
import type { ArmazenamentoMemoria } from '@/modules/midia/armazenamento-memoria';
import { escopoPadraoTeste } from '../../../tests/apoio-e34e/escopo';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoChegada, criarDevolucaoEmConferencia, criarEvidenciasCompletas } from '../../../tests/helpers/fabricas-conferencia';
import { criarDevolucaoNoEstoqueTeste } from '../../../tests/helpers/fabricas-fiscal';
import {
  criarDevolucaoComProblemasTeste,
  criarFornecedorCompletoTeste,
  criarLoteTeste,
  criarProdutoDoFornecedorTeste,
} from '../../../tests/helpers/fabricas-lotes';
import { ConectorMLMemoria, devolucaoMLConferidaTeste, fotoTeste } from '../../../tests/helpers/fabricas-ml';
import { usarModoBitbrain } from '../../../tests/helpers/modo-bitbrain';
import { AVISOS_CORRECAO } from './avisos-correcao';
import { criarDevolucaoTeste, criarProdutoTeste, criarUsuarioTeste, empresaPadraoTeste, vincularUsuarioEmpresa } from '../../../tests/helpers/fabricas';
import {
  apagarDevolucao,
  corrigirDados,
  desfazerChegada,
  reabrirConferencia,
  restaurarDevolucao,
  trocarDestinoItem,
} from './correcoes';
import { encerrarPendente } from './excecoes';
import { definirEsperaDaLinhaParaTestes, travandoComEsperaCurta } from './espera-da-linha';
import { criarNaoIdentificada, receberPorRastreio } from './recebimento';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-11-27T15:00:00Z');
let operador: UsuarioSessao;
let fiscal: UsuarioSessao;
let gestor: UsuarioSessao;
let fila: FilaMemoria;

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  // (segurança, B2) iniciarConferencia confere a empresa nos dois fluxos; vincula o Operador à empresa padrão das fábricas.
  await vincularUsuarioEmpresa(db, operador.id, await empresaPadraoTeste(db));
  fila = new FilaMemoria();
  definirFilaParaTestes(fila);
});
afterAll(() => sql.end());

async function linhaDevolucao(id: string) {
  const [d] = await db.select().from(devolucoes).where(eq(devolucoes.id, id));
  return d;
}
async function linhaItem(id: string) {
  const [i] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.id, id));
  return i;
}
async function itensDe(devolucaoId: string) {
  return db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, devolucaoId)).orderBy(asc(itensDevolucao.unidade));
}
async function ultimoEvento(id: string, acao: string) {
  const eventos = (await listarEventos(db, 'devolucao', id)).filter((e) => e.acao === acao);
  return eventos[eventos.length - 1];
}
async function contestacaoDe(devolucaoId: string) {
  const [c] = await db.select().from(contestacoesCanal).where(eq(contestacoesCanal.devolucaoId, devolucaoId));
  return c ?? null;
}
async function notaDeDevolucao(devolucaoId: string, situacao: 'PROCESSANDO' | 'AUTORIZADA') {
  await db.insert(notasFiscais).values({
    tipo: 'DEVOLUCAO_VENDA',
    devolucaoId,
    ambiente: 'HOMOLOGACAO',
    situacao,
    referenciaEmissor: randomUUID().replaceAll('-', ''),
    ...(situacao === 'AUTORIZADA' ? { autorizadaEm: AGORA } : {}),
  });
}
/** Devolução que já passou pela NF autorizada: CONCLUIDA, BOM em DISPONIVEL_VENDA, PROBLEMA como o teste deixar. */
async function depoisDaNf(unidades: Parameters<typeof criarDevolucaoComProblemasTeste>[2]['unidades']) {
  const dev = await criarDevolucaoComProblemasTeste(db, operador, { unidades });
  for (const [i, item] of dev.itens.entries()) {
    if (unidades[i].destino === 'BOM') await db.update(itensDevolucao).set({ status: 'DISPONIVEL_VENDA' }).where(eq(itensDevolucao.id, item.id));
  }
  await db.update(devolucoes).set({ status: 'CONCLUIDA', concluidaEm: AGORA }).where(eq(devolucoes.id, dev.id));
  await notaDeDevolucao(dev.id, 'AUTORIZADA');
  return dev;
}
const BOM: EntradaItem = { serial: 'SN-1', loteFabricacao: '', validade: '', decisao: 'BOM', motivo: null, observacao: 'caixa ok' };

describe('1. trocarDestinoItem (Bom ↔ Problema)', () => {
  it('antes da NF: Problema exige motivo (não ausente) e volta para Bom limpando o motivo; o histórico guarda antes e depois', async () => {
    const dev = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }, { destino: 'PROBLEMA', motivo: 'USADO' }] });
    const [bom, problema] = dev.itens;
    await expect(trocarDestinoItem(db, dev.id, bom.id, 'PROBLEMA', null, gestor, AGORA)).rejects.toThrow('Escolha o motivo do Estoque Problema.');
    await expect(trocarDestinoItem(db, dev.id, bom.id, 'PROBLEMA', 'AUSENTE', gestor, AGORA)).rejects.toThrow('Escolha o motivo do Estoque Problema.');
    await expect(trocarDestinoItem(db, dev.id, bom.id, 'PROBLEMA', 'AVARIADO', gestor, AGORA)).resolves.toEqual({ aviso: null });
    expect(await linhaItem(bom.id)).toMatchObject({ destino: 'PROBLEMA', motivo: 'AVARIADO', status: 'AGUARDANDO_NF', loteId: null });
    await trocarDestinoItem(db, dev.id, problema.id, 'BOM', null, gestor, AGORA);
    expect(await linhaItem(problema.id)).toMatchObject({ destino: 'BOM', motivo: null, status: 'AGUARDANDO_NF' });
    const evento = await ultimoEvento(dev.id, 'destino_trocado');
    expect(evento).toMatchObject({
      usuarioNome: gestor.nome,
      dados: {
        itemId: problema.id,
        unidade: 2,
        antes: { destino: 'PROBLEMA', motivo: 'USADO', status: 'AGUARDANDO_NF' },
        depois: { destino: 'BOM', motivo: null, status: 'AGUARDANDO_NF' },
      },
    });
    // O motivo também muda pela troca (Problema → Problema).
    await trocarDestinoItem(db, dev.id, bom.id, 'PROBLEMA', 'COM_DEFEITO', gestor, AGORA);
    expect(await linhaItem(bom.id)).toMatchObject({ destino: 'PROBLEMA', motivo: 'COM_DEFEITO' });
    await expect(trocarDestinoItem(db, dev.id, problema.id, 'BOM', null, gestor, AGORA)).rejects.toThrow('A unidade 2 já está no Estoque Bom.');
  });

  it('a unidade ausente e a devolução que não terminou a conferência são recusadas', async () => {
    const dev = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'AUSENTE' }, { destino: 'BOM' }] });
    await expect(trocarDestinoItem(db, dev.id, dev.itens[0].id, 'BOM', null, gestor, AGORA)).rejects.toThrow(
      'A unidade 1 está ausente. Para mudar, reabra a conferência.',
    );
    // (revisão da E29) A mensagem segue o estado: com a NF autorizada, o Fiscal cancela antes; concluída sem NF (todas
    // ausentes), não há conferência para reabrir.
    await db.update(devolucoes).set({ status: 'CONCLUIDA', concluidaEm: AGORA }).where(eq(devolucoes.id, dev.id));
    await notaDeDevolucao(dev.id, 'AUTORIZADA');
    await expect(trocarDestinoItem(db, dev.id, dev.itens[0].id, 'BOM', null, gestor, AGORA)).rejects.toThrow(
      'A unidade 1 está ausente. Para mudar, o Fiscal cancela a NF de devolução e depois o Gestor reabre a conferência.',
    );
    const todasAusentes = await devolucaoMLConferidaTeste(db, { itens: [{ destino: null }] });
    expect((await linhaDevolucao(todasAusentes.id)).status).toBe('CONCLUIDA');
    await expect(trocarDestinoItem(db, todasAusentes.id, todasAusentes.itens[0].id, 'BOM', null, gestor, AGORA)).rejects.toThrow(
      'A unidade 1 está ausente. A devolução foi concluída sem NF porque todas as unidades estavam ausentes: não dá para reabrir a conferência.',
    );
    const conferindo = await criarDevolucaoEmConferencia(db, operador);
    await expect(trocarDestinoItem(db, conferindo.id, conferindo.itens[0], 'BOM', null, gestor, AGORA)).rejects.toThrow(
      'A conferência desta devolução ainda não terminou: o estoque da unidade se escolhe na conferência.',
    );
  });

  it('depois da NF: Bom (disponível para venda) → Problema entra no lote Aberto do fornecedor do produto recebido, criando o lote', async () => {
    const fornecedor = await criarFornecedorCompletoTeste(db);
    const produto = await criarProdutoDoFornecedorTeste(db, { cnpjFornecedor: fornecedor.cnpj });
    const dev = await depoisDaNf([{ destino: 'BOM', produtoId: produto.id }, { destino: 'BOM', produtoId: produto.id }]);
    await trocarDestinoItem(db, dev.id, dev.itens[0].id, 'PROBLEMA', 'AVARIADO', gestor, AGORA);
    const [aberto] = await db.select().from(lotes).where(and(eq(lotes.fornecedorId, fornecedor.id), eq(lotes.status, 'ABERTO')));
    expect(aberto).toBeDefined();
    expect(await linhaItem(dev.itens[0].id)).toMatchObject({ status: 'EM_LOTE', loteId: aberto.id, destino: 'PROBLEMA', motivo: 'AVARIADO' });
    expect((await listarEventos(db, 'lote', aberto.id)).map((e) => e.acao)).toEqual(['lote_criado', 'lote_item_incluido']);
    // O segundo entra no mesmo lote Aberto.
    await trocarDestinoItem(db, dev.id, dev.itens[1].id, 'PROBLEMA', 'USADO', gestor, AGORA);
    expect(await linhaItem(dev.itens[1].id)).toMatchObject({ status: 'EM_LOTE', loteId: aberto.id });
    expect((await ultimoEvento(dev.id, 'destino_trocado'))?.dados).toMatchObject({
      antes: { destino: 'BOM', status: 'DISPONIVEL_VENDA', loteCodigo: null },
      depois: { destino: 'PROBLEMA', motivo: 'USADO', status: 'EM_LOTE', loteCodigo: aberto.codigo },
    });
  });

  it('depois da NF: sem fornecedor no cadastro, a unidade vai para Sem fornecedor (a mesma regra da autorização)', async () => {
    const produto = await criarProdutoDoFornecedorTeste(db, { cnpjFornecedor: null });
    const dev = await depoisDaNf([{ destino: 'BOM', produtoId: produto.id }]);
    await trocarDestinoItem(db, dev.id, dev.itens[0].id, 'PROBLEMA', 'AVARIADO', gestor, AGORA);
    expect(await linhaItem(dev.itens[0].id)).toMatchObject({ status: 'SEM_FORNECEDOR', loteId: null, destino: 'PROBLEMA' });
    // E volta para Bom.
    await trocarDestinoItem(db, dev.id, dev.itens[0].id, 'BOM', null, gestor, AGORA);
    expect(await linhaItem(dev.itens[0].id)).toMatchObject({ status: 'DISPONIVEL_VENDA', destino: 'BOM', motivo: null });
  });

  it('Problema (no lote Aberto) → Bom: sai do lote e vai para disponível para venda', async () => {
    const fornecedor = await criarFornecedorCompletoTeste(db);
    const produto = await criarProdutoDoFornecedorTeste(db, { cnpjFornecedor: fornecedor.cnpj });
    const dev = await depoisDaNf([{ destino: 'PROBLEMA', produtoId: produto.id }]);
    const lote = await criarLoteTeste(db, { fornecedorId: fornecedor.id, itemIds: [dev.itens[0].id] });
    await trocarDestinoItem(db, dev.id, dev.itens[0].id, 'BOM', null, gestor, AGORA);
    expect(await linhaItem(dev.itens[0].id)).toMatchObject({ status: 'DISPONIVEL_VENDA', loteId: null, destino: 'BOM', motivo: null });
    const doLote = await listarEventos(db, 'lote', lote.id);
    expect(doLote[doLote.length - 1]).toMatchObject({ acao: 'lote_item_removido', usuarioNome: gestor.nome, dados: { itemId: dev.itens[0].id } });
  });

  it('recusa a unidade enviada ou resolvida e a que está num lote que não está mais Aberto', async () => {
    const fornecedor = await criarFornecedorCompletoTeste(db);
    const produto = await criarProdutoDoFornecedorTeste(db, { cnpjFornecedor: fornecedor.cnpj });
    const dev = await depoisDaNf([
      { destino: 'PROBLEMA', produtoId: produto.id },
      { destino: 'PROBLEMA', produtoId: produto.id },
      { destino: 'PROBLEMA', produtoId: produto.id },
    ]);
    const fechado = await criarLoteTeste(db, { fornecedorId: fornecedor.id, status: 'FECHADO', itemIds: [dev.itens[0].id] });
    await criarLoteTeste(db, { fornecedorId: fornecedor.id, status: 'ENVIADO', itemIds: [dev.itens[1].id] });
    await criarLoteTeste(db, { fornecedorId: fornecedor.id, status: 'FINALIZADO', itemIds: [dev.itens[2].id] });
    await expect(trocarDestinoItem(db, dev.id, dev.itens[0].id, 'BOM', null, gestor, AGORA)).rejects.toThrow(
      `A unidade 1 está no lote ${fechado.codigo} (Fechado): só dá para trocar o estoque enquanto o lote está Aberto.`,
    );
    await expect(trocarDestinoItem(db, dev.id, dev.itens[1].id, 'BOM', null, gestor, AGORA)).rejects.toThrow(
      'A unidade 2 já foi enviada ao fornecedor: o estoque dela não muda mais.',
    );
    await expect(trocarDestinoItem(db, dev.id, dev.itens[2].id, 'BOM', null, gestor, AGORA)).rejects.toThrow(
      'A unidade 3 já foi resolvida com o fornecedor: o estoque dela não muda mais.',
    );
    expect(await linhaItem(dev.itens[0].id)).toMatchObject({ status: 'EM_LOTE', loteId: fechado.id, destino: 'PROBLEMA' });
  });

  it('recusa a unidade de outra devolução (o id da página não bate com o da unidade)', async () => {
    const dev = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    const outra = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    await expect(trocarDestinoItem(db, dev.id, outra.itens[0].id, 'PROBLEMA', 'AVARIADO', gestor, AGORA)).rejects.toThrow(
      'Unidade não encontrada nesta devolução.',
    );
    expect(await linhaItem(outra.itens[0].id)).toMatchObject({ destino: 'BOM' });
    expect(await ultimoEvento(outra.id, 'destino_trocado')).toBeUndefined();
  });

  it('decide pelo status da devolução: em Aguardando NF, a unidade presa num lote é recusada; na concluída, a unidade ainda não alocada também', async () => {
    const fornecedor = await criarFornecedorCompletoTeste(db);
    const presa = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'PROBLEMA', motivo: 'USADO' }] });
    const lote = await criarLoteTeste(db, { fornecedorId: fornecedor.id, itemIds: [presa.itens[0].id] });
    await expect(trocarDestinoItem(db, presa.id, presa.itens[0].id, 'BOM', null, gestor, AGORA)).rejects.toThrow(
      `A unidade 1 está no lote ${lote.codigo} (Aberto): não dá para trocar o estoque enquanto ela estiver num lote.`,
    );
    expect(await linhaItem(presa.itens[0].id)).toMatchObject({ status: 'EM_LOTE', destino: 'PROBLEMA', loteId: lote.id });

    const naoAlocada = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'PROBLEMA', motivo: 'USADO' }] });
    await db.update(devolucoes).set({ status: 'CONCLUIDA', concluidaEm: AGORA }).where(eq(devolucoes.id, naoAlocada.id));
    await expect(trocarDestinoItem(db, naoAlocada.id, naoAlocada.itens[0].id, 'BOM', null, gestor, AGORA)).rejects.toThrow(
      'A unidade 1 ainda não saiu de Aguardando NF depois da NF autorizada: espere a alocação das unidades pendentes e tente de novo.',
    );
    expect(await linhaItem(naoAlocada.itens[0].id)).toMatchObject({ status: 'AGUARDANDO_NF', destino: 'PROBLEMA' });
  });

  it('ML: ir para Problema abre a contestação AGUARDANDO_GESTOR; voltar para Bom a descarta; a enviada fica e volta um aviso', async () => {
    const dev = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }, { destino: 'BOM' }] });
    const [u1, u2] = dev.itens;
    await trocarDestinoItem(db, dev.id, u1.id, 'PROBLEMA', 'AVARIADO', gestor, AGORA);
    const aberta = await contestacaoDe(dev.id);
    expect(aberta).toMatchObject({ status: 'AGUARDANDO_GESTOR', revisadoPor: null });
    expect(aberta?.mensagem).toContain('Unidade 1');
    // A segunda também vai para Problema: a contestação que espera o Gestor é refeita com as duas.
    await trocarDestinoItem(db, dev.id, u2.id, 'PROBLEMA', 'USADO', gestor, AGORA);
    expect((await contestacaoDe(dev.id))?.mensagem).toMatch(/Unidade 1[\s\S]*Unidade 2/);
    // A primeira volta para Bom: a contestação passa a citar só a segunda.
    await trocarDestinoItem(db, dev.id, u1.id, 'BOM', null, gestor, AGORA);
    const refeita = await contestacaoDe(dev.id);
    expect(refeita?.mensagem).toContain('Unidade 2');
    expect(refeita?.mensagem).not.toContain('Unidade 1');
    // Sem problema nenhum, a contestação que espera o Gestor é descartada.
    await expect(trocarDestinoItem(db, dev.id, u2.id, 'BOM', null, gestor, AGORA)).resolves.toEqual({ aviso: null });
    expect(await contestacaoDe(dev.id)).toBeNull();
    expect((await ultimoEvento(dev.id, 'destino_trocado'))?.dados).toMatchObject({ contestacaoDescartada: refeita?.id });

    // A já enviada ao ML fica, e a função avisa.
    await trocarDestinoItem(db, dev.id, u1.id, 'PROBLEMA', 'AVARIADO', gestor, AGORA);
    await db.update(contestacoesCanal).set({ status: 'ENVIADA', enviadaEm: AGORA }).where(eq(contestacoesCanal.devolucaoId, dev.id));
    const { aviso } = await trocarDestinoItem(db, dev.id, u1.id, 'BOM', null, gestor, AGORA);
    expect(aviso).toBe('A contestação desta devolução já foi enviada ao Mercado Livre e continua lá.');
    expect(await contestacaoDe(dev.id)).toMatchObject({ status: 'ENVIADA' });
  });
});

describe('2. reabrirConferencia', () => {
  it('Aguardando NF → Aguardando conferência; itens, evidências e destinos ficam; a contestação que espera o Gestor é descartada e volta no fim da nova conferência', async () => {
    const conferindo = await criarDevolucaoEmConferencia(db, operador, { canal: 'MERCADO_LIVRE', itens: [{ sku: 'A', quantidade: 2 }] });
    await db.update(devolucoes).set({ devolucaoExternaId: 'RET-REABRIR', reclamacaoId: 'CLM-REABRIR' }).where(eq(devolucoes.id, conferindo.id));
    await salvarItem(db, conferindo.id, conferindo.itens[0], BOM, operador);
    await salvarItem(db, conferindo.id, conferindo.itens[1], { ...BOM, serial: 'SN-2', decisao: 'PROBLEMA', motivo: 'AVARIADO' }, operador);
    await criarEvidenciasCompletas(db, conferindo.id, conferindo.itens);
    await concluirConferencia(db, conferindo.id, operador, AGORA);
    expect(fila.enviadas.filter((e) => e.nome === 'ml.enviar-resultado').map((e) => e.opcoes?.chaveUnica)).toEqual([conferindo.id]);
    await processarResultadoConferencia(db, conferindo.id, AGORA);
    const primeira = await contestacaoDe(conferindo.id);
    expect(primeira?.status).toBe('AGUARDANDO_GESTOR');

    await expect(reabrirConferencia(db, conferindo.id, gestor, AGORA)).resolves.toEqual({ aviso: null });
    expect(await linhaDevolucao(conferindo.id)).toMatchObject({ status: 'AGUARDANDO_CONFERENCIA', conferenteId: null, conferidaEm: null });
    expect((await itensDe(conferindo.id)).map((i) => [i.status, i.destino, i.motivo, i.serial])).toEqual([
      ['PENDENTE', 'BOM', null, 'SN-1'],
      ['PENDENTE', 'PROBLEMA', 'AVARIADO', 'SN-2'],
    ]);
    expect(await db.select().from(evidencias).where(eq(evidencias.devolucaoId, conferindo.id))).toHaveLength(7);
    expect(await contestacaoDe(conferindo.id)).toBeNull();
    expect(await ultimoEvento(conferindo.id, 'conferencia_reaberta')).toMatchObject({
      de: 'AGUARDANDO_NF',
      para: 'AGUARDANDO_CONFERENCIA',
      usuarioNome: gestor.nome,
      dados: { antes: { status: 'AGUARDANDO_NF' }, depois: { status: 'AGUARDANDO_CONFERENCIA' }, contestacaoDescartada: primeira?.id },
    });

    // Quem abrir continua de onde estava e, no fim, a contestação volta (outra chave na fila).
    await iniciarConferencia(db, conferindo.id, operador, AGORA);
    await concluirConferencia(db, conferindo.id, operador, AGORA);
    expect(fila.enviadas.filter((e) => e.nome === 'ml.enviar-resultado').map((e) => e.opcoes?.chaveUnica)).toEqual([
      conferindo.id,
      `${conferindo.id}:1`,
    ]);
    expect(await processarResultadoConferencia(db, conferindo.id, AGORA)).toBe('contestacao_criada');
  });

  it('só a partir de Aguardando NF e sem NF de devolução em processamento ou autorizada', async () => {
    const chegou = await criarDevolucaoChegada(db, operador);
    // (E34) Também Aguardando análise do Gestor e Aguardando guardar (corrigir-e34.int.test.ts).
    await expect(reabrirConferencia(db, chegou.id, gestor, AGORA)).rejects.toThrow(
      'Só dá para reabrir a conferência de uma devolução Aguardando análise do Gestor, Aguardando guardar ou Aguardando NF.',
    );
    const dev = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    await notaDeDevolucao(dev.id, 'PROCESSANDO');
    await expect(reabrirConferencia(db, dev.id, gestor, AGORA)).rejects.toThrow(
      'A NF de devolução está em processamento: espere o resultado antes de corrigir.',
    );
    const concluida = await depoisDaNf([{ destino: 'BOM' }]);
    await expect(reabrirConferencia(db, concluida.id, gestor, AGORA)).rejects.toThrow(
      'A devolução tem NF de devolução autorizada: o Fiscal cancela a NF antes.',
    );
  });
});

describe('3. desfazerChegada', () => {
  it('Aguardando conferência → Pendente de chegada, sem quem e quando recebeu', async () => {
    const dev = await criarDevolucaoTeste(db, operador, { rastreio: 'BR-DESFAZER-1' });
    await receberPorRastreio(db, 'BR-DESFAZER-1', operador, AGORA);
    await expect(desfazerChegada(db, dev.id, gestor, AGORA)).resolves.toEqual({ aviso: null });
    expect(await linhaDevolucao(dev.id)).toMatchObject({ status: 'PENDENTE_CHEGADA', recebidaEm: null, recebidaPor: null });
    expect(await ultimoEvento(dev.id, 'chegada_desfeita')).toMatchObject({
      de: 'AGUARDANDO_CONFERENCIA',
      para: 'PENDENTE_CHEGADA',
      dados: { antes: { status: 'AGUARDANDO_CONFERENCIA', recebidaPor: operador.id }, depois: { status: 'PENDENTE_CHEGADA', recebidaEm: null } },
    });
    // A leitura registra a chegada de novo.
    expect(await receberPorRastreio(db, 'BR-DESFAZER-1', operador, AGORA)).toMatchObject({ tipo: 'recebidas', codigos: [dev.codigo] });
  });

  it('a que voltou do armazém do ML (E25) volta para No CD do marketplace, e a trava da conferência é solta', async () => {
    const dev = await criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE', rastreio: 'BR-NOCD-1' });
    await db.update(devolucoes).set({ status: 'NO_CD_MARKETPLACE' }).where(eq(devolucoes.id, dev.id));
    await receberPorRastreio(db, 'BR-NOCD-1', operador, AGORA);
    await iniciarConferencia(db, dev.id, operador, AGORA);
    await desfazerChegada(db, dev.id, gestor, AGORA);
    expect(await linhaDevolucao(dev.id)).toMatchObject({ status: 'NO_CD_MARKETPLACE', conferenteId: null, conferenciaIniciadaEm: null });
  });

  it('de Aguardando NF: descarta as fotos do pacote, a conferência (com as mídias) e a contestação que espera o Gestor', async () => {
    const dev = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'riscado' }, { destino: null }] });
    await db.update(itensDevolucao).set({ serial: 'SN-X', eanLido: '789' }).where(eq(itensDevolucao.id, dev.itens[0].id));
    const f1 = await fotoTeste(db, { devolucaoId: dev.id, tipo: 'FOTO_1_ETIQUETA' });
    await fotoTeste(db, { devolucaoId: dev.id, tipo: 'FOTO_3_PRODUTO', itemId: dev.itens[0].id });
    await fotoTeste(db, { devolucaoId: dev.id, tipo: 'VIDEO_PROVA' });
    await processarResultadoConferencia(db, dev.id, AGORA);
    expect(await contestacaoDe(dev.id)).not.toBeNull();
    const armazenamento = obterArmazenamento() as ArmazenamentoMemoria;
    expect(armazenamento.arquivos.size).toBe(3);

    await desfazerChegada(db, dev.id, gestor, AGORA);
    expect(await linhaDevolucao(dev.id)).toMatchObject({ status: 'PENDENTE_CHEGADA', conferidaEm: null, recebidaEm: null });
    expect((await itensDe(dev.id)).map((i) => [i.status, i.destino, i.motivo, i.serial, i.eanLido, i.observacao])).toEqual([
      ['PENDENTE', null, null, null, null, null],
      ['PENDENTE', null, null, null, null, null],
    ]);
    expect(await db.select().from(evidencias).where(eq(evidencias.devolucaoId, dev.id))).toEqual([]);
    expect(armazenamento.arquivos.size).toBe(0);
    expect(await contestacaoDe(dev.id)).toBeNull();
    const evento = await ultimoEvento(dev.id, 'chegada_desfeita');
    expect(evento?.dados).toMatchObject({ evidenciasDescartadas: 3, contestacaoDescartada: expect.any(String) });
    expect(JSON.stringify(evento?.dados)).toContain(f1.id);
  });

  it('recusa com a contestação já enviada ao ML (ou com falha no envio): as fotos, o vídeo e os arquivos ficam', async () => {
    for (const status of ['ENVIADA', 'FALHOU'] as const) {
      const dev = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'PROBLEMA', motivo: 'AVARIADO' }] });
      await fotoTeste(db, { devolucaoId: dev.id, tipo: 'FOTO_1_ETIQUETA' });
      await fotoTeste(db, { devolucaoId: dev.id, tipo: 'VIDEO_PROVA' });
      await processarResultadoConferencia(db, dev.id, AGORA);
      await db.update(contestacoesCanal).set({ status, revisadoPor: gestor.id }).where(eq(contestacoesCanal.devolucaoId, dev.id));
      const armazenamento = obterArmazenamento() as ArmazenamentoMemoria;
      const arquivos = armazenamento.arquivos.size;
      await expect(desfazerChegada(db, dev.id, gestor, AGORA)).rejects.toThrow(
        status === 'ENVIADA'
          ? 'A contestação desta devolução já foi enviada ao Mercado Livre: a chegada não se desfaz, porque as fotos e o vídeo são a prova dela. Para corrigir a conferência, reabra-a.'
          : 'A contestação desta devolução falhou no envio e continua em Contestações: a chegada não se desfaz, porque as fotos e o vídeo são a prova dela. Para corrigir a conferência, reabra-a.',
      );
      expect(await db.select().from(evidencias).where(eq(evidencias.devolucaoId, dev.id))).toHaveLength(2);
      expect(armazenamento.arquivos.size).toBe(arquivos);
      expect(await linhaDevolucao(dev.id)).toMatchObject({ status: 'AGUARDANDO_NF' });
    }
  });

  it('recusa (e reabrir também) enquanto o envio da contestação ao ML foi pedido e não terminou', async () => {
    const dev = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'PROBLEMA', motivo: 'AVARIADO' }] });
    await fotoTeste(db, { devolucaoId: dev.id, tipo: 'FOTO_1_ETIQUETA' });
    await processarResultadoConferencia(db, dev.id, AGORA);
    await db.update(contestacoesCanal).set({ revisadoPor: gestor.id }).where(eq(contestacoesCanal.devolucaoId, dev.id));
    const mensagem = 'O envio da contestação ao Mercado Livre foi pedido: espere o resultado antes de reabrir a conferência ou desfazer a chegada.';
    await expect(desfazerChegada(db, dev.id, gestor, AGORA)).rejects.toThrow(mensagem);
    await expect(reabrirConferencia(db, dev.id, gestor, AGORA)).rejects.toThrow(mensagem);
    expect(await db.select().from(evidencias).where(eq(evidencias.devolucaoId, dev.id))).toHaveLength(1);
    expect(await contestacaoDe(dev.id)).toMatchObject({ status: 'AGUARDANDO_GESTOR', revisadoPor: gestor.id });
    // Enviada, a conferência reabre (as fotos ficam); desfazer continua recusado.
    await db.update(contestacoesCanal).set({ status: 'ENVIADA' }).where(eq(contestacoesCanal.devolucaoId, dev.id));
    await expect(reabrirConferencia(db, dev.id, gestor, AGORA)).resolves.toEqual({ aviso: 'A contestação desta devolução já foi enviada ao Mercado Livre e continua lá.' });
    await expect(desfazerChegada(db, dev.id, gestor, AGORA)).rejects.toThrow(
      'A contestação desta devolução já foi enviada ao Mercado Livre: a chegada não se desfaz, porque as fotos e o vídeo são a prova dela. Para corrigir, continue a conferência reaberta.',
    );
  });

  it('recusa a não identificada, a que ainda espera o pacote e a que tem NF em processamento ou autorizada', async () => {
    const ni = await criarNaoIdentificada(db, 'NI-DESFAZER', operador, await empresaPadraoTeste(db), AGORA);
    await expect(desfazerChegada(db, ni.id, gestor, AGORA)).rejects.toThrow(
      'O pacote não identificado não tem para onde voltar. Para tirá-lo da lista, apague-o.',
    );
    const pendente = await criarDevolucaoTeste(db, operador);
    await expect(desfazerChegada(db, pendente.id, gestor, AGORA)).rejects.toThrow(
      'Só dá para desfazer a chegada de uma devolução Aguardando conferência, Em conferência, Aguardando análise do Gestor, Aguardando guardar ou Aguardando NF.',
    );
    const comNota = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    await notaDeDevolucao(comNota.id, 'PROCESSANDO');
    await expect(desfazerChegada(db, comNota.id, gestor, AGORA)).rejects.toThrow(
      'A NF de devolução está em processamento: espere o resultado antes de corrigir.',
    );
  });
});

describe('4. corrigirDados', () => {
  it('corrige o produto recebido de cada unidade, a observação da unidade e a da devolução; o histórico guarda antes e depois', async () => {
    const certo = await criarProdutoTeste(db, { sku: 'CERTO-1' });
    const dev = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }, { destino: 'BOM' }] });
    await corrigirDados(
      db,
      dev.id,
      { observacao: '  Cliente mandou a caixa errada  ', itens: [{ itemId: dev.itens[1].id, produtoRecebidoId: certo, observacao: 'trocado na loja' }] },
      gestor,
      AGORA,
    );
    expect(await linhaDevolucao(dev.id)).toMatchObject({ observacoes: 'Cliente mandou a caixa errada' });
    expect(await linhaItem(dev.itens[1].id)).toMatchObject({ produtoRecebidoId: certo, observacao: 'trocado na loja' });
    expect(await ultimoEvento(dev.id, 'dados_corrigidos')).toMatchObject({
      usuarioNome: gestor.nome,
      dados: {
        antes: { observacoes: null, unidades: { 2: { produtoRecebidoId: null, observacao: null } } },
        depois: { observacoes: 'Cliente mandou a caixa errada', unidades: { 2: { produtoRecebidoId: certo, observacao: 'trocado na loja' } } },
      },
    });
    await expect(corrigirDados(db, dev.id, { observacao: 'Cliente mandou a caixa errada' }, gestor, AGORA)).resolves.toEqual({
      aviso: 'Nenhum dado mudou.',
    });
  });

  it('o rastreio só muda onde a origem não é a API do ML; o servidor recusa o campo que vem do ML', async () => {
    const manual = await criarDevolucaoTeste(db, operador, { rastreio: 'BR-ERRADO' });
    await corrigirDados(db, manual.id, { rastreio: ' br 123 certo ' }, gestor, AGORA);
    expect((await linhaDevolucao(manual.id)).rastreio).toBe('BR123CERTO');
    const doML = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }] });
    await expect(corrigirDados(db, doML.id, { rastreio: 'OUTRO' }, gestor, AGORA)).rejects.toThrow(
      'O rastreio desta devolução vem do Mercado Livre: a sincronização o atualiza.',
    );
  });

  it('(E31) o canal: o Gestor corrige o marketplace da devolução manual e da não identificada "Não sei"; o histórico guarda antes e depois', async () => {
    const manual = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE' });
    await corrigirDados(db, manual.id, { canal: 'MAGALU' }, gestor, AGORA);
    expect((await linhaDevolucao(manual.id)).canal).toBe('MAGALU');
    expect(await ultimoEvento(manual.id, 'dados_corrigidos')).toMatchObject({ dados: { antes: { canal: 'SHOPEE' }, depois: { canal: 'MAGALU' } } });
    await expect(corrigirDados(db, manual.id, { canal: 'MAGALU' }, gestor, AGORA)).resolves.toEqual({ aviso: 'Nenhum dado mudou.' });

    const naoSei = await criarNaoIdentificada(db, 'BRNAOSEI0001', operador, await empresaPadraoTeste(db), AGORA);
    expect((await linhaDevolucao(naoSei.id)).canal).toBeNull();
    await corrigirDados(db, naoSei.id, { canal: 'TIKTOK_SHOP' }, gestor, AGORA);
    expect(await linhaDevolucao(naoSei.id)).toMatchObject({ canal: 'TIKTOK_SHOP', naoIdentificada: true });
    expect(await ultimoEvento(naoSei.id, 'dados_corrigidos')).toMatchObject({ dados: { antes: { canal: null }, depois: { canal: 'TIKTOK_SHOP' } } });
  });

  it('(E31) o canal não fica vazio nem inventado; o que vem do ML não muda; o pedido não repete no canal novo; só o Gestor corrige', async () => {
    const manual = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE', pedido: 'PED-CANAL-1' });
    await expect(corrigirDados(db, manual.id, { canal: '' }, gestor, AGORA)).rejects.toThrow('Escolha o marketplace: o canal não fica vazio.');
    await expect(corrigirDados(db, manual.id, { canal: 'OLX' }, gestor, AGORA)).rejects.toThrow('Marketplace desconhecido.');
    expect((await linhaDevolucao(manual.id)).canal).toBe('SHOPEE');

    const doML = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }] });
    await expect(corrigirDados(db, doML.id, { canal: 'SHOPEE' }, gestor, AGORA)).rejects.toThrow(
      'O marketplace desta devolução vem do Mercado Livre: a sincronização o mantém.',
    );

    // O mesmo pedido já em andamento no canal novo.
    const outra = await criarDevolucaoTeste(db, operador, { canal: 'AMAZON', pedido: 'PED-CANAL-1' });
    await expect(corrigirDados(db, manual.id, { canal: 'AMAZON' }, gestor, AGORA)).rejects.toThrow(`O pedido PED-CANAL-1 já tem a devolução ${outra.codigo} em Amazon.`);

    await expect(corrigirDados(db, manual.id, { canal: 'MAGALU' }, operador, AGORA)).rejects.toThrow('Só o Gestor corrige os dados da devolução.');
  });

  it('(E32) o canal só se corrige antes da conclusão: de Aguardando NF em diante a ação recusa e pede para reabrir', async () => {
    const dev = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE' });
    await db.update(devolucoes).set({ status: 'AGUARDANDO_NF' }).where(eq(devolucoes.id, dev.id));
    await expect(corrigirDados(db, dev.id, { canal: 'MERCADO_LIVRE' }, gestor, AGORA)).rejects.toThrow('Reabra a conferência para mudar o marketplace');
    expect((await linhaDevolucao(dev.id)).canal).toBe('SHOPEE');
    await db.update(devolucoes).set({ status: 'EM_CONFERENCIA' }).where(eq(devolucoes.id, dev.id));
    await corrigirDados(db, dev.id, { canal: 'MAGALU' }, gestor, AGORA);
    expect((await linhaDevolucao(dev.id)).canal).toBe('MAGALU');
  });

  it('(E31) devolução manual do ML com contestação não muda de canal; sem contestação muda (sem ficha do ML, a conclusão não manda nada ao ML)', async () => {
    const comContestacao = await criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE' });
    await db.insert(contestacoesCanal).values({ devolucaoId: comContestacao.id, motivoCanal: 'SRF2', mensagem: 'y', status: 'AGUARDANDO_GESTOR' });
    await expect(corrigirDados(db, comContestacao.id, { canal: 'SHOPEE' }, gestor, AGORA)).rejects.toThrow(
      'Esta devolução tem contestação do Mercado Livre: o marketplace não muda.',
    );
    const semContestacao = await criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE' });
    await corrigirDados(db, semContestacao.id, { canal: 'SHEIN' }, gestor, AGORA);
    expect((await linhaDevolucao(semContestacao.id)).canal).toBe('SHEIN');
  });

  it('recusa unidade de outra devolução, unidade ausente, produto inexistente e unidade já em lote', async () => {
    const fornecedor = await criarFornecedorCompletoTeste(db);
    const produto = await criarProdutoDoFornecedorTeste(db, { cnpjFornecedor: fornecedor.cnpj });
    const outra = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    const dev = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'AUSENTE' }, { destino: 'BOM' }] });
    await expect(corrigirDados(db, dev.id, { itens: [{ itemId: outra.itens[0].id, observacao: 'x' }] }, gestor, AGORA)).rejects.toThrow(
      'Unidade não encontrada nesta devolução.',
    );
    await expect(corrigirDados(db, dev.id, { itens: [{ itemId: dev.itens[0].id, produtoRecebidoId: produto.id }] }, gestor, AGORA)).rejects.toThrow(
      'A unidade 1 está ausente: não tem produto recebido.',
    );
    await expect(corrigirDados(db, dev.id, { itens: [{ itemId: dev.itens[1].id, produtoRecebidoId: randomUUID() }] }, gestor, AGORA)).rejects.toThrow(
      'Produto não encontrado no cadastro.',
    );
    const noLote = await depoisDaNf([{ destino: 'PROBLEMA', produtoId: produto.id }]);
    const lote = await criarLoteTeste(db, { fornecedorId: fornecedor.id, itemIds: [noLote.itens[0].id] });
    const outro = await criarProdutoTeste(db, { sku: 'OUTRO-1' });
    await expect(corrigirDados(db, noLote.id, { itens: [{ itemId: noLote.itens[0].id, produtoRecebidoId: outro }] }, gestor, AGORA)).rejects.toThrow(
      `A unidade 1 está no lote ${lote.codigo}: o produto recebido não muda depois de entrar no lote.`,
    );
  });

  it('a unidade sem fornecedor que ganha um produto com fornecedor entra no lote Aberto dele (a regra da §5.3)', async () => {
    const semFornecedor = await criarProdutoDoFornecedorTeste(db, { cnpjFornecedor: null });
    const fornecedor = await criarFornecedorCompletoTeste(db);
    const certo = await criarProdutoDoFornecedorTeste(db, { cnpjFornecedor: fornecedor.cnpj });
    const dev = await depoisDaNf([{ destino: 'PROBLEMA', produtoId: semFornecedor.id }]);
    await db.update(itensDevolucao).set({ status: 'SEM_FORNECEDOR' }).where(eq(itensDevolucao.id, dev.itens[0].id));
    await corrigirDados(db, dev.id, { itens: [{ itemId: dev.itens[0].id, produtoRecebidoId: certo.id }] }, gestor, AGORA);
    const [aberto] = await db.select().from(lotes).where(and(eq(lotes.fornecedorId, fornecedor.id), eq(lotes.status, 'ABERTO')));
    expect(await linhaItem(dev.itens[0].id)).toMatchObject({ produtoRecebidoId: certo.id, status: 'EM_LOTE', loteId: aberto.id });
    expect(await ultimoEvento(dev.id, 'dados_corrigidos')).toMatchObject({
      dados: { antes: { unidades: { 1: { status: 'SEM_FORNECEDOR' } } }, depois: { unidades: { 1: { produtoRecebidoId: certo.id, status: 'EM_LOTE', loteCodigo: aberto.codigo } } } },
    });
    // Sem fornecedor no produto novo, ela continua sem fornecedor.
    const outro = await depoisDaNf([{ destino: 'PROBLEMA', produtoId: semFornecedor.id }]);
    await db.update(itensDevolucao).set({ status: 'SEM_FORNECEDOR' }).where(eq(itensDevolucao.id, outro.itens[0].id));
    const tambemSem = await criarProdutoDoFornecedorTeste(db, { cnpjFornecedor: null });
    await corrigirDados(db, outro.id, { itens: [{ itemId: outro.itens[0].id, produtoRecebidoId: tambemSem.id }] }, gestor, AGORA);
    expect(await linhaItem(outro.itens[0].id)).toMatchObject({ produtoRecebidoId: tambemSem.id, status: 'SEM_FORNECEDOR', loteId: null });
  });

  it('a quantidade se corrige reabrindo a conferência e marcando a unidade como ausente', async () => {
    const conferindo = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'A', quantidade: 2 }] });
    for (const id of conferindo.itens) await salvarItem(db, conferindo.id, id, BOM, operador);
    await criarEvidenciasCompletas(db, conferindo.id, conferindo.itens);
    await concluirConferencia(db, conferindo.id, operador, AGORA);
    await reabrirConferencia(db, conferindo.id, gestor, AGORA);
    await iniciarConferencia(db, conferindo.id, operador, AGORA);
    await salvarItem(db, conferindo.id, conferindo.itens[1], { ...BOM, decisao: 'AUSENTE' }, operador);
    await concluirConferencia(db, conferindo.id, operador, AGORA);
    expect((await itensDe(conferindo.id)).map((i) => i.status)).toEqual(['AGUARDANDO_NF', 'AUSENTE']);
  });
});

describe('5. encerrarPendente estendido (antes de a conferência terminar)', () => {
  it('cancela em Aguardando conferência e marca extraviada em Em conferência (soltando a trava); em Aguardando NF, só depois de reabrir a conferência', async () => {
    const chegou = await criarDevolucaoChegada(db, operador);
    await encerrarPendente(db, chegou.id, 'CANCELADA', 'Cliente desistiu', gestor, AGORA);
    expect(await linhaDevolucao(chegou.id)).toMatchObject({ status: 'CANCELADA' });
    expect(await ultimoEvento(chegou.id, 'cancelada')).toMatchObject({
      de: 'AGUARDANDO_CONFERENCIA',
      para: 'CANCELADA',
      dados: { motivo: 'Cliente desistiu', antes: { status: 'AGUARDANDO_CONFERENCIA' }, depois: { status: 'CANCELADA' } },
    });

    const conferindo = await criarDevolucaoEmConferencia(db, operador);
    await encerrarPendente(db, conferindo.id, 'EXTRAVIADA', 'Sumiu na bancada', gestor, AGORA);
    expect(await linhaDevolucao(conferindo.id)).toMatchObject({ status: 'EXTRAVIADA', conferenteId: null, conferenciaIniciadaEm: null });

    const aguardandoNf = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    for (const para of ['CANCELADA', 'EXTRAVIADA'] as const) {
      await expect(encerrarPendente(db, aguardandoNf.id, para, 'O ML cancelou', gestor, AGORA)).rejects.toThrow(
        'Para cancelar uma devolução já conferida, reabra a conferência primeiro.',
      );
    }
    expect(await linhaDevolucao(aguardandoNf.id)).toMatchObject({ status: 'AGUARDANDO_NF' });
    await reabrirConferencia(db, aguardandoNf.id, gestor, AGORA);
    await encerrarPendente(db, aguardandoNf.id, 'CANCELADA', 'O ML cancelou', gestor, AGORA);
    expect(await linhaDevolucao(aguardandoNf.id)).toMatchObject({ status: 'CANCELADA' });
  });

  it('recusa depois da NF (em processamento, autorizada ou concluída)', async () => {
    const processando = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    await notaDeDevolucao(processando.id, 'PROCESSANDO');
    await expect(encerrarPendente(db, processando.id, 'CANCELADA', 'Tarde demais', gestor, AGORA)).rejects.toThrow(
      'Para cancelar uma devolução já conferida, reabra a conferência primeiro.',
    );
    await expect(reabrirConferencia(db, processando.id, gestor, AGORA)).rejects.toThrow('A NF de devolução está em processamento: espere o resultado antes de corrigir.');
    const concluida = await depoisDaNf([{ destino: 'BOM' }]);
    await expect(encerrarPendente(db, concluida.id, 'CANCELADA', 'Tarde demais', gestor, AGORA)).rejects.toThrow(
      'Só dá para cancelar ou marcar como extraviada uma devolução Pendente de chegada, em Aguardando conferência, Em conferência, Aguardando análise do Gestor ou Aguardando guardar.',
    );
  });
});

describe('6. apagarDevolucao e restaurarDevolucao', () => {
  it('grava quem e quando apagou, solta a trava e esconde a contestação; restaurar limpa a marca e o status fica o mesmo', async () => {
    const dev = await criarDevolucaoEmConferencia(db, operador, { canal: 'MERCADO_LIVRE' });
    await db.insert(contestacoesCanal).values({ devolucaoId: dev.id, motivoCanal: 'SRF2', mensagem: 'Teste da contestação' });
    expect(await listarContestacoes(db, await escopoPadraoTeste(db), 'AGUARDANDO_GESTOR', AGORA)).toHaveLength(1);
    await expect(apagarDevolucao(db, dev.id, gestor, AGORA)).resolves.toEqual({ aviso: null });
    expect(await linhaDevolucao(dev.id)).toMatchObject({
      apagadaEm: AGORA,
      apagadaPor: gestor.id,
      status: 'AGUARDANDO_CONFERENCIA',
      conferenteId: null,
      conferenciaIniciadaEm: null,
    });
    expect(await listarContestacoes(db, await escopoPadraoTeste(db), 'AGUARDANDO_GESTOR', AGORA)).toEqual([]);
    expect(await contestacaoDe(dev.id)).not.toBeNull();
    expect(await ultimoEvento(dev.id, 'devolucao_apagada')).toMatchObject({
      de: 'EM_CONFERENCIA',
      para: 'AGUARDANDO_CONFERENCIA',
      usuarioNome: gestor.nome,
      dados: { antes: { status: 'EM_CONFERENCIA', apagadaEm: null }, depois: { status: 'AGUARDANDO_CONFERENCIA' } },
    });
    await expect(apagarDevolucao(db, dev.id, gestor, AGORA)).rejects.toThrow('Esta devolução já está apagada.');

    await restaurarDevolucao(db, dev.id, gestor, AGORA);
    expect(await linhaDevolucao(dev.id)).toMatchObject({ apagadaEm: null, apagadaPor: null, status: 'AGUARDANDO_CONFERENCIA' });
    expect(await listarContestacoes(db, await escopoPadraoTeste(db), 'AGUARDANDO_GESTOR', AGORA)).toHaveLength(1);
    expect(await ultimoEvento(dev.id, 'devolucao_restaurada')).toMatchObject({ usuarioNome: gestor.nome, dados: { antes: { apagadaPor: gestor.id } } });
    await expect(restaurarDevolucao(db, dev.id, gestor, AGORA)).rejects.toThrow('Esta devolução não está apagada.');
  });

  it('funciona numa devolução do ML e restaurar não mexe no status', async () => {
    const dev = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }] });
    await apagarDevolucao(db, dev.id, gestor, AGORA);
    await restaurarDevolucao(db, dev.id, gestor, AGORA);
    expect(await linhaDevolucao(dev.id)).toMatchObject({ status: 'AGUARDANDO_NF', apagadaEm: null, origem: 'API' });
  });

  it('recusa com NF de devolução autorizada ou em processamento e com unidade em lote', async () => {
    const autorizada = await depoisDaNf([{ destino: 'BOM' }]);
    await expect(apagarDevolucao(db, autorizada.id, gestor, AGORA)).rejects.toThrow(
      'A devolução tem NF de devolução autorizada: o Fiscal cancela a NF antes.',
    );
    const processando = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    await notaDeDevolucao(processando.id, 'PROCESSANDO');
    await expect(apagarDevolucao(db, processando.id, gestor, AGORA)).rejects.toThrow(
      'A NF de devolução está em processamento: espere o resultado antes de corrigir.',
    );
    // NF cancelada com a unidade presa num lote que já andou (decisão 13): a devolução volta a Aguardando NF.
    const fornecedor = await criarFornecedorCompletoTeste(db);
    const presa = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'PROBLEMA' }] });
    const lote = await criarLoteTeste(db, { fornecedorId: fornecedor.id, status: 'ENVIADO', itemIds: [presa.itens[0].id] });
    await expect(apagarDevolucao(db, presa.id, gestor, AGORA)).rejects.toThrow(
      `A unidade 1 está no lote ${lote.codigo} (Enviado): não dá para apagar a devolução enquanto ela estiver num lote.`,
    );
  });

  it('depois dos 90 dias em Apagadas não restaura mais (a tarefa diária está apagando os arquivos)', async () => {
    const dev = await criarDevolucaoTeste(db, operador);
    await apagarDevolucao(db, dev.id, gestor, AGORA);
    const noPrazo = new Date(AGORA.getTime() + 89 * 24 * 60 * 60 * 1000);
    const vencido = new Date(AGORA.getTime() + 90 * 24 * 60 * 60 * 1000);
    await expect(restaurarDevolucao(db, dev.id, gestor, vencido)).rejects.toThrow('O prazo de 90 dias em Apagadas acabou: ela está sendo apagada de vez e não volta.');
    expect((await linhaDevolucao(dev.id)).apagadaEm).toEqual(AGORA);
    await expect(restaurarDevolucao(db, dev.id, gestor, noPrazo)).resolves.toEqual({ aviso: null });
  });

  it('restaurar avisa quando o pedido ganhou outra devolução em andamento enquanto ela estava apagada', async () => {
    const dev = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE', pedido: 'SHP-RESTAURAR' });
    await apagarDevolucao(db, dev.id, gestor, AGORA);
    const nova = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE', pedido: 'SHP-RESTAURAR' });
    await expect(restaurarDevolucao(db, dev.id, gestor, AGORA)).resolves.toEqual({
      aviso: `O pedido SHP-RESTAURAR também está na devolução ${nova.codigo}, em andamento.`,
    });
  });
});

describe('7. perfil: só o Gestor corrige', () => {
  it('Operador e Fiscal recebem erro em todas as correções', async () => {
    const dev = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    const chegou = await criarDevolucaoChegada(db, operador);
    for (const quem of [operador, fiscal]) {
      await expect(trocarDestinoItem(db, dev.id, dev.itens[0].id, 'PROBLEMA', 'AVARIADO', quem, AGORA)).rejects.toThrow('Só o Gestor troca o estoque de uma unidade.');
      await expect(reabrirConferencia(db, dev.id, quem, AGORA)).rejects.toThrow('Só o Gestor reabre a conferência.');
      await expect(desfazerChegada(db, chegou.id, quem, AGORA)).rejects.toThrow('Só o Gestor desfaz a chegada.');
      await expect(corrigirDados(db, dev.id, { observacao: 'x' }, quem, AGORA)).rejects.toThrow('Só o Gestor corrige os dados da devolução.');
      await expect(encerrarPendente(db, chegou.id, 'CANCELADA', 'Cliente desistiu', quem, AGORA)).rejects.toThrow(
        'Só o Gestor cancela ou marca como extraviada uma devolução.',
      );
      await expect(apagarDevolucao(db, dev.id, quem, AGORA)).rejects.toThrow('Só o Gestor apaga devoluções.');
      await expect(restaurarDevolucao(db, dev.id, quem, AGORA)).rejects.toThrow('Só o Gestor restaura devoluções.');
    }
    expect(await linhaDevolucao(dev.id)).toMatchObject({ status: 'AGUARDANDO_NF', apagadaEm: null });
    expect(await linhaDevolucao(chegou.id)).toMatchObject({ status: 'AGUARDANDO_CONFERENCIA' });
  });
});

describe('(E29) ML: o "OK" e a contestação acompanham as correções', () => {
  let conector: ConectorMLMemoria;
  beforeEach(() => {
    conector = new ConectorMLMemoria();
    definirConectorParaTestes('MERCADO_LIVRE', conector);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    definirConectorParaTestes('MERCADO_LIVRE', null);
  });

  const pendente = async (id: string) =>
    (await db.select({ r: reclamacoesMl.respostaPendente }).from(reclamacoesMl).where(eq(reclamacoesMl.devolucaoId, id)))[0]?.r ?? null;
  const tarefasResultado = () => fila.enviadas.filter((e) => e.nome === 'ml.enviar-resultado');
  const PROBLEMA: EntradaItem = { ...BOM, decisao: 'PROBLEMA', motivo: 'AVARIADO' };

  /** Conferida na bancada, com o vínculo do ML: a conclusão enfileira o resultado. */
  async function conferidaML(decisoes: ('BOM' | 'PROBLEMA')[]) {
    const c = await criarDevolucaoEmConferencia(db, operador, { canal: 'MERCADO_LIVRE', itens: [{ sku: 'A', quantidade: decisoes.length }] });
    const marca = randomUUID().slice(0, 8);
    await db.update(devolucoes).set({ devolucaoExternaId: `RET-${marca}`, reclamacaoId: `CLM-${marca}` }).where(eq(devolucoes.id, c.id));
    for (const [i, id] of c.itens.entries()) await salvarItem(db, c.id, id, { ...(decisoes[i] === 'BOM' ? BOM : PROBLEMA), serial: `SN-${i + 1}` }, operador);
    await criarEvidenciasCompletas(db, c.id, c.itens);
    await concluirConferencia(db, c.id, operador, AGORA);
    return c;
  }
  /** Reabre (Gestor), muda o que vier e conclui de novo (Operador). */
  async function conferirDeNovo(c: { id: string; itens: string[] }, mudancas: Record<number, EntradaItem> = {}) {
    await reabrirConferencia(db, c.id, gestor, AGORA);
    await iniciarConferencia(db, c.id, operador, AGORA);
    for (const [i, entrada] of Object.entries(mudancas)) await salvarItem(db, c.id, c.itens[Number(i)], entrada, operador);
    await concluirConferencia(db, c.id, operador, AGORA);
  }

  it('bitbrain: Bom → Problema com o "OK" só pendente tira o OK de "Respostas para dar no ML" e abre a contestação; Problema → Bom põe o OK de volta pela fila', async () => {
    usarModoBitbrain();
    const dev = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }, { destino: 'BOM' }] });
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('ok_pendente_manual');
    await expect(trocarDestinoItem(db, dev.id, dev.itens[0].id, 'PROBLEMA', 'AVARIADO', gestor, AGORA)).resolves.toEqual({ aviso: null });
    expect(await pendente(dev.id)).toBeNull();
    expect(await listarOkPendentes(db, await escopoPadraoTeste(db), AGORA)).toEqual([]);
    expect(await contestacaoDe(dev.id)).toMatchObject({ status: 'AGUARDANDO_GESTOR' });
    expect(await ultimoEvento(dev.id, 'ml_ok_pendente_descartado')).toMatchObject({
      dados: { antes: { respostaPendente: 'OK' }, depois: { respostaPendente: null } },
    });

    await trocarDestinoItem(db, dev.id, dev.itens[0].id, 'BOM', null, gestor, AGORA);
    expect(await contestacaoDe(dev.id)).toBeNull();
    expect(tarefasResultado()).toEqual([expect.objectContaining({ dados: { devolucaoId: dev.id }, opcoes: expect.objectContaining({ chaveUnica: `${dev.id}:troca:2` }) })]);
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('ok_pendente_manual');
    expect(await pendente(dev.id)).toBe('OK');
    expect((await listarOkPendentes(db, await escopoPadraoTeste(db), AGORA)).map((o) => o.codigo)).toEqual([dev.codigo]);
  });

  it('Bom → Problema com o "OK" já dado no ML (respondido à mão ou enviado pela API): a contestação abre, como a E29 manda, e a tela avisa', async () => {
    usarModoBitbrain();
    const aMao = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }] });
    await processarResultadoConferencia(db, aMao.id, AGORA);
    await marcarOkRespondido(db, aMao.id, gestor, AGORA);
    expect((await trocarDestinoItem(db, aMao.id, aMao.itens[0].id, 'PROBLEMA', 'AVARIADO', gestor, AGORA)).aviso).toBe(AVISOS_CORRECAO.ok_enviado);
    expect(await contestacaoDe(aMao.id)).toMatchObject({ status: 'AGUARDANDO_GESTOR' });
    expect(await ultimoEvento(aMao.id, 'ml_resultado_divergente')).toMatchObject({ dados: { motivo: 'contestacao_depois_do_ok' } });
    expect(await pendente(aMao.id)).toBeNull();

    vi.unstubAllEnvs();
    const pelaApi = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }] });
    expect(await processarResultadoConferencia(db, pelaApi.id, AGORA)).toBe('ok_enviado');
    expect((await trocarDestinoItem(db, pelaApi.id, pelaApi.itens[0].id, 'PROBLEMA', 'USADO', gestor, AGORA)).aviso).toBe(AVISOS_CORRECAO.ok_enviado);
    expect(await contestacaoDe(pelaApi.id)).toMatchObject({ status: 'AGUARDANDO_GESTOR' });
  });

  it('bitbrain: reabrir com o "OK" pendente o tira da lista; a nova conclusão sem problema o põe de volta, e com problema abre só a contestação', async () => {
    usarModoBitbrain();
    const dev = await conferidaML(['BOM', 'BOM']);
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('ok_pendente_manual');
    await reabrirConferencia(db, dev.id, gestor, AGORA);
    expect(await pendente(dev.id)).toBeNull();
    expect(await ultimoEvento(dev.id, 'conferencia_reaberta')).toMatchObject({
      dados: { antes: { respostaPendente: 'OK' }, depois: { respostaPendente: null } },
    });
    // A tarefa antiga que roda agora não faz nada: a conferência está aberta de novo.
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('fora_da_etapa');
    await iniciarConferencia(db, dev.id, operador, AGORA);
    await concluirConferencia(db, dev.id, operador, AGORA);
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('ok_pendente_manual');
    expect(await pendente(dev.id)).toBe('OK');

    await conferirDeNovo(dev, { 1: { ...PROBLEMA, serial: 'SN-2' } });
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('contestacao_criada');
    expect(await pendente(dev.id)).toBeNull();
    expect(await listarOkPendentes(db, await escopoPadraoTeste(db), AGORA)).toEqual([]);
  });

  it('bitbrain: desfazer a chegada com o "OK" pendente também o tira da lista', async () => {
    usarModoBitbrain();
    const dev = await conferidaML(['BOM']);
    await processarResultadoConferencia(db, dev.id, AGORA);
    await desfazerChegada(db, dev.id, gestor, AGORA);
    expect(await pendente(dev.id)).toBeNull();
    expect(await ultimoEvento(dev.id, 'chegada_desfeita')).toMatchObject({
      dados: { antes: { respostaPendente: 'OK' }, depois: { respostaPendente: null } },
    });
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('fora_da_etapa');
    expect(await pendente(dev.id)).toBeNull();
  });

  it('a tarefa do resultado que roda depois de desfazer a chegada não manda o "OK" ao ML', async () => {
    const dev = await conferidaML(['BOM']);
    await desfazerChegada(db, dev.id, gestor, AGORA);
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('fora_da_etapa');
    expect(conector.enviados).toEqual([]);
  });

  it('com a contestação já enviada, a nova conclusão sem problema não manda (nem pendura) o "OK"; o histórico registra a divergência', async () => {
    const dev = await conferidaML(['BOM', 'PROBLEMA']);
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('contestacao_criada');
    await db.update(contestacoesCanal).set({ status: 'ENVIADA', revisadoPor: gestor.id, enviadaEm: AGORA }).where(eq(contestacoesCanal.devolucaoId, dev.id));
    await conferirDeNovo(dev, { 1: { ...BOM, serial: 'SN-2' } });
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('ok_bloqueado_contestacao');
    expect(conector.enviados).toEqual([]);
    expect(await ultimoEvento(dev.id, 'ml_resultado_divergente')).toMatchObject({ dados: { motivo: 'ok_com_contestacao' } });
    usarModoBitbrain();
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('ok_bloqueado_contestacao');
    expect(await pendente(dev.id)).toBeNull();
    expect((await listarEventos(db, 'devolucao', dev.id)).filter((e) => e.acao === 'ml_resultado_divergente')).toHaveLength(1);
  });

  it('reabrir e desfazer avisam quando o "OK" já foi dado no ML', async () => {
    const dev = await conferidaML(['BOM']);
    expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('ok_enviado');
    await expect(reabrirConferencia(db, dev.id, gestor, AGORA)).resolves.toEqual({ aviso: AVISOS_CORRECAO.ok_enviado });
    await expect(desfazerChegada(db, dev.id, gestor, AGORA)).resolves.toEqual({ aviso: AVISOS_CORRECAO.ok_enviado });
  });

  describe('cancelar ou marcar como extraviada leva as pendências do ML junto (a conferência já conferida é reaberta antes)', () => {
    /** Conferida e com o resultado já processado; para cancelar, o Gestor reabre a conferência antes. */
    async function conferidaEProcessada(decisoes: ('BOM' | 'PROBLEMA')[]) {
      const dev = await conferidaML(decisoes);
      await processarResultadoConferencia(db, dev.id, AGORA);
      return dev;
    }

    it('em Aguardando NF o servidor recusa e manda reabrir a conferência; depois de reabrir, a contestação que esperava o Gestor já saiu e cancelar funciona', async () => {
      const dev = await conferidaEProcessada(['BOM', 'PROBLEMA']);
      const aberta = await contestacaoDe(dev.id);
      await expect(encerrarPendente(db, dev.id, 'CANCELADA', 'Cliente desistiu', gestor, AGORA)).rejects.toThrow(
        'Para cancelar uma devolução já conferida, reabra a conferência primeiro.',
      );
      expect(await contestacaoDe(dev.id)).toMatchObject({ id: aberta?.id });
      await reabrirConferencia(db, dev.id, gestor, AGORA);
      expect(await contestacaoDe(dev.id)).toBeNull();
      await expect(encerrarPendente(db, dev.id, 'CANCELADA', 'Cliente desistiu', gestor, AGORA)).resolves.toEqual({ aviso: null });
      expect(await listarContestacoes(db, await escopoPadraoTeste(db), 'AGUARDANDO_GESTOR', AGORA)).toEqual([]);
    });

    it('bitbrain: reabrir já tira o "OK" só pendente de "Respostas para dar no ML"; cancelar não o devolve', async () => {
      usarModoBitbrain();
      const dev = await conferidaML(['BOM']);
      expect(await processarResultadoConferencia(db, dev.id, AGORA)).toBe('ok_pendente_manual');
      expect(await pendente(dev.id)).toBe('OK');
      await reabrirConferencia(db, dev.id, gestor, AGORA);
      await encerrarPendente(db, dev.id, 'EXTRAVIADA', 'Perdido pela transportadora', gestor, AGORA);
      expect(await pendente(dev.id)).toBeNull();
      expect(await listarOkPendentes(db, await escopoPadraoTeste(db))).toEqual([]);
      expect(await ultimoEvento(dev.id, 'ml_ok_pendente_descartado')).toMatchObject({ dados: { motivo: 'Conferência reaberta pelo Gestor.' } });
    });

    it('a contestação já enviada ao ML fica e a tela recebe o aviso', async () => {
      const dev = await conferidaEProcessada(['BOM', 'PROBLEMA']);
      await db.update(contestacoesCanal).set({ status: 'ENVIADA', revisadoPor: gestor.id, enviadaEm: AGORA }).where(eq(contestacoesCanal.devolucaoId, dev.id));
      await reabrirConferencia(db, dev.id, gestor, AGORA);
      await expect(encerrarPendente(db, dev.id, 'CANCELADA', 'Cliente desistiu', gestor, AGORA)).resolves.toEqual({ aviso: AVISOS_CORRECAO.contestacao_enviada });
      expect(await contestacaoDe(dev.id)).toMatchObject({ status: 'ENVIADA' });
    });

    it('com o envio da contestação pedido (na fila), ela sai junto, o evento registra e o aviso diz que o envio não vai', async () => {
      const dev = await conferidaEProcessada(['BOM', 'PROBLEMA']);
      await reabrirConferencia(db, dev.id, gestor, AGORA);
      // Estado de corrida: o Gestor pediu o envio de uma contestação nova no mesmo instante da reabertura.
      await db.insert(contestacoesCanal).values({ devolucaoId: dev.id, motivoCanal: 'SRF2', mensagem: 'Teste', revisadoPor: gestor.id });
      const pedida = await contestacaoDe(dev.id);
      await expect(encerrarPendente(db, dev.id, 'EXTRAVIADA', 'Perdido', gestor, AGORA)).resolves.toEqual({ aviso: AVISOS_CORRECAO.contestacao_pedida_cancelada });
      expect(await contestacaoDe(dev.id)).toBeNull();
      expect((await ultimoEvento(dev.id, 'extraviada'))?.dados).toMatchObject({ contestacaoDescartada: pedida?.id, contestacaoDescartadaEnvioPedido: true });
      expect(await listarContestacoes(db, await escopoPadraoTeste(db), 'AGUARDANDO_GESTOR', AGORA)).toEqual([]);
    });

    it('sem pendência no ML, o aviso é nulo; a contestação que FALHOU sai junto, com o registro no evento', async () => {
      const sem = await criarDevolucaoChegada(db, operador);
      await expect(encerrarPendente(db, sem.id, 'CANCELADA', 'Cliente desistiu', gestor, AGORA)).resolves.toEqual({ aviso: null });

      const dev = await conferidaEProcessada(['BOM', 'PROBLEMA']);
      const falhada = await contestacaoDe(dev.id);
      await db
        .update(contestacoesCanal)
        .set({ status: 'FALHOU', revisadoPor: gestor.id, erro: 'O Mercado Livre recusou o envio' })
        .where(eq(contestacoesCanal.devolucaoId, dev.id));
      await expect(reabrirConferencia(db, dev.id, gestor, AGORA)).resolves.toEqual({ aviso: AVISOS_CORRECAO.contestacao_falhou });
      await expect(encerrarPendente(db, dev.id, 'CANCELADA', 'Cliente desistiu', gestor, AGORA)).resolves.toEqual({ aviso: null });
      expect(await contestacaoDe(dev.id)).toBeNull();
      expect((await ultimoEvento(dev.id, 'cancelada'))?.dados).toMatchObject({ contestacaoDescartada: falhada?.id, contestacaoDescartadaFalhou: true });
      expect(await listarContestacoes(db, await escopoPadraoTeste(db), 'FALHOU', AGORA)).toEqual([]);
    });

    it('"Enviar ao ML" recusa a contestação de uma devolução cancelada ou extraviada (inclusive a que sobrou de antes)', async () => {
      const dev = await conferidaML(['BOM', 'PROBLEMA']);
      await processarResultadoConferencia(db, dev.id, AGORA);
      const aberta = await contestacaoDe(dev.id);
      const revisao = { motivo: 'SRF2', mensagem: 'Chegou quebrado, veja as fotos.', evidencias: [] };
      for (const status of ['CANCELADA', 'EXTRAVIADA'] as const) {
        await db.update(devolucoes).set({ status }).where(eq(devolucoes.id, dev.id));
        await expect(revisarEEnviar(db, fila, aberta!.id, revisao, gestor, AGORA)).rejects.toThrow(
          `A devolução está ${status === 'CANCELADA' ? 'cancelada' : 'extraviada'}: a contestação dela não vai ao Mercado Livre.`,
        );
      }
      expect(await contestacaoDe(dev.id)).toMatchObject({ status: 'AGUARDANDO_GESTOR', revisadoPor: null });
      expect(fila.enviadas.filter((e) => e.nome === 'ml.enviar-contestacao')).toEqual([]);
    });
  });

  // (revisão da E29) A tarefa decide com a devolução travada: a correção que comitou antes é vista, a que chega depois espera.
  describe('a tarefa do resultado × as correções do Gestor', () => {
    const eventosDoOk = async (id: string) => (await listarEventos(db, 'devolucao', id)).filter((e) => e.acao === 'ml_resultado_ok_enviado');

    it('o "OK" no meio do envio: reabrir e desfazer esperam a tarefa terminar e depois avisam que o "OK" foi dado', async () => {
      for (const corrigir of [reabrirConferencia, desfazerChegada]) {
        const dev = await conferidaML(['BOM']);
        let liberar!: () => void;
        const entrou = new Promise<void>((resolve) => (conector.aoComecarEnvio = resolve));
        conector.esperarEnvio = new Promise<void>((resolve) => (liberar = resolve));
        const tarefa = processarResultadoConferencia(db, dev.id, AGORA);
        await entrou;
        let terminou = false;
        const correcao = corrigir(db, dev.id, gestor, AGORA).then((r) => {
          terminou = true;
          return r;
        });
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(terminou).toBe(false);
        expect((await linhaDevolucao(dev.id)).status).toBe('AGUARDANDO_NF');
        liberar();
        expect(await tarefa).toBe('ok_enviado');
        await expect(correcao).resolves.toEqual({ aviso: AVISOS_CORRECAO.ok_enviado });
        expect(await eventosDoOk(dev.id)).toHaveLength(1);
        conector.aoComecarEnvio = null;
        conector.esperarEnvio = null;
      }
    });

    it('a tarefa que chega depois de reabrir (ou de desfazer) já comitado não manda o "OK" de uma conferência reaberta', async () => {
      for (const corrigir of [reabrirConferencia, desfazerChegada]) {
        const dev = await conferidaML(['BOM']);
        const [correcao, tarefa] = await emCorrida<unknown>(
          dev.id,
          [() => corrigir(db, dev.id, gestor, AGORA), () => processarResultadoConferencia(db, dev.id, AGORA)],
          150,
        );
        expect(correcao.status).toBe('fulfilled');
        expect(tarefa).toEqual({ status: 'fulfilled', value: 'fora_da_etapa' });
        expect(await eventosDoOk(dev.id)).toHaveLength(0);
      }
      expect(conector.enviados).toEqual([]);
    });

    it('bitbrain: a tarefa que chega depois de reabrir não põe o "OK" pendente em "Respostas para dar no ML"', async () => {
      usarModoBitbrain();
      const dev = await conferidaML(['BOM']);
      const [correcao, tarefa] = await emCorrida<unknown>(
        dev.id,
        [() => reabrirConferencia(db, dev.id, gestor, AGORA), () => processarResultadoConferencia(db, dev.id, AGORA)],
        150,
      );
      expect(correcao.status).toBe('fulfilled');
      expect(tarefa).toEqual({ status: 'fulfilled', value: 'fora_da_etapa' });
      expect(await pendente(dev.id)).toBeNull();
    });

    it('a tarefa que chega depois de a unidade ir para o Estoque Problema vê a contestação e não manda o "OK"', async () => {
      const dev = await conferidaML(['BOM', 'BOM']);
      const [troca, tarefa] = await emCorrida<unknown>(
        dev.id,
        [() => trocarDestinoItem(db, dev.id, dev.itens[0], 'PROBLEMA', 'AVARIADO', gestor, AGORA), () => processarResultadoConferencia(db, dev.id, AGORA)],
        150,
      );
      expect(troca.status).toBe('fulfilled');
      expect(tarefa).toEqual({ status: 'fulfilled', value: 'contestacao_existente' });
      expect(conector.enviados).toEqual([]);
      expect(await eventosDoOk(dev.id)).toHaveLength(0);
      expect(await contestacaoDe(dev.id)).toMatchObject({ status: 'AGUARDANDO_GESTOR' });
    });

    it('bitbrain: o mesmo com a troca de estoque: nenhum "OK" pendente', async () => {
      usarModoBitbrain();
      const dev = await conferidaML(['BOM', 'BOM']);
      const [troca, tarefa] = await emCorrida<unknown>(
        dev.id,
        [() => trocarDestinoItem(db, dev.id, dev.itens[0], 'PROBLEMA', 'AVARIADO', gestor, AGORA), () => processarResultadoConferencia(db, dev.id, AGORA)],
        150,
      );
      expect(troca.status).toBe('fulfilled');
      expect(tarefa).toEqual({ status: 'fulfilled', value: 'contestacao_existente' });
      expect(await pendente(dev.id)).toBeNull();
    });
  });
});

/** (revisão da E29) Corrida com a ordem certa: a linha da devolução fica presa numa transação de fora até as duas começarem. */
async function emCorrida<T>(devolucaoId: string, operacoes: (() => Promise<T>)[], intervaloMs = 0) {
  let soltar!: () => void;
  const segurar = new Promise<void>((resolve) => (soltar = resolve));
  let travou!: () => void;
  const jaTravou = new Promise<void>((resolve) => (travou = resolve));
  const externa = sql.begin(async (tx) => {
    await tx`select id from devolucoes where id = ${devolucaoId} for update`;
    travou();
    await segurar;
  });
  await jaTravou;
  // Com `intervaloMs`, cada uma começa depois da anterior (a fila de espera da linha é por ordem de chegada).
  const iniciadas: Promise<T>[] = [];
  for (const o of operacoes) {
    iniciadas.push(o());
    if (intervaloMs > 0) await new Promise((resolve) => setTimeout(resolve, intervaloMs));
  }
  const resultados = Promise.allSettled(iniciadas);
  await new Promise((resolve) => setTimeout(resolve, 400));
  soltar();
  await externa;
  return resultados;
}

describe('(revisão da E29) correções ao mesmo tempo que outra gravação', () => {
  it('desfazer a chegada × o Operador concluindo a conferência: o fim é sempre o desfeito, com um evento só', async () => {
    const c = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'A', quantidade: 2 }] });
    for (const id of c.itens) await salvarItem(db, c.id, id, BOM, operador);
    await criarEvidenciasCompletas(db, c.id, c.itens);
    const [desfazer, concluir] = await emCorrida<unknown>(c.id, [
      () => desfazerChegada(db, c.id, gestor, AGORA),
      () => concluirConferencia(db, c.id, operador, AGORA),
    ]);
    expect(desfazer.status).toBe('fulfilled');
    if (concluir.status === 'rejected') expect(String(concluir.reason)).toContain('não está aberta por você');
    expect(await linhaDevolucao(c.id)).toMatchObject({ status: 'PENDENTE_CHEGADA', conferenteId: null, conferidaEm: null, recebidaEm: null });
    expect((await itensDe(c.id)).map((i) => [i.status, i.destino, i.motivo, i.produtoRecebidoId])).toEqual([
      ['PENDENTE', null, null, null],
      ['PENDENTE', null, null, null],
    ]);
    expect(await db.select().from(evidencias).where(eq(evidencias.devolucaoId, c.id))).toEqual([]);
    expect((await listarEventos(db, 'devolucao', c.id)).filter((e) => e.acao === 'chegada_desfeita')).toHaveLength(1);
  });

  it('dois Gestores trocam a mesma unidade para o Problema depois da NF: uma vale, a outra é recusada; um evento e o lote certo', async () => {
    const fornecedor = await criarFornecedorCompletoTeste(db);
    const produto = await criarProdutoDoFornecedorTeste(db, { cnpjFornecedor: fornecedor.cnpj });
    const dev = await depoisDaNf([{ destino: 'BOM', produtoId: produto.id }]);
    const outroGestor = await criarUsuarioTeste(db, 'GESTOR');
    const resultados = await emCorrida(dev.id, [
      () => trocarDestinoItem(db, dev.id, dev.itens[0].id, 'PROBLEMA', 'AVARIADO', gestor, AGORA),
      () => trocarDestinoItem(db, dev.id, dev.itens[0].id, 'PROBLEMA', 'AVARIADO', outroGestor, AGORA),
    ]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const recusa = resultados.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(String(recusa?.reason)).toContain('A unidade 1 já está no Estoque Problema com este motivo.');
    expect((await listarEventos(db, 'devolucao', dev.id)).filter((e) => e.acao === 'destino_trocado')).toHaveLength(1);
    const item = await linhaItem(dev.itens[0].id);
    const [aberto] = await db.select().from(lotes).where(and(eq(lotes.fornecedorId, fornecedor.id), eq(lotes.status, 'ABERTO')));
    expect(item).toMatchObject({ status: 'EM_LOTE', loteId: aberto.id, destino: 'PROBLEMA', motivo: 'AVARIADO' });
    expect(await db.select().from(lotes).where(eq(lotes.fornecedorId, fornecedor.id))).toHaveLength(1);
  });
});

// (revisão da E29) A tarefa do resultado segura a linha enquanto fala com o ML: a correção do Gestor espera pouco e diz por quê.
describe('(revisão da E29) a linha presa pela tarefa do resultado: a correção do Gestor não fica pendurada', () => {
  const MENSAGEM = 'Esta devolução está enviando o resultado ao ML. Tente de novo em instantes.';

  async function comLinhaPresa<T>(devolucaoId: string, corpo: () => Promise<T>): Promise<T> {
    let soltar!: () => void;
    const segurar = new Promise<void>((resolve) => (soltar = resolve));
    let travou!: () => void;
    const jaTravou = new Promise<void>((resolve) => (travou = resolve));
    const externa = sql.begin(async (tx) => {
      await tx`select id from devolucoes where id = ${devolucaoId} for update`;
      travou();
      await segurar;
    });
    await jaTravou;
    try {
      return await corpo();
    } finally {
      soltar();
      await externa;
    }
  }

  beforeEach(() => definirEsperaDaLinhaParaTestes(300));
  afterEach(() => definirEsperaDaLinhaParaTestes());

  it('reabrir, desfazer, trocar o estoque, cancelar, apagar e corrigir dados dizem a mensagem em vez de pendurar', async () => {
    const dev = await criarDevolucaoNoEstoqueTeste(db, operador, { unidades: [{ destino: 'BOM' }] });
    const noInicio = await linhaDevolucao(dev.id);
    const chamadas: [string, () => Promise<unknown>][] = [
      ['reabrir', () => reabrirConferencia(db, dev.id, gestor, AGORA)],
      ['desfazer', () => desfazerChegada(db, dev.id, gestor, AGORA)],
      ['trocar o estoque', () => trocarDestinoItem(db, dev.id, dev.itens[0].id, 'PROBLEMA', 'AVARIADO', gestor, AGORA)],
      ['cancelar', () => encerrarPendente(db, dev.id, 'CANCELADA', 'Cliente desistiu', gestor, AGORA)],
      ['apagar', () => apagarDevolucao(db, dev.id, gestor, AGORA)],
      ['corrigir dados', () => corrigirDados(db, dev.id, { observacao: 'nova' }, gestor, AGORA)],
    ];
    await comLinhaPresa(dev.id, async () => {
      for (const [nome, chamar] of chamadas) {
        const inicio = Date.now();
        await expect(chamar(), nome).rejects.toThrow(MENSAGEM);
        expect(Date.now() - inicio, nome).toBeLessThan(3000);
      }
    });
    // Nada mudou, e depois de a linha ser solta a mesma correção funciona.
    expect(await linhaDevolucao(dev.id)).toMatchObject({ status: noInicio.status, observacoes: noInicio.observacoes, apagadaEm: null });
    await expect(reabrirConferencia(db, dev.id, gestor, AGORA)).resolves.toEqual({ aviso: null });
  });

  it('restaurar uma apagada também diz a mensagem', async () => {
    const dev = await criarDevolucaoChegada(db, operador);
    await apagarDevolucao(db, dev.id, gestor, AGORA);
    await comLinhaPresa(dev.id, () => expect(restaurarDevolucao(db, dev.id, gestor, AGORA)).rejects.toThrow(MENSAGEM));
  });

  it('o lock_timeout vale só para a linha da devolução: depois dela as outras esperas da transação seguem sem limite', async () => {
    const dev = await criarDevolucaoChegada(db, operador);
    const configuracao = await db.transaction(async (tx) => {
      await travandoComEsperaCurta(tx, () => tx.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.id, dev.id)).for('update'));
      const [r] = await tx.execute<{ lock_timeout: string }>(sqlDrizzle`select current_setting('lock_timeout') as lock_timeout`);
      return r.lock_timeout;
    });
    expect(configuracao).toBe('0');
  });
});
