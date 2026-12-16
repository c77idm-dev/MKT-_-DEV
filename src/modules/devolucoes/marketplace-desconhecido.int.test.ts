import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { devolucoes, eventosHistorico, itensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { concluirConferencia } from '@/modules/conferencia/concluir';
import { iniciarConferencia } from '@/modules/conferencia/trava';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { processarResultadoConferencia } from '@/modules/mercado-livre/resultado';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarProdutoTeste, criarUsuarioTeste, empresaPadraoTeste, vincularUsuarioEmpresa } from '../../../tests/helpers/fabricas';
import { criarEvidenciasCompletas } from '../../../tests/helpers/fabricas-conferencia';
import { CANAIS, type Canal } from './dominio';
import { identificarDevolucao } from './excecoes';
import { criarNaoIdentificada, receberPorRastreio } from './recebimento';

// (E34) Estes testes concluem pela conferência do fluxo ANTIGO: as devoluções nascem no 1 qualquer que seja a chave
// FLUXO_DAS_NOVAS do ambiente. O fluxo novo tem os próprios testes (conferencia/fluxo-v2, bancada/fila e os e2e).
vi.mock('@/modules/devolucoes/dominio', async (original) => ({ ...(await original<typeof import('@/modules/devolucoes/dominio')>()), FLUXO_DAS_NOVAS: 1 }));

// (extra, E31) Pacote desconhecido com o marketplace escolhido pelo Operador: os mesmos passos de qualquer devolução, sem
// chamar o Mercado Livre (só ele tem conexão automática).
const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-01T15:00:00Z');
let operador: UsuarioSessao;
let gestor: UsuarioSessao;
let fila: FilaMemoria;

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  // (segurança, B2) iniciarConferencia confere a empresa nos dois fluxos; vincula o Operador à empresa padrão das fábricas.
  await vincularUsuarioEmpresa(db, operador.id, await empresaPadraoTeste(db));
  fila = new FilaMemoria();
  definirFilaParaTestes(fila);
  await criarProdutoTeste(db, { sku: 'FONE-01', descricao: 'Fone' });
});
afterAll(() => sql.end());

async function linha(id: string) {
  const [d] = await db.select().from(devolucoes).where(eq(devolucoes.id, id));
  return d;
}

describe('criarNaoIdentificada com o marketplace escolhido (E31)', () => {
  it.each(CANAIS)('%s: nasce em Aguardando conferência, não identificada, com o canal; o evento guarda o canal', async (canal) => {
    const criada = await criarNaoIdentificada(db, `BR${canal}01`, operador, await empresaPadraoTeste(db), AGORA, canal);
    expect(await linha(criada.id)).toMatchObject({ canal, naoIdentificada: true, status: 'AGUARDANDO_CONFERENCIA', origem: 'MANUAL', rastreio: `BR${canal}01` });
    const [evento] = await db.select().from(eventosHistorico).where(eq(eventosHistorico.entidadeId, criada.id));
    expect(evento).toMatchObject({ acao: 'criada_nao_identificada', dados: { rastreio: `BR${canal}01`, canal } });
  });

  it('"Não sei" (sem canal) continua como antes: canal vazio e o evento só com o rastreio', async () => {
    const criada = await criarNaoIdentificada(db, 'BRNAOSEI0001', operador, await empresaPadraoTeste(db), AGORA);
    expect(await linha(criada.id)).toMatchObject({ canal: null, naoIdentificada: true });
    const [evento] = await db.select().from(eventosHistorico).where(eq(eventosHistorico.entidadeId, criada.id));
    expect(evento.dados).toEqual({ rastreio: 'BRNAOSEI0001' });
  });
});

describe('o fluxo da Shopee: conferir → concluir sem tocar no Mercado Livre (E31)', () => {
  it('o Gestor liga o pedido (o canal já vem), o Operador confere e conclui; nada vai para a fila do ML e o resultado do ML responde "outro canal"', async () => {
    const criada = await criarNaoIdentificada(db, 'BRSHOPEE0001', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE');
    // Antes de o Gestor ligar o pedido, a conferência segue recusada (não há unidades).
    await expect(iniciarConferencia(db, criada.id, operador, AGORA)).rejects.toThrow('Pacote não identificado');

    await identificarDevolucao(db, criada.id, { canal: 'SHOPEE', pedido: 'SHP-1', reclamacaoId: '', transportadora: '', itens: [{ sku: 'FONE-01', quantidade: 1 }] }, gestor, AGORA);
    await iniciarConferencia(db, criada.id, operador, AGORA);
    const itens = (await db.select({ id: itensDevolucao.id }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, criada.id)).orderBy(asc(itensDevolucao.unidade))).map((i) => i.id);
    await criarEvidenciasCompletas(db, criada.id, itens);
    await db.update(itensDevolucao).set({ destino: 'BOM', motivo: null }).where(eq(itensDevolucao.id, itens[0]));

    expect(await concluirConferencia(db, criada.id, operador, AGORA)).toEqual({ status: 'AGUARDANDO_NF' });
    expect(fila.enviadas.filter((e) => e.nome === 'ml.enviar-resultado')).toEqual([]);
    expect(await processarResultadoConferencia(db, criada.id, AGORA)).toBe('outro_canal');
    expect(await linha(criada.id)).toMatchObject({ canal: 'SHOPEE', status: 'AGUARDANDO_NF', naoIdentificada: false });
  });

  it('com "Mercado Livre" num código desconhecido: devolução com canal ML sem ficha (sem vínculo); o resultado não chama o conector', async () => {
    const criada = await criarNaoIdentificada(db, 'BRML0000001', operador, await empresaPadraoTeste(db), AGORA, 'MERCADO_LIVRE');
    expect(await linha(criada.id)).toMatchObject({ canal: 'MERCADO_LIVRE', devolucaoExternaId: null, statusCanal: null, prazoConferenciaCanal: null, entregueSegundoCanalEm: null });
    const conectores = await import('@/conectores/marketplace/registro');
    const espiao = vi.spyOn(conectores, 'obterConector');
    expect(await processarResultadoConferencia(db, criada.id, AGORA)).toBe('sem_vinculo');
    expect(espiao).not.toHaveBeenCalled();
    espiao.mockRestore();
  });
});

describe('a devolução que o Gestor já cadastrou continua achada pelo código, com o canal dela (E31)', () => {
  it.each<Canal>(['SHOPEE', 'AMAZON', 'MERCADO_LIVRE'])('%s: o rastreio acha a devolução cadastrada, dá a chegada e não cria outra', async (canal) => {
    const { criarDevolucaoTeste } = await import('../../../tests/helpers/fabricas');
    const cadastrada = await criarDevolucaoTeste(db, gestor, { canal, rastreio: `BRCAD${canal}` });
    const r = await receberPorRastreio(db, `BRCAD${canal}`, operador);
    expect(r).toMatchObject({ tipo: 'recebidas', codigos: [cadastrada.codigo] });
    expect(await linha(cadastrada.id)).toMatchObject({ canal, status: 'AGUARDANDO_CONFERENCIA', naoIdentificada: false });
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toHaveLength(1);
  });
});
