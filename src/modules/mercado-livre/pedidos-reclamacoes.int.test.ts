import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErroBitbrain } from '@/conectores/marketplace/bitbrain/cliente';
import { ErroML } from '@/conectores/marketplace/mercadolivre/cliente';
import { contasBitbrain, motivosReclamacaoMl, reclamacoesMl } from '@/db/schema';
import { FilaMemoria } from '@/modules/fila/fila';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { contasFalsasTeste } from '../../../tests/helpers/fabricas-bitbrain';
import { ConectorMLMemoria, dadosDevolucaoMLTeste } from '../../../tests/helpers/fabricas-ml';
import { usarModoBitbrain } from '../../../tests/helpers/modo-bitbrain';
import { motivosDosPedidos } from './motivo-cliente';
import {
  adiantarBuscaDosPedidos,
  buscaDosPedidosEmAndamento,
  pedirPedidosQueFaltam,
  procurarPedidosDasReclamacoes,
} from './pedidos-reclamacoes';
import { aplicarReclamacao } from './sincronizar';

/**
 * (extra, 14/12; emenda E37) O pedido do ML das reclamações: a sincronização grava, a busca das antigas
 * (`ml.pedidos-reclamacoes`) completa as que vieram antes da coluna, e o item da Retirada do Full acha a reclamação pelo pedido,
 * só na empresa dele.
 */

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-14T15:00:00Z');
const P1 = '2000008003035430';
const P2 = '2000019276477104';
const CONTA = 'loja-falsa-1';
const OUTRA = 'loja-falsa-2';
const semEspera = { intervaloMs: 0, esperar: async () => {} };

beforeEach(async () => {
  await limparTabelas(sql);
  usarModoBitbrain();
  await contasFalsasTeste(db, { recebe: [CONTA, OUTRA] });
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => sql.end());

async function reclamacao(claimId: string) {
  const [r] = await db.select().from(reclamacoesMl).where(eq(reclamacoesMl.claimId, claimId));
  return r;
}

/** Uma reclamação antiga (gravada antes da coluna): sem pedido e sem leitura. */
async function antiga(claimId: string, p: { conta?: string | null; pedidoId?: string | null; lida?: boolean; atualizada?: Date; motivoId?: string; mensagem?: string; devolucaoId?: string } = {}) {
  await db.insert(reclamacoesMl).values({
    claimId,
    conta: p.conta === undefined ? CONTA : p.conta,
    sincronizadaEm: AGORA,
    atualizadaNoMlEm: p.atualizada ?? null,
    pedidoId: p.pedidoId ?? null,
    pedidoLidoEm: p.lida ? AGORA : null,
    motivoId: p.motivoId ?? null,
    devolucaoId: p.devolucaoId ?? null,
    mensagensComprador: p.mensagem ? [{ texto: p.mensagem, enviadaEm: '2026-12-01T10:00:00.000Z' }] : null,
  });
}

describe('a sincronização grava o pedido da reclamação', () => {
  it('grava o pedido e a leitura; uma releitura sem o pedido não apaga o que já se sabia', async () => {
    await aplicarReclamacao(db, dadosDevolucaoMLTeste(null, { reclamacaoId: 'C1', pedidoId: P1 }), AGORA, undefined, CONTA);
    expect(await reclamacao('C1')).toMatchObject({ pedidoId: P1, pedidoLidoEm: AGORA, conta: CONTA });

    const depois = new Date(AGORA.getTime() + 60_000);
    await aplicarReclamacao(db, dadosDevolucaoMLTeste(null, { reclamacaoId: 'C1', pedidoId: null }), depois, undefined, CONTA);
    expect(await reclamacao('C1')).toMatchObject({ pedidoId: P1, pedidoLidoEm: depois });
  });

  it('dados sem o campo (quem não leu o pedido) não marcam a reclamação como lida', async () => {
    await aplicarReclamacao(db, dadosDevolucaoMLTeste(null, { reclamacaoId: 'C2' }), AGORA, undefined, CONTA);
    expect(await reclamacao('C2')).toMatchObject({ pedidoId: null, pedidoLidoEm: null });
  });
});

describe('ml.pedidos-reclamacoes: a busca das reclamações antigas', () => {
  it('lê só as sem leitura da conta, grava o pedido, não troca o conhecido e não repete (idempotente)', async () => {
    await antiga('A1');
    await antiga('A2');
    await antiga('LIDA', { pedidoId: P2, lida: true });
    await antiga('DA-OUTRA', { conta: OUTRA });
    const conector = new ConectorMLMemoria();
    conector.pedidosDasReclamacoes.set('A1', P1);
    conector.pedidosDasReclamacoes.set('A2', null);

    const r = await procurarPedidosDasReclamacoes(db, CONTA, { agora: AGORA, conector, ...semEspera });
    expect(r).toEqual({ lidas: 2, comPedido: 1, semPedido: 1, parada: 'fim' });
    expect(conector.consultasPedido.sort()).toEqual(['A1', 'A2']);
    expect(await reclamacao('A1')).toMatchObject({ pedidoId: P1, pedidoLidoEm: AGORA });
    expect(await reclamacao('A2')).toMatchObject({ pedidoId: null, pedidoLidoEm: AGORA });
    expect(await reclamacao('DA-OUTRA')).toMatchObject({ pedidoLidoEm: null });

    // De novo: nada a ler.
    const again = await procurarPedidosDasReclamacoes(db, CONTA, { agora: AGORA, conector, ...semEspera });
    expect(again).toEqual({ lidas: 0, comPedido: 0, semPedido: 0, parada: 'fim' });
    expect(conector.consultasPedido).toHaveLength(2);
  });

  it('um pedido já conhecido (a sincronização chegou antes) não é trocado', async () => {
    await antiga('A1', { pedidoId: P1 });
    const conector = new ConectorMLMemoria();
    conector.pedidosDasReclamacoes.set('A1', null);
    await procurarPedidosDasReclamacoes(db, CONTA, { agora: AGORA, conector, ...semEspera });
    expect(await reclamacao('A1')).toMatchObject({ pedidoId: P1, pedidoLidoEm: AGORA });
  });

  it('recusa definitiva (404) marca como lida sem pedido; 5xx lança, guarda o que leu e a próxima continua de onde parou', async () => {
    await antiga('NOVA', { atualizada: new Date('2026-12-10T00:00:00Z') });
    await antiga('SUMIU', { atualizada: new Date('2026-12-09T00:00:00Z') });
    await antiga('FALHA', { atualizada: new Date('2026-12-08T00:00:00Z') });
    await antiga('VELHA', { atualizada: new Date('2026-12-01T00:00:00Z') });
    const conector = new ConectorMLMemoria();
    conector.pedidosDasReclamacoes.set('NOVA', P1);
    conector.pedidosDasReclamacoes.set('VELHA', P2);
    conector.falhasNoPedido.set('SUMIU', new ErroML(404, '{"message":"not_found"}', '/post-purchase/v1/claims/SUMIU'));
    conector.falhasNoPedido.set('FALHA', new ErroML(503, 'fora do ar', '/post-purchase/v1/claims/FALHA'));

    await expect(procurarPedidosDasReclamacoes(db, CONTA, { agora: AGORA, conector, ...semEspera })).rejects.toBeInstanceOf(ErroML);
    expect(conector.consultasPedido).toEqual(['NOVA', 'SUMIU', 'FALHA']);
    expect(await reclamacao('NOVA')).toMatchObject({ pedidoId: P1, pedidoLidoEm: AGORA });
    expect(await reclamacao('SUMIU')).toMatchObject({ pedidoId: null, pedidoLidoEm: AGORA });
    expect(await reclamacao('FALHA')).toMatchObject({ pedidoLidoEm: null });

    conector.falhasNoPedido.delete('FALHA');
    conector.pedidosDasReclamacoes.set('FALHA', null);
    const r = await procurarPedidosDasReclamacoes(db, CONTA, { agora: AGORA, conector, ...semEspera });
    expect(r).toEqual({ lidas: 2, comPedido: 1, semPedido: 1, parada: 'fim' });
    expect(conector.consultasPedido.slice(3)).toEqual(['FALHA', 'VELHA']);
    expect(await reclamacao('VELHA')).toMatchObject({ pedidoId: P2 });
  });

  it('lote e prazo: para no limite e deixa o resto para a próxima tarefa', async () => {
    for (const id of ['L1', 'L2', 'L3']) await antiga(id);
    const conector = new ConectorMLMemoria();
    for (const id of ['L1', 'L2', 'L3']) conector.pedidosDasReclamacoes.set(id, null);
    expect(await procurarPedidosDasReclamacoes(db, CONTA, { agora: AGORA, conector, lote: 2, ...semEspera })).toMatchObject({ lidas: 2, parada: 'lote' });
    let tempo = 0;
    const relogio = () => (tempo += 1000);
    expect(await procurarPedidosDasReclamacoes(db, CONTA, { agora: AGORA, conector, prazoMs: 500, relogio, ...semEspera })).toMatchObject({ lidas: 0, parada: 'prazo' });
    expect(await procurarPedidosDasReclamacoes(db, CONTA, { agora: AGORA, conector, ...semEspera })).toMatchObject({ lidas: 1, parada: 'fim' });
  });

  it('a conta que o Bitbrain não atende mais fica indisponível e o lote para sem marcar a reclamação', async () => {
    await antiga('A1');
    const conector = new ConectorMLMemoria();
    conector.falhasNoPedido.set('A1', new ErroBitbrain(403, 'empresa', CONTA));
    expect(await procurarPedidosDasReclamacoes(db, CONTA, { agora: AGORA, conector, ...semEspera })).toMatchObject({ lidas: 0, parada: 'conta' });
    expect(await reclamacao('A1')).toMatchObject({ pedidoLidoEm: null });
    const [c] = await db.select().from(contasBitbrain).where(eq(contasBitbrain.empresa, CONTA));
    expect(c.disponivel).toBe(false);
  });

  it('a varredura pede uma tarefa por conta que ainda tem reclamação sem leitura; a tela só adianta enquanto falta', async () => {
    await antiga('A1');
    await antiga('LIDA', { conta: OUTRA, lida: true });
    await antiga('DE-CONTA-DESMARCADA', { conta: OUTRA });
    await db.update(contasBitbrain).set({ recebeDevolucoes: false }).where(eq(contasBitbrain.empresa, OUTRA));
    const fila = new FilaMemoria();
    expect(await pedirPedidosQueFaltam(db, fila, AGORA)).toEqual({ pedidas: 1 });
    expect(fila.enviadas).toEqual([{ nome: 'ml.pedidos-reclamacoes', dados: { conta: CONTA }, opcoes: { chaveUnica: expect.stringMatching(/^loja-falsa-1:varredura:\d+$/) } }]);

    expect(await buscaDosPedidosEmAndamento(db, CONTA)).toBe(true);
    // A conta desmarcada não é lida: a tela não diz "a busca ainda está terminando".
    expect(await buscaDosPedidosEmAndamento(db, OUTRA)).toBe(false);
    expect(await adiantarBuscaDosPedidos(db, fila, CONTA, AGORA)).toBe(true);
    expect(fila.enviadas[1]).toMatchObject({ dados: { conta: CONTA }, opcoes: { chaveUnica: expect.stringMatching(/^loja-falsa-1:tela:\d+$/) } });

    await db.update(reclamacoesMl).set({ pedidoLidoEm: AGORA });
    expect(await buscaDosPedidosEmAndamento(db, CONTA)).toBe(false);
    expect(await adiantarBuscaDosPedidos(db, fila, CONTA, AGORA)).toBe(false);
    expect(await pedirPedidosQueFaltam(db, fila, AGORA)).toEqual({ pedidas: 0 });
    expect(fila.enviadas).toHaveLength(2);
  });
});

describe('motivosDosPedidos: a reclamação pelo pedido, só da empresa', () => {
  it('a mais recente da conta da empresa, com o motivo e as mensagens; a de outra conta não aparece', async () => {
    await db.insert(motivosReclamacaoMl).values({ id: 'PDD9949', nome: 'O produto chegou com defeito', consultadoEm: AGORA });
    await antiga('VELHA', { pedidoId: P1, lida: true, atualizada: new Date('2026-12-01T00:00:00Z'), motivoId: 'PDD0001', mensagem: 'antiga' });
    await antiga('NOVA', { pedidoId: P1, lida: true, atualizada: new Date('2026-12-10T00:00:00Z'), motivoId: 'PDD9949', mensagem: 'Não liga.' });
    await antiga('DE-OUTRA', { conta: OUTRA, pedidoId: P2, lida: true, motivoId: 'PDD9949', mensagem: 'de outra empresa' });

    const achados = await motivosDosPedidos(db, [P1, P2, P1], { conta: CONTA, empresaId: null });
    expect([...achados.keys()]).toEqual([P1]);
    expect(achados.get(P1)).toEqual({
      motivoReclamacao: 'O produto chegou com defeito',
      motivoAnotado: null,
      mensagens: [{ texto: 'Não liga.', enviadaEm: '2026-12-01T10:00:00.000Z' }],
    });
    expect((await motivosDosPedidos(db, [P2], { conta: OUTRA, empresaId: null })).get(P2)?.mensagens[0].texto).toBe('de outra empresa');
  });

  it('a reclamação sem conta vale pela devolução ligada a ela, na mesma empresa (com o motivo anotado)', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const minha = await criarEmpresaTeste(db, { nome: 'Minha' });
    const outra = await criarEmpresaTeste(db, { nome: 'Outra' });
    const d = await criarDevolucaoTeste(db, gestor, { motivoCliente: 'Veio sem o carregador' }, minha);
    const e = await criarDevolucaoTeste(db, gestor, {}, outra);
    await antiga('SEM-CONTA', { conta: null, pedidoId: P1, lida: true, devolucaoId: d.id, motivoId: 'PDD9949' });
    await antiga('SEM-CONTA-OUTRA', { conta: null, pedidoId: P2, lida: true, devolucaoId: e.id });

    const achados = await motivosDosPedidos(db, [P1, P2], { conta: null, empresaId: minha });
    expect([...achados.keys()]).toEqual([P1]);
    expect(achados.get(P1)).toMatchObject({ motivoReclamacao: 'PDD9949', motivoAnotado: 'Veio sem o carregador' });
    expect((await motivosDosPedidos(db, [P1], { conta: null, empresaId: null })).size).toBe(0);
  });
});
