import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { devolucoes } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../../../tests/helpers/db';
import { criarDevolucaoChegada } from '../../../../../tests/helpers/fabricas-conferencia';
import { criarRetiradaTeste } from '../../../../../tests/helpers/fabricas-retiradas';
import { criarDevolucaoTeste, criarUsuarioDaEmpresa, criarUsuarioTeste, empresaPadraoTeste } from '../../../../../tests/helpers/fabricas';

const estado = vi.hoisted(() => ({ db: null as unknown, usuario: null as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/db', () => ({ obterDb: () => estado.db }));
vi.mock('@/modules/empresas/escopo-servidor', () => ({
  CAMINHO_SEM_EMPRESA: '/empresa/sem-empresa',
  empresaParaCriar: async () => (await import('../../../../../tests/helpers/fabricas')).empresaPadraoTeste(estado.db as never),
  // (E34) A empresa ativa da tela: a padrão das fábricas.
  empresasEAtiva: async () => ({ permitidas: [], ativa: { id: await (await import('../../../../../tests/helpers/fabricas')).empresaPadraoTeste(estado.db as never) } }),
}));
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao: vi.fn(async () => estado.usuario) }));

const { registrarChegadaAcao } = await import('./acoes');
const { criarNaoIdentificada } = await import('@/modules/devolucoes/recebimento');
const { criarRetirada } = await import('@/modules/retiradas/retiradas');

const { db, sql } = criarDbTeste();
estado.db = db;
const AGORA = new Date('2026-11-27T15:00:00Z');
let operador: UsuarioSessao;
let gestor: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  // (E34) O Operador acessa a empresa padrão das fábricas.
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', await empresaPadraoTeste(db));
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  estado.usuario = operador;
});
afterAll(() => sql.end());

function form(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [k, v] of Object.entries(campos)) dados.set(k, v);
  return dados;
}

async function linha(id: string) {
  const [d] = await db.select({ status: devolucoes.status, recebidaEm: devolucoes.recebidaEm, apagadaEm: devolucoes.apagadaEm }).from(devolucoes).where(eq(devolucoes.id, id));
  return d;
}

describe('Bancada: a leitura do rastreio de uma devolução apagada (E29, Apagadas)', () => {
  it('dá "não encontrada", que a Bancada mostra como "De onde veio este pacote?"; a apagada não recebe a chegada', async () => {
    const visivel = await criarDevolucaoTeste(db, operador, { rastreio: 'BRVISIVEL0001' });
    const apagada = await criarDevolucaoTeste(db, operador, { rastreio: 'BRAPAGADA0001' });
    await db.update(devolucoes).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(devolucoes.id, apagada.id));

    // A visível chega normalmente (o cartão verde).
    expect(await registrarChegadaAcao({ tipo: 'inicial' }, form({ rastreio: 'BRVISIVEL0001' }))).toMatchObject({ tipo: 'sucesso', codigos: [visivel.codigo] });

    // A apagada: a pergunta "De onde veio este pacote?" (FormularioRecebimento mostra o nao_encontrada assim).
    expect(await registrarChegadaAcao({ tipo: 'inicial' }, form({ rastreio: 'BRAPAGADA0001' }))).toEqual({ tipo: 'nao_encontrada', rastreio: 'BRAPAGADA0001' });
    expect(await linha(apagada.id)).toEqual({ status: 'PENDENTE_CHEGADA', recebidaEm: null, apagadaEm: AGORA });
  });

  it('"Devolução de cliente" (Não sei) cria a não identificada nova, sem canal; a apagada com o mesmo rastreio fica como estava', async () => {
    const apagada = await criarDevolucaoTeste(db, operador, { rastreio: 'BRAPAGADA0002' });
    await db.update(devolucoes).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(devolucoes.id, apagada.id));

    const r = await registrarChegadaAcao(
      { tipo: 'nao_encontrada', rastreio: 'BRAPAGADA0002' },
      form({ rastreio: 'BRAPAGADA0002', intencao: 'criar_nao_identificada' }),
    );
    expect(r).toMatchObject({ tipo: 'sucesso', titulo: 'Pacote não identificado registrado' });
    if (r.tipo !== 'sucesso') throw new Error('esperava o cartão verde');
    expect(r.codigos).not.toContain(apagada.codigo);
    expect(await linha(apagada.id)).toEqual({ status: 'PENDENTE_CHEGADA', recebidaEm: null, apagadaEm: AGORA });
  });
});

describe('(extra, E31) "Devolução de cliente": o marketplace escolhido vai para a devolução criada', () => {
  it.each([
    ['SHOPEE', 'Shopee'],
    ['MERCADO_LIVRE', 'Mercado Livre'],
  ])('%s: a devolução nasce com o canal e a mensagem diz %s; "Não sei" nasce sem canal', async (canal, rotulo) => {
    const r = await registrarChegadaAcao({ tipo: 'inicial' }, form({ rastreio: `BR${canal}9`, intencao: 'criar_nao_identificada', canal }));
    if (r.tipo !== 'sucesso' || !r.naoIdentificada) throw new Error('esperava o cartão verde da não identificada');
    expect(r.mensagem).toContain(`(marketplace: ${rotulo})`);
    const [d] = await db.select({ canal: devolucoes.canal, naoIdentificada: devolucoes.naoIdentificada }).from(devolucoes).where(eq(devolucoes.id, r.naoIdentificada.id));
    expect(d).toEqual({ canal, naoIdentificada: true });

    const semCanal = await registrarChegadaAcao({ tipo: 'inicial' }, form({ rastreio: `BRSEM${canal}9`, intencao: 'criar_nao_identificada' }));
    if (semCanal.tipo !== 'sucesso' || !semCanal.naoIdentificada) throw new Error('esperava o cartão verde da não identificada');
    const [n] = await db.select({ canal: devolucoes.canal }).from(devolucoes).where(eq(devolucoes.id, semCanal.naoIdentificada.id));
    expect(n.canal).toBeNull();
  });

  it('um canal inventado no formulário é recusado e nada é criado', async () => {
    expect(await registrarChegadaAcao({ tipo: 'inicial' }, form({ rastreio: 'BRINVENTADO1', intencao: 'criar_nao_identificada', canal: 'OLX' }))).toEqual({
      tipo: 'erro',
      mensagem: 'Marketplace desconhecido. Escolha de novo.',
    });
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toEqual([]);
  });

  it('a devolução que o Gestor já cadastrou (Shopee) é achada pelo código: chegada normal, canal dela, sem a pergunta', async () => {
    const cadastrada = await criarDevolucaoTeste(db, gestor, { canal: 'SHOPEE', rastreio: 'BRJACADASTRADA1' });
    expect(await registrarChegadaAcao({ tipo: 'inicial' }, form({ rastreio: 'BRJACADASTRADA1' }))).toMatchObject({ tipo: 'sucesso', codigos: [cadastrada.codigo] });
    const [d] = await db.select({ canal: devolucoes.canal, naoIdentificada: devolucoes.naoIdentificada, status: devolucoes.status }).from(devolucoes).where(eq(devolucoes.id, cadastrada.id));
    expect(d).toEqual({ canal: 'SHOPEE', naoIdentificada: false, status: 'AGUARDANDO_CONFERENCIA' });
  });
});

describe('(extra, revisão da E29) o código do sistema (DEV-… ou RF-…) no "Código de Rastreamento"', () => {
  const ler = (codigo: string) => registrarChegadaAcao({ tipo: 'inicial' }, form({ intencao: 'receber', rastreio: codigo }));

  it('a devolução que espera o pacote, a que espera a conferência, a que não existe e a apagada: nada é registrado', async () => {
    const esperando = await criarDevolucaoTeste(db, operador, { rastreio: 'BRESPERA0001' });
    expect(await ler(esperando.codigo)).toMatchObject({ tipo: 'codigo_interno', titulo: 'Ainda espera o pacote', codigos: [esperando.codigo] });
    expect(await linha(esperando.id)).toMatchObject({ status: 'PENDENTE_CHEGADA', recebidaEm: null });

    const chegou = await criarDevolucaoChegada(db, operador);
    expect(await ler(chegou.codigo.toLowerCase())).toMatchObject({ tipo: 'codigo_interno', conferir: chegou.codigo });

    expect(await ler('DEV-999999')).toEqual({ tipo: 'erro', mensagem: 'Devolução DEV-999999 não encontrada.' });
    await db.update(devolucoes).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(devolucoes.id, chegou.id));
    expect(await ler(chegou.codigo)).toEqual({ tipo: 'erro', mensagem: `Devolução ${chegou.codigo} não encontrada.` });
  });

  it('a Retirada do Full aberta: "Esta é a retirada", com "Continuar"', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [] });
    expect(await ler(r.codigo)).toMatchObject({ tipo: 'codigo_interno', titulo: `Esta é a retirada ${r.codigo}`, retirada: { codigo: r.codigo, rotulo: 'Continuar' } });
  });

  it('o servidor também recusa criar a Retirada do Full e a não identificada com esses códigos (o formulário escondido)', async () => {
    const mensagem = 'Este é um código do sistema (DEV-… ou RF-…), não da etiqueta do pacote: leia o rastreio ou o número do pedido da etiqueta.';
    for (const codigo of ['DEV-000123', 'rf-000012']) {
      await expect(criarRetirada(db, codigo, operador, await empresaPadraoTeste(db), AGORA)).rejects.toThrow(mensagem);
      await expect(criarNaoIdentificada(db, codigo, operador, await empresaPadraoTeste(db), AGORA)).rejects.toThrow(mensagem);
    }
    expect(await db.select().from(devolucoes)).toEqual([]);
  });
});

describe('(extra, E32) a ação com os produtos informados pelo Operador', () => {
  function comProdutos(campos: Record<string, string>, produtos: [string, string][]): FormData {
    const dados = form(campos);
    for (const [ean, quantidade] of produtos) {
      dados.append('produtoEan', ean);
      dados.append('produtoQuantidade', quantidade);
    }
    return dados;
  }

  it('cria a devolução com as unidades, diz quantas e devolve a marca "comUnidades"; o segundo envio do mesmo rastreio é recusado', async () => {
    const { criarProdutoTeste } = await import('../../../../../tests/helpers/fabricas');
    await criarProdutoTeste(db, { sku: 'FONE-01', ean: '7891000100103', descricao: 'Fone Bluetooth' });
    const dados = () => comProdutos({ intencao: 'criar_nao_identificada', rastreio: 'BRACAO000001', canal: 'SHOPEE', pedido: 'SHP-5' }, [['7891000100103', '2'], ['7890000000009', '1']]);
    const r = await registrarChegadaAcao({ tipo: 'inicial' }, dados());
    expect(r).toMatchObject({ tipo: 'sucesso', titulo: 'Chegada registrada', naoIdentificada: { comUnidades: true } });
    expect(r.tipo === 'sucesso' && r.mensagem).toContain('3 unidades');
    const [d] = await db.select({ canal: devolucoes.canal, naoIdentificada: devolucoes.naoIdentificada, pedidos: devolucoes.pedidosExternos }).from(devolucoes);
    expect(d).toEqual({ canal: 'SHOPEE', naoIdentificada: true, pedidos: ['SHP-5'] });
    expect(await registrarChegadaAcao({ tipo: 'inicial' }, dados())).toMatchObject({ tipo: 'erro' });
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toHaveLength(1);
  });

  it('quantidade inválida é recusada sem criar nada; a descrição do EAN diz "sem cadastro" quando não acha', async () => {
    const r = await registrarChegadaAcao({ tipo: 'inicial' }, comProdutos({ intencao: 'criar_nao_identificada', rastreio: 'BRACAO000002', canal: 'AMAZON' }, [['7891', '100']]));
    expect(r).toMatchObject({ tipo: 'erro' });
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toEqual([]);
    const { descricaoDoEanAcao } = await import('./acoes');
    expect(await descricaoDoEanAcao('7890000000009')).toEqual({ descricao: null, sku: null });
  });
});
