import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { devolucoes, eventosHistorico, itensDevolucao, produtos } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { listarFilaBancada } from '@/modules/bancada/fila';
import { escopoDe } from '@/modules/empresas/escopo';
import { empresas } from '@/db/schema';
import { concluirConferencia } from '@/modules/conferencia/concluir';
import { iniciarConferencia } from '@/modules/conferencia/trava';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { processarResultadoConferencia } from '@/modules/mercado-livre/resultado';
import { listarVoltaAoArmazem } from '@/modules/volta-armazem/consulta';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarProdutoTeste, criarUsuarioTeste, empresaPadraoTeste, vincularUsuarioEmpresa } from '../../../tests/helpers/fabricas';
import { criarEvidenciasCompletas } from '../../../tests/helpers/fabricas-conferencia';
import { buscarDevolucoes } from './busca';
import { encerrarPendente, identificarDevolucao } from './excecoes';
import { criarNaoIdentificada, devolucaoPeloCodigo } from './recebimento';
import { descricaoDoCodigo, validarProdutosInformados } from './produtos-informados';

import { escopoPadraoTeste } from '../../../tests/apoio-e34e/escopo';

// (E34) Estes testes concluem pela conferência do fluxo ANTIGO: as devoluções nascem no 1 qualquer que seja a chave
// FLUXO_DAS_NOVAS do ambiente. O fluxo novo tem os próprios testes (conferencia/fluxo-v2, bancada/fila e os e2e).
vi.mock('@/modules/devolucoes/dominio', async (original) => ({ ...(await original<typeof import('@/modules/devolucoes/dominio')>()), FLUXO_DAS_NOVAS: 1 }));
// (extra, E32) O Operador recebe sozinho o pacote desconhecido de outro marketplace: informa os produtos (EAN e quantidade),
// o sistema cria as unidades e a conferência segue sem o Gestor.
const { db, sql } = criarDbTeste();

/** (E34) O escopo da empresa padrão das fábricas, para a fila da Bancada. */
async function escopoPadrao(usuario: UsuarioSessao) {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, await empresaPadraoTeste(db)));
  return escopoDe({ id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa }, usuario);
}
const AGORA = new Date('2026-12-01T15:00:00Z');
const EAN_FONE = '7891000100103';
let operador: UsuarioSessao;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;
let fila: FilaMemoria;

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
  // (segurança, B2) iniciarConferencia confere a empresa nos dois fluxos; vincula o Operador à empresa padrão das fábricas.
  await vincularUsuarioEmpresa(db, operador.id, await empresaPadraoTeste(db));
  fila = new FilaMemoria();
  definirFilaParaTestes(fila);
  await criarProdutoTeste(db, { sku: 'FONE-01', ean: EAN_FONE, descricao: 'Fone Bluetooth' });
});
afterAll(() => sql.end());

const itens = (lista: { ean: string; quantidade: number; produtoEscolhidoId?: string }[]) => ({ itens: validarProdutosInformados(lista) });

async function linha(id: string) {
  const [d] = await db.select().from(devolucoes).where(eq(devolucoes.id, id));
  return d;
}
async function unidades(id: string) {
  return db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, id)).orderBy(asc(itensDevolucao.unidade));
}

describe('criarNaoIdentificada com os produtos informados (E32)', () => {
  it('uma unidade por peça: o produto do cadastro leva SKU e produto esperado; o sem cadastro leva "EAN …" e nenhum produto', async () => {
    const criada = await criarNaoIdentificada(db, 'BRSHOPEE0001', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', {
      ...itens([
        { ean: EAN_FONE, quantidade: 2 },
        { ean: '7890000000009', quantidade: 1 },
      ]),
      pedido: ' SHP-77 ',
    });
    expect(criada.unidades).toBe(3);
    expect(await linha(criada.id)).toMatchObject({
      canal: 'SHOPEE',
      status: 'AGUARDANDO_CONFERENCIA',
      naoIdentificada: true,
      origem: 'MANUAL',
      pedidosExternos: ['SHP-77'],
      recebidaPor: operador.id,
    });
    const linhas = await unidades(criada.id);
    expect(linhas.map((u) => [u.unidade, u.sku, u.status, u.produtoEsperadoId !== null])).toEqual([
      [1, 'FONE-01', 'PENDENTE', true],
      [2, 'FONE-01', 'PENDENTE', true],
      [3, 'EAN 7890000000009', 'PENDENTE', false],
    ]);
  });

  it('o evento guarda quem, quando, os produtos e o pedido informado; é o evento próprio da emenda', async () => {
    const criada = await criarNaoIdentificada(db, 'BRSHOPEE0002', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', { ...itens([{ ean: EAN_FONE, quantidade: 1 }]), pedido: 'SHP-1' });
    const eventos = await db.select().from(eventosHistorico).where(eq(eventosHistorico.entidadeId, criada.id));
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      acao: 'recebimento_sem_cadastro_produtos_informados',
      usuarioId: operador.id,
      para: 'AGUARDANDO_CONFERENCIA',
      dados: { rastreio: 'BRSHOPEE0002', canal: 'SHOPEE', unidades: 1, pedidoInformado: 'SHP-1', produtos: [{ ean: EAN_FONE, quantidade: 1, sku: 'FONE-01', semCadastro: false }] },
    });
    expect(eventos[0].em).toEqual(AGORA);
  });

  it('"Não sei": sem canal também informa os produtos; o pedido não é guardado sem canal nem no ML (fica só no evento)', async () => {
    const semCanal = await criarNaoIdentificada(db, 'BRNAOSEI0001', operador, await empresaPadraoTeste(db), AGORA, null, { ...itens([{ ean: EAN_FONE, quantidade: 1 }]), pedido: 'X1' });
    expect(await linha(semCanal.id)).toMatchObject({ canal: null, pedidosExternos: [] });
    const ml = await criarNaoIdentificada(db, 'BRML0000009', operador, await empresaPadraoTeste(db), AGORA, 'MERCADO_LIVRE', { ...itens([{ ean: EAN_FONE, quantidade: 1 }]), pedido: 'ML-1' });
    expect(await linha(ml.id)).toMatchObject({ canal: 'MERCADO_LIVRE', pedidosExternos: [], devolucaoExternaId: null });
    const [evento] = await db.select().from(eventosHistorico).where(eq(eventosHistorico.entidadeId, ml.id));
    expect(evento.dados).toMatchObject({ pedidoInformado: 'ML-1' });
  });

  it('sem produtos continua como na E31: sem unidades e com o evento antigo', async () => {
    const criada = await criarNaoIdentificada(db, 'BRSEMPROD01', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE');
    expect(criada.unidades).toBe(0);
    expect(await unidades(criada.id)).toEqual([]);
    const [evento] = await db.select().from(eventosHistorico).where(eq(eventosHistorico.entidadeId, criada.id));
    expect(evento.acao).toBe('criada_nao_identificada');
  });

  it('o pedido que já tem devolução em andamento no canal não é ligado: só avisa o código dela', async () => {
    const { criarDevolucaoTeste } = await import('../../../tests/helpers/fabricas');
    const existente = await criarDevolucaoTeste(db, gestor, { canal: 'SHOPEE', pedido: 'SHP-DUP' });
    const criada = await criarNaoIdentificada(db, 'BRSHOPEEDUP', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', { ...itens([{ ean: EAN_FONE, quantidade: 1 }]), pedido: 'SHP-DUP' });
    expect(criada.pedidoJaTem).toBe(existente.codigo);
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toHaveLength(2);
  });

  it('pedido com mais de 60 caracteres é recusado sem criar nada', async () => {
    await expect(criarNaoIdentificada(db, 'BRPEDLONGO1', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', { ...itens([{ ean: EAN_FONE, quantidade: 1 }]), pedido: 'P'.repeat(61) })).rejects.toThrow('no máximo 60');
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toEqual([]);
  });

  it('só quem opera registra: o Fiscal é recusado', async () => {
    await expect(criarNaoIdentificada(db, 'BRFISCAL001', fiscal, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 1 }]))).rejects.toThrow('Seu perfil não pode registrar');
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toEqual([]);
  });
});

describe('idempotência por rastreio (E32)', () => {
  it('o segundo envio do mesmo rastreio é recusado com o código da primeira; sobra uma devolução com as unidades certas', async () => {
    const primeira = await criarNaoIdentificada(db, 'BRDUPLO0001', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 2 }]));
    await expect(criarNaoIdentificada(db, 'BRDUPLO0001', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 2 }]))).rejects.toThrow(
      `Já existe a devolução ${primeira.codigo} com este rastreio`,
    );
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toHaveLength(1);
    expect(await unidades(primeira.id)).toHaveLength(2);
  });

  it('dois envios simultâneos (toque duplo ou dois aparelhos): só um vira devolução', async () => {
    const resultados = await Promise.allSettled([
      criarNaoIdentificada(db, 'BRCORRIDA01', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 1 }])),
      criarNaoIdentificada(db, 'BRCORRIDA01', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 1 }])),
    ]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(resultados.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toHaveLength(1);
    expect(await db.select({ id: itensDevolucao.id }).from(itensDevolucao)).toHaveLength(1);
  });
});

describe('o Operador sozinho: receber, conferir, concluir Bom e Problema (E32)', () => {
  it('Shopee com 2 produtos: a conferência começa sem o Gestor, conclui com Bom e Problema, entra na planilha, e o ML não é chamado', async () => {
    const criada = await criarNaoIdentificada(db, 'BRSHOPEE5555', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([
      { ean: EAN_FONE, quantidade: 2 },
      { ean: '7890000000009', quantidade: 1 },
    ]));
    // A fila da Bancada: tem "Conferir" (não espera o Gestor) e o título é o produto.
    const filaBancada = await listarFilaBancada(db, await escopoPadrao(operador), AGORA);
    expect(filaBancada.esperando).toMatchObject([{ codigo: criada.codigo, naoIdentificada: false, titulo: 'Fone Bluetooth + 2 unidades' }]);

    await iniciarConferencia(db, criada.id, operador, AGORA);
    expect(await linha(criada.id)).toMatchObject({ status: 'EM_CONFERENCIA', conferenteId: operador.id, naoIdentificada: true });
    const ids = (await unidades(criada.id)).map((u) => u.id);
    await criarEvidenciasCompletas(db, criada.id, ids);
    await db.update(itensDevolucao).set({ destino: 'BOM', motivo: null }).where(eq(itensDevolucao.id, ids[0]));
    await db.update(itensDevolucao).set({ destino: 'BOM', motivo: null }).where(eq(itensDevolucao.id, ids[1]));
    await db.update(itensDevolucao).set({ destino: 'PROBLEMA', motivo: 'USADO' }).where(eq(itensDevolucao.id, ids[2]));

    expect(await concluirConferencia(db, criada.id, operador, AGORA)).toEqual({ status: 'AGUARDANDO_NF' });
    expect(fila.enviadas.filter((e) => e.nome === 'ml.enviar-resultado')).toEqual([]);
    expect(await processarResultadoConferencia(db, criada.id, AGORA)).toBe('outro_canal');

    // "Volta ao armazém": só as duas unidades Bom, na data da conclusão.
    const linhasVolta = await listarVoltaAoArmazem(db, await escopoPadraoTeste(db), { de: '2026-12-01', ate: '2026-12-01' });
    expect(linhasVolta.filter((l) => l.origem === criada.codigo).map((l) => [l.sku, l.quantidade])).toEqual([['FONE-01', 1], ['FONE-01', 1]]);
  });

  it('a conferência do pacote sem produtos continua recusada até o Gestor identificar (E31)', async () => {
    const criada = await criarNaoIdentificada(db, 'BRSEMPROD02', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE');
    await expect(iniciarConferencia(db, criada.id, operador, AGORA)).rejects.toThrow('Pacote não identificado');
    const filaBancada = await listarFilaBancada(db, await escopoPadrao(operador), AGORA);
    expect(filaBancada.esperando).toMatchObject([{ naoIdentificada: true, titulo: 'Pacote não identificado' }]);
  });

  it('o Gestor acompanha: a busca traz a devolução não identificada com as unidades informadas', async () => {
    const criada = await criarNaoIdentificada(db, 'BRSHOPEE6666', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 3 }]));
    const { devolucoes: achadas } = await buscarDevolucoes(db, await escopoPadraoTeste(db), {}, { status: ['AGUARDANDO_CONFERENCIA'], agora: AGORA });
    expect(achadas).toMatchObject([{ codigo: criada.codigo, naoIdentificada: true, unidades: 3, canal: 'SHOPEE' }]);
  });
});

describe('o código DEV digitado no Recebimento (E32)', () => {
  it('traz o número de unidades: com produtos informados a não identificada pode ser conferida; sem eles, não', async () => {
    const com = await criarNaoIdentificada(db, 'BRCOMUNID01', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 2 }]));
    const sem = await criarNaoIdentificada(db, 'BRSEMUNID01', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE');
    expect(await devolucaoPeloCodigo(db, com.codigo)).toMatchObject({ naoIdentificada: true, unidades: 2 });
    expect(await devolucaoPeloCodigo(db, sem.codigo)).toMatchObject({ naoIdentificada: true, unidades: 0 });
  });
});

describe('Identificar do Gestor depois, com as unidades do Operador (E32)', () => {
  async function comUnidades() {
    return criarNaoIdentificada(db, 'BRSHOPEE7777', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', { ...itens([{ ean: EAN_FONE, quantidade: 2 }]), pedido: 'SHP-ANOTADO' });
  }
  const entrada = (extra: Partial<Parameters<typeof identificarDevolucao>[2]> = {}) => ({
    canal: 'SHOPEE',
    pedido: 'SHP-ANOTADO',
    reclamacaoId: '',
    transportadora: '',
    itens: [],
    ...extra,
  });

  it('liga o pedido sem recriar as unidades; o pedido do próprio pacote não conta como "outra" devolução', async () => {
    const criada = await comUnidades();
    await identificarDevolucao(db, criada.id, entrada(), gestor, AGORA);
    expect(await linha(criada.id)).toMatchObject({ naoIdentificada: false, canal: 'SHOPEE', pedidosExternos: ['SHP-ANOTADO'] });
    expect(await unidades(criada.id)).toHaveLength(2);
  });

  it('com a conferência já em andamento, identificar não mexe nas unidades nem na trava', async () => {
    const criada = await comUnidades();
    await iniciarConferencia(db, criada.id, operador, AGORA);
    await identificarDevolucao(db, criada.id, entrada({ pedido: 'SHP-OUTRO', canal: 'MAGALU' }), gestor, AGORA);
    expect(await linha(criada.id)).toMatchObject({ status: 'EM_CONFERENCIA', conferenteId: operador.id, naoIdentificada: false, canal: 'MAGALU', pedidosExternos: ['SHP-OUTRO'] });
    expect(await unidades(criada.id)).toHaveLength(2);
  });

  it('itens informados na identificação são recusados (somariam às do Operador) e nada muda', async () => {
    const criada = await comUnidades();
    await expect(identificarDevolucao(db, criada.id, entrada({ itens: [{ sku: 'FONE-01', quantidade: 1 }] }), gestor, AGORA)).rejects.toThrow(
      'já tem 2 unidades (informadas no Recebimento)',
    );
    expect(await linha(criada.id)).toMatchObject({ naoIdentificada: true });
    expect(await unidades(criada.id)).toHaveLength(2);
  });

  it('pedido que é de outra devolução em andamento continua recusado', async () => {
    const { criarDevolucaoTeste } = await import('../../../tests/helpers/fabricas');
    const outra = await criarDevolucaoTeste(db, gestor, { canal: 'SHOPEE', pedido: 'SHP-DE-OUTRA' });
    const criada = await comUnidades();
    await expect(identificarDevolucao(db, criada.id, entrada({ pedido: 'SHP-DE-OUTRA' }), gestor, AGORA)).rejects.toThrow(`O pedido já tem a devolução ${outra.codigo}`);
  });

  it('sem unidades (E31) continua como era: o Gestor informa os itens', async () => {
    const criada = await criarNaoIdentificada(db, 'BRSHOPEE8888', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE');
    await identificarDevolucao(db, criada.id, entrada({ itens: [{ sku: 'FONE-01', quantidade: 2 }] }), gestor, AGORA);
    expect(await unidades(criada.id)).toHaveLength(2);
  });
});

describe('as regras da E29 valem para o pacote com produtos informados (E32)', () => {
  it('o Gestor cancela em Aguardando conferência e a devolução sai da fila do Operador', async () => {
    const criada = await criarNaoIdentificada(db, 'BRSHOPEE9999', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 1 }]));
    await encerrarPendente(db, criada.id, 'CANCELADA', 'Pacote de outra loja', gestor, AGORA);
    expect(await linha(criada.id)).toMatchObject({ status: 'CANCELADA' });
    expect((await listarFilaBancada(db, await escopoPadrao(operador), AGORA)).esperando).toEqual([]);
  });
});

// (extra) Bipar pelo EAN ou pelo SKU: no pacote desconhecido não há produto esperado, o SKU acha o produto no cadastro.
describe('produtos informados pelo SKU', () => {
  it('SKU do cadastro (maiúsculas trocadas) vira unidades do produto; o evento guarda o código usado de cada produto', async () => {
    await criarProdutoTeste(db, { sku: 'CABO-02', ean: '7891000000014', descricao: 'Cabo USB-C' });
    const criada = await criarNaoIdentificada(db, 'BRSKU0000001', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', {
      ...itens([
        { ean: ' cabo-02 ', quantidade: 2 },
        { ean: EAN_FONE, quantidade: 1 },
        { ean: '7890000000009', quantidade: 1 },
      ]),
    });
    const linhas = await unidades(criada.id);
    expect(linhas.map((u) => [u.sku, u.produtoEsperadoId !== null])).toEqual([
      ['CABO-02', true],
      ['CABO-02', true],
      ['FONE-01', true],
      ['EAN 7890000000009', false],
    ]);
    const [evento] = await db.select().from(eventosHistorico).where(eq(eventosHistorico.entidadeId, criada.id));
    expect((evento.dados as { produtos: unknown[] }).produtos).toEqual([
      expect.objectContaining({ sku: 'CABO-02', quantidade: 2, semCadastro: false, codigoUsado: 'SKU' }),
      expect.objectContaining({ sku: 'FONE-01', quantidade: 1, semCadastro: false, codigoUsado: 'EAN' }),
      expect.objectContaining({ sku: 'EAN 7890000000009', quantidade: 1, semCadastro: true, codigoUsado: 'EAN' }),
    ]);
  });

  it('o texto que é o EAN de um produto e o SKU de outro vale como EAN', async () => {
    await criarProdutoTeste(db, { sku: EAN_FONE, ean: null, descricao: 'SKU igual ao EAN do fone' });
    const criada = await criarNaoIdentificada(db, 'BRSKU0000002', operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 1 }]));
    expect((await unidades(criada.id)).map((u) => u.sku)).toEqual(['FONE-01']);
  });

  it('o SKU que casa com dois produtos não é escolhido sozinho: sem a escolha, recusa e não cria nada; com a escolha confere de novo', async () => {
    const [a, b] = await db
      .insert(produtos)
      .values([
        { sku: 'dup-1', descricao: 'Minúsculo' },
        { sku: 'DUP-1', descricao: 'Maiúsculo' },
      ])
      .returning({ id: produtos.id });
    const outro = await criarProdutoTeste(db, { sku: 'OUTRO-9', descricao: 'Outro' });
    const empresa = await empresaPadraoTeste(db);
    await expect(criarNaoIdentificada(db, 'BRSKU0000003', operador, empresa, AGORA, null, itens([{ ean: 'Dup-1', quantidade: 1 }]))).rejects.toThrow('mais de um produto');
    const comOutro = { itens: validarProdutosInformados([{ ean: 'Dup-1', quantidade: 1, produtoEscolhidoId: outro }]) };
    await expect(criarNaoIdentificada(db, 'BRSKU0000003', operador, empresa, AGORA, null, comOutro)).rejects.toThrow('Escolha um dos produtos da lista.');
    expect(await db.select().from(devolucoes)).toHaveLength(0);

    const certo = { itens: validarProdutosInformados([{ ean: 'Dup-1', quantidade: 2, produtoEscolhidoId: a.id }]) };
    const criada = await criarNaoIdentificada(db, 'BRSKU0000003', operador, empresa, AGORA, null, certo);
    expect((await unidades(criada.id)).map((u) => [u.sku, u.produtoEsperadoId])).toEqual([
      ['dup-1', a.id],
      ['dup-1', a.id],
    ]);
    expect(b.id).not.toBe(a.id);
  });

  it('texto que não é EAN nem SKU de ninguém é recusado, e nada é criado; o EAN só de dígitos sem cadastro segue valendo', async () => {
    const empresa = await empresaPadraoTeste(db);
    await expect(criarNaoIdentificada(db, 'BRSKU0000004', operador, empresa, AGORA, null, itens([{ ean: 'CABO-99', quantidade: 1 }]))).rejects.toThrow('Não achamos este código como EAN nem como SKU.');
    expect(await db.select().from(devolucoes)).toHaveLength(0);
    const criada = await criarNaoIdentificada(db, 'BRSKU0000005', operador, empresa, AGORA, null, itens([{ ean: '7890000000009', quantidade: 1 }]));
    expect((await unidades(criada.id)).map((u) => u.sku)).toEqual(['EAN 7890000000009']);
  });

  it('descricaoDoCodigo (a lista da tela): EAN igual a hoje; SKU diz o produto; dois produtos devolvem a lista', async () => {
    const [a] = await db
      .insert(produtos)
      .values([
        { sku: 'dup-1', descricao: 'Minúsculo' },
        { sku: 'DUP-1', descricao: 'Maiúsculo' },
      ])
      .returning({ id: produtos.id });
    expect(await descricaoDoCodigo(db, EAN_FONE)).toEqual({ tipo: 'achou', codigoUsado: 'EAN', ean: EAN_FONE, sku: 'FONE-01', descricao: 'Fone Bluetooth' });
    expect(await descricaoDoCodigo(db, ' fone-01 ')).toMatchObject({ tipo: 'achou', codigoUsado: 'SKU', sku: 'FONE-01', descricao: 'Fone Bluetooth' });
    expect(await descricaoDoCodigo(db, '7890000000009')).toEqual({ tipo: 'nao_achou' });
    // Não é só dígitos e não é EAN nem SKU de ninguém (um SKU digitado errado): não vira "sem cadastro".
    expect(await descricaoDoCodigo(db, 'cabo-99')).toEqual({ tipo: 'desconhecido' });
    const varios = await descricaoDoCodigo(db, 'DUP-1');
    expect(varios.tipo).toBe('varios');
    expect(await descricaoDoCodigo(db, 'DUP-1', a.id)).toMatchObject({ tipo: 'achou', codigoUsado: 'SKU', sku: 'dup-1' });
    expect(await descricaoDoCodigo(db, 'DUP-1', randomUUID())).toEqual({ tipo: 'escolha_invalida' });
  });
});
