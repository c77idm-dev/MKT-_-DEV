/**
 * (extra, 11/12) "O que o cliente disse": a sincronização da reclamação grava as mensagens do comprador
 * (reclamacoes_ml.mensagens_comprador) e uma falha ao lê-las não derruba nada. Com o conector em memória e, de ponta a
 * ponta, com o Bitbrain falso (a conta de sempre lê; a "sem catálogo" recusa o caminho, como a rota de produção hoje).
 */
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErroBitbrain } from '@/conectores/marketplace/bitbrain/cliente';
import { EMPRESA_FALSA_SEM_CATALOGO, SELLER_FALSO_SEM_CATALOGO } from '@/conectores/marketplace/bitbrain/falso';
import { ErroML } from '@/conectores/marketplace/mercadolivre/cliente';
import { definirConectorParaTestes } from '@/conectores/marketplace/registro';
import { contasBitbrain, devolucoes, reclamacoesMl } from '@/db/schema';
import { FilaMemoria } from '@/modules/fila/fila';
import { manipuladoresMercadoLivre } from '@/worker/manipuladores/mercado-livre';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { contasFalsasTeste } from '../../../tests/helpers/fabricas-bitbrain';
import { ConectorMLMemoria, contaMLTeste, dadosDevolucaoMLTeste, devolucaoExternaTeste } from '../../../tests/helpers/fabricas-ml';
import { usarModoBitbrain } from '../../../tests/helpers/modo-bitbrain';
import { reiniciarAvisoRotaSemMensagens } from './mensagens-comprador';
import { motivoDoCliente } from './motivo-cliente';
import { sincronizarReclamacao } from './tarefas';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-11T15:00:00Z');
const DEPOIS = new Date('2026-12-11T16:00:00Z');
const MENSAGENS = [
  { texto: 'O fone liga, mas o lado esquerdo não sai som.', enviadaEm: '2026-12-09T13:00:00.000Z' },
  { texto: 'Continua sem som.', enviadaEm: '2026-12-10T13:00:00.000Z' },
];
let fila: FilaMemoria;
let conector: ConectorMLMemoria;

beforeEach(async () => {
  await limparTabelas(sql);
  fila = new FilaMemoria();
  conector = new ConectorMLMemoria();
  definirConectorParaTestes('MERCADO_LIVRE', conector);
  reiniciarAvisoRotaSemMensagens();
});
afterEach(() => {
  definirConectorParaTestes('MERCADO_LIVRE', null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
afterAll(async () => {
  await sql.end();
});

const gravadas = async (claimId: string) =>
  (await db.select({ m: reclamacoesMl.mensagensComprador }).from(reclamacoesMl).where(eq(reclamacoesMl.claimId, claimId)))[0]?.m;
const idDaDevolucao = async (reclamacaoId: string) =>
  (await db.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.reclamacaoId, reclamacaoId)))[0].id;

describe('sincronização da reclamação com as mensagens do comprador (conector em memória)', () => {
  it('grava as mensagens; o quadro da conferência lê o motivo e as mensagens', async () => {
    await contaMLTeste(db);
    conector.motivos.set('PDD9939', 'O produto tem defeito ou não funciona');
    conector.mensagens.set('5100000001', MENSAGENS);
    conector.guardar(dadosDevolucaoMLTeste(devolucaoExternaTeste({ reclamacaoId: '5100000001' }), { motivoId: 'PDD9939' }));
    expect(await sincronizarReclamacao(db, fila, '5100000001', AGORA)).toMatchObject({ acao: 'criada' });
    expect(conector.consultasMensagens).toEqual(['5100000001']);
    expect(await gravadas('5100000001')).toEqual(MENSAGENS);
    // O motivo do ML virou o "Motivo do cliente" da devolução (melhoria 1): o quadro não o repete.
    expect(await motivoDoCliente(db, await idDaDevolucao('5100000001'))).toEqual({
      motivoReclamacao: 'O produto tem defeito ou não funciona',
      motivoAnotado: null,
      // Sem papel gravado: do comprador. (extra, 14/12) O chat do pós-venda vazio (o conector em memória não tem chat).
      mensagens: MENSAGENS.map((m) => ({ ...m, papel: 'comprador' })),
      chatPosVenda: [],
    });
  });

  it('falha ao ler as mensagens não derruba a sincronização e não apaga as de antes', async () => {
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {});
    await contaMLTeste(db);
    conector.mensagens.set('5100000002', MENSAGENS);
    conector.guardar(dadosDevolucaoMLTeste(devolucaoExternaTeste({ reclamacaoId: '5100000002' })));
    await sincronizarReclamacao(db, fila, '5100000002', AGORA);

    for (const falha of [new ErroML(500, '', '/post-purchase/v1/claims/5100000002/messages'), new TypeError('fetch failed')]) {
      conector.falhaNasMensagens = falha;
      expect(await sincronizarReclamacao(db, fila, '5100000002', DEPOIS)).toMatchObject({ acao: 'atualizada' });
      expect(await gravadas('5100000002')).toEqual(MENSAGENS);
    }
    expect(erros).toHaveBeenCalledTimes(2);
    const [r] = await db.select({ sincronizadaEm: reclamacoesMl.sincronizadaEm }).from(reclamacoesMl).where(eq(reclamacoesMl.claimId, '5100000002'));
    expect(r.sincronizadaEm).toEqual(DEPOIS);

    // Uma leitura que dá certo troca a lista (mesmo vazia).
    conector.falhaNasMensagens = null;
    conector.mensagens.set('5100000002', []);
    await sincronizarReclamacao(db, fila, '5100000002', DEPOIS);
    expect(await gravadas('5100000002')).toEqual([]);
  });

  it('403 da rota do Bitbrain sem o caminho: cria a devolução, sem mensagens e sem erro no log', async () => {
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await contaMLTeste(db);
    conector.falhaNasMensagens = new ErroBitbrain(403, 'caminho', 'loja', '/post-purchase/v1/claims/5100000003/messages');
    conector.guardar(dadosDevolucaoMLTeste(devolucaoExternaTeste({ reclamacaoId: '5100000003' })));
    expect(await sincronizarReclamacao(db, fila, '5100000003', AGORA)).toMatchObject({ acao: 'criada' });
    expect(await gravadas('5100000003')).toBeNull();
    expect(erros).not.toHaveBeenCalled();
    expect((await motivoDoCliente(db, await idDaDevolucao('5100000003'))).mensagens).toEqual([]);
  });

  it('reclamação sem devolução: as mensagens nem são pedidas', async () => {
    await contaMLTeste(db);
    conector.guardar(dadosDevolucaoMLTeste(null, { reclamacaoId: '5100000004' }));
    expect(await sincronizarReclamacao(db, fila, '5100000004', AGORA)).toMatchObject({ acao: 'sem_devolucao' });
    expect(conector.consultasMensagens).toEqual([]);
  });
});

describe('de ponta a ponta pelo Bitbrain falso', () => {
  const sincronizar = (conta: string) =>
    manipuladoresMercadoLivre['ml.sincronizar-reclamacao']!({ claimId: '5200000001', conta }, { db, fila: new FilaMemoria(), agora: AGORA, tentativa: 1 });

  it('a conta de sempre: grava só o texto, a data e o papel das mensagens do comprador e da mediação; e o chat do pós-venda', async () => {
    definirConectorParaTestes('MERCADO_LIVRE', null);
    usarModoBitbrain();
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await sincronizar('loja-falsa-1');
    expect(await gravadas('5200000001')).toEqual([
      { texto: 'O fone liga, mas o lado esquerdo não sai som nenhum.', enviadaEm: '2026-11-17T13:05:00.000Z', papel: 'comprador' },
      { texto: 'Mensagem do Mercado Livre para as duas partes.', enviadaEm: '2026-11-17T16:00:00.000Z', papel: 'mediador' },
      { texto: 'Já tentei carregar de novo e continua sem som do lado esquerdo.', enviadaEm: '2026-11-18T12:30:00.000Z', papel: 'comprador' },
    ]);
    // (extra, 14/12) O chat do pós-venda (caminho 16): só o comprador, telefone trocado pelo Bitbrain.
    const [r] = await db
      .select({ chat: reclamacoesMl.chatPosVenda, chatLidoEm: reclamacoesMl.chatPosVendaLidoEm, mensagensLidasEm: reclamacoesMl.mensagensLidasEm })
      .from(reclamacoesMl)
      .where(eq(reclamacoesMl.claimId, '5200000001'));
    expect(r.mensagensLidasEm).toEqual(AGORA);
    expect(r.chatLidoEm).toEqual(AGORA);
    expect(r.chat?.map((m) => m.texto)).toEqual(['Oi, a máquina chegou mas não liga. Testei em duas tomadas.', 'Segue a foto. Meu telefone é [removido].']);
  });

  it('a rota sem o caminho (como a de produção hoje): a devolução nasce, sem mensagens, sem erro', async () => {
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {});
    const avisos = vi.spyOn(console, 'warn').mockImplementation(() => {});
    definirConectorParaTestes('MERCADO_LIVRE', null);
    usarModoBitbrain();
    await db.insert(contasBitbrain).values({ empresa: EMPRESA_FALSA_SEM_CATALOGO, nome: 'Sem Catálogo', sellerId: SELLER_FALSO_SEM_CATALOGO, recebeDevolucoes: true });
    await sincronizar(EMPRESA_FALSA_SEM_CATALOGO);
    expect(await db.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.reclamacaoId, '5200000001'))).toHaveLength(1);
    expect(await gravadas('5200000001')).toBeNull();
    expect(erros.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('mensagens') || l.includes('chat'))).toEqual([]);
    // Um aviso por caminho: as mensagens (15) e (extra, 14/12) o chat do pós-venda (16).
    expect(avisos).toHaveBeenCalledTimes(2);
    expect(avisos.mock.calls.map((c) => String(c[0])).join('\n')).toContain('caminho 16');
  });
});
