import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErroBitbrain } from '@/conectores/marketplace/bitbrain/cliente';
import { ErroML } from '@/conectores/marketplace/mercadolivre/cliente';
import { reclamacoesMl } from '@/db/schema';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { contasFalsasTeste } from '../../../tests/helpers/fabricas-bitbrain';
import { ConectorMLMemoria } from '../../../tests/helpers/fabricas-ml';
import { usarModoBitbrain } from '../../../tests/helpers/modo-bitbrain';
import { lerReclamacaoDoPedidoNaHora } from './leitura-na-hora';
import { reiniciarAvisoRotaSemMensagens } from './mensagens-comprador';
import { motivosDosPedidos } from './motivo-cliente';

/**
 * (extra, 14/12) Leitura na hora: salvar o pedido da etiqueta amarela lê as mensagens (com a mediação do ML) e o chat do
 * pós-venda da reclamação desse pedido quando ainda faltam; até ~8 s, e nunca derruba quem salvou.
 */

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-14T15:00:00Z');
const PEDIDO = '2000019276477104';
const CONTA = 'loja-falsa-1';
const DONO = { conta: CONTA, empresaId: null };
const MEDIACAO = 'Olá! O comprador informou que a máquina do kit não funciona. Vamos analisar.';

beforeEach(async () => {
  await limparTabelas(sql);
  usarModoBitbrain();
  await contasFalsasTeste(db, { recebe: [CONTA] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  reiniciarAvisoRotaSemMensagens();
});
afterAll(() => sql.end());

async function reclamacao(p: { conta?: string; mensagensLidas?: boolean; chatLido?: boolean } = {}) {
  await db.insert(reclamacoesMl).values({
    claimId: '5605034619',
    conta: p.conta ?? CONTA,
    sincronizadaEm: AGORA,
    pedidoId: PEDIDO,
    pedidoLidoEm: AGORA,
    mensagensComprador: null,
    mensagensLidasEm: p.mensagensLidas ? AGORA : null,
    chatPosVendaLidoEm: p.chatLido ? AGORA : null,
  });
}

async function linha() {
  const [r] = await db.select().from(reclamacoesMl).where(eq(reclamacoesMl.claimId, '5605034619'));
  return r;
}

describe('lerReclamacaoDoPedidoNaHora', () => {
  it('caso real (RF-000013): só a mediação escreveu; lê na hora e o quadro mostra o texto dela e o chat', async () => {
    await reclamacao();
    const conector = new ConectorMLMemoria();
    conector.mensagens.set('5605034619', [{ texto: MEDIACAO, enviadaEm: '2026-12-01T12:00:00.000Z', papel: 'mediador' }]);
    conector.chats.set(PEDIDO, [{ texto: 'A máquina não liga.', enviadaEm: null, papel: 'comprador' }]);

    expect(await lerReclamacaoDoPedidoNaHora(db, PEDIDO, DONO, { agora: AGORA, conector })).toBe('lida');
    expect(await linha()).toMatchObject({ mensagensLidasEm: AGORA, chatPosVendaLidoEm: AGORA });
    const quadro = (await motivosDosPedidos(db, [PEDIDO], DONO)).get(PEDIDO);
    expect(quadro?.mensagens).toEqual([{ texto: MEDIACAO, enviadaEm: '2026-12-01T12:00:00.000Z', papel: 'mediador' }]);
    expect(quadro?.chatPosVenda).toEqual([{ texto: 'A máquina não liga.', enviadaEm: null, papel: 'comprador' }]);
  });

  it('já lida: nada é pedido; sem reclamação do pedido na empresa: nada', async () => {
    await reclamacao({ mensagensLidas: true, chatLido: true });
    const conector = new ConectorMLMemoria();
    expect(await lerReclamacaoDoPedidoNaHora(db, PEDIDO, DONO, { conector })).toBe('ja_lida');
    expect(await lerReclamacaoDoPedidoNaHora(db, '2000000000000001', DONO, { conector })).toBe('sem_reclamacao');
    expect(await lerReclamacaoDoPedidoNaHora(db, PEDIDO, { conta: 'loja-falsa-2', empresaId: null }, { conector })).toBe('sem_reclamacao');
    expect(conector.consultasMensagens).toEqual([]);
    expect(conector.consultasChat).toEqual([]);
  });

  it('só o que falta: mensagens já lidas, lê só o chat', async () => {
    await reclamacao({ mensagensLidas: true });
    const conector = new ConectorMLMemoria();
    expect(await lerReclamacaoDoPedidoNaHora(db, PEDIDO, DONO, { agora: AGORA, conector })).toBe('lida');
    expect(conector.consultasMensagens).toEqual([]);
    expect(conector.consultasChat).toEqual([PEDIDO]);
  });

  it('falha (5xx, rota sem o caminho): não lança, não marca, fica para a busca das antigas', async () => {
    await reclamacao();
    const conector = new ConectorMLMemoria();
    conector.falhaNasMensagens = new ErroML(503, 'fora do ar', '/post-purchase/v1/claims/5605034619/messages');
    conector.falhaNoChat = new ErroBitbrain(403, 'caminho', CONTA, '/messages/packs/1/sellers/2');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await lerReclamacaoDoPedidoNaHora(db, PEDIDO, DONO, { agora: AGORA, conector })).toBe('falhou');
    expect(await linha()).toMatchObject({ mensagensLidasEm: null, chatPosVendaLidoEm: null });
  });

  it('passa do prazo: volta sem esperar (a leitura que chegar depois ainda grava)', async () => {
    await reclamacao();
    const conector = new ConectorMLMemoria();
    let soltar: () => void = () => {};
    const segura = new Promise<void>((r) => (soltar = r));
    vi.spyOn(conector, 'obterMensagensComprador').mockImplementation(async () => {
      await segura;
      return [{ texto: MEDIACAO, enviadaEm: null, papel: 'mediador' }];
    });
    const inicio = Date.now();
    expect(await lerReclamacaoDoPedidoNaHora(db, PEDIDO, DONO, { agora: AGORA, conector, prazoMs: 50 })).toBe('tempo');
    expect(Date.now() - inicio).toBeLessThan(2_000);
    soltar();
    await vi.waitFor(async () => expect((await linha()).mensagensLidasEm).toEqual(AGORA));
  });
});
