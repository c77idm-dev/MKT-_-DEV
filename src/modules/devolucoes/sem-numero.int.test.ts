import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { devolucoes, eventosHistorico, itensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { iniciarConferencia } from '@/modules/conferencia/trava';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarProdutoTeste, criarUsuarioTeste, empresaPadraoTeste, vincularUsuarioEmpresa } from '../../../tests/helpers/fabricas';
import { corrigirDados } from './correcoes';
import { identificarDevolucao } from './excecoes';
import { mudarEmpresaDaDevolucao } from './mudar-empresa';
import { validarProdutosInformados } from './produtos-informados';
import { criarSemNumero, devolucaoPeloCodigo } from './recebimento';

// (E34) Como nos testes da E32: a devolução nasce no fluxo ANTIGO, qualquer que seja a chave FLUXO_DAS_NOVAS do ambiente.
vi.mock('@/modules/devolucoes/dominio', async (original) => ({ ...(await original<typeof import('@/modules/devolucoes/dominio')>()), FLUXO_DAS_NOVAS: 1 }));

// (extra, E40, Suporte nº 132) "as vezes chega devolução aqui no armazen que nao tem nenhum numero de identificação": o
// Operador dá entrada no pacote sem nenhum número (sem rastreio), confere com fotos e vídeo, e o Gestor liga depois à venda
// certa e à empresa certa.
const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-16T15:00:00Z');
const EAN_FONE = '7891000100103';
let operador: UsuarioSessao;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
  await vincularUsuarioEmpresa(db, operador.id, await empresaPadraoTeste(db));
  await criarProdutoTeste(db, { sku: 'FONE-01', ean: EAN_FONE, descricao: 'Fone Bluetooth' });
});
afterAll(() => sql.end());

const itens = (lista: { ean: string; quantidade: number }[]) => ({ itens: validarProdutosInformados(lista) });

async function linha(id: string) {
  const [d] = await db.select().from(devolucoes).where(eq(devolucoes.id, id));
  return d;
}
async function unidades(id: string) {
  return db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, id)).orderBy(asc(itensDevolucao.unidade));
}
async function eventos(id: string) {
  return db.select().from(eventosHistorico).where(eq(eventosHistorico.entidadeId, id)).orderBy(asc(eventosHistorico.id));
}

describe('criarSemNumero: o pacote sem nenhum número (E40)', () => {
  it('nasce sem rastreio, não identificada, em Aguardando conferência, com o canal e uma unidade por peça', async () => {
    const idEnvio = randomUUID();
    const criada = await criarSemNumero(db, idEnvio, operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', {
      ...itens([
        { ean: EAN_FONE, quantidade: 2 },
        { ean: '7890000000009', quantidade: 1 },
      ]),
      pedido: 'SHP-9',
    });
    expect(criada).toMatchObject({ unidades: 3 });
    expect(criada.jaRegistrada).toBeUndefined();
    expect(await linha(criada.id)).toMatchObject({
      rastreio: null,
      canal: 'SHOPEE',
      status: 'AGUARDANDO_CONFERENCIA',
      naoIdentificada: true,
      origem: 'MANUAL',
      pedidosExternos: ['SHP-9'],
      empresaId: await empresaPadraoTeste(db),
      criadoPor: operador.id,
      recebidaPor: operador.id,
      recebidaEm: AGORA,
    });
    expect((await unidades(criada.id)).map((u) => u.sku)).toEqual(['FONE-01', 'FONE-01', 'EAN 7890000000009']);
    const [evento] = await eventos(criada.id);
    expect(evento).toMatchObject({
      acao: 'recebimento_sem_cadastro_produtos_informados',
      usuarioId: operador.id,
      para: 'AGUARDANDO_CONFERENCIA',
      dados: { semNumero: true, idEnvio, canal: 'SHOPEE', unidades: 3, pedidoInformado: 'SHP-9' },
    });
    expect(evento.dados).not.toHaveProperty('rastreio');
  });

  it('sem produtos: sem unidades e com o evento da não identificada; a conferência espera o Gestor ligar (E31)', async () => {
    const criada = await criarSemNumero(db, randomUUID(), operador, await empresaPadraoTeste(db), AGORA, null);
    expect(criada.unidades).toBe(0);
    expect(await linha(criada.id)).toMatchObject({ rastreio: null, canal: null, naoIdentificada: true });
    const [evento] = await eventos(criada.id);
    expect(evento).toMatchObject({ acao: 'criada_nao_identificada', dados: { semNumero: true } });
    await expect(iniciarConferencia(db, criada.id, operador, AGORA)).rejects.toThrow('Pacote não identificado');
  });

  it('com os produtos informados, o Operador confere sozinho, como no pacote desconhecido (E32)', async () => {
    const criada = await criarSemNumero(db, randomUUID(), operador, await empresaPadraoTeste(db), AGORA, null, itens([{ ean: EAN_FONE, quantidade: 1 }]));
    await iniciarConferencia(db, criada.id, operador, AGORA);
    expect(await linha(criada.id)).toMatchObject({ status: 'EM_CONFERENCIA', conferenteId: operador.id, naoIdentificada: true });
    // Pelo código DEV (o que o Operador escreve no pacote), a Bancada acha a devolução.
    expect(await devolucaoPeloCodigo(db, criada.codigo)).toMatchObject({ codigo: criada.codigo, naoIdentificada: true, unidades: 1 });
  });

  it('o Fiscal não registra; a chave do envio inválida e o pedido longo são recusados sem criar nada', async () => {
    const empresa = await empresaPadraoTeste(db);
    await expect(criarSemNumero(db, randomUUID(), fiscal, empresa, AGORA, 'SHOPEE')).rejects.toThrow('Seu perfil não pode registrar');
    await expect(criarSemNumero(db, 'nao-e-uuid', operador, empresa, AGORA, 'SHOPEE')).rejects.toThrow('Pacote sem nenhum número');
    await expect(criarSemNumero(db, '', operador, empresa, AGORA, 'SHOPEE')).rejects.toThrow('Pacote sem nenhum número');
    await expect(criarSemNumero(db, randomUUID(), operador, empresa, AGORA, 'SHOPEE', { ...itens([{ ean: EAN_FONE, quantidade: 1 }]), pedido: 'P'.repeat(61) })).rejects.toThrow(
      'no máximo 60',
    );
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toEqual([]);
  });
});

describe('toque duplo e reenvio: a mesma chave do envio não cria duas devoluções (E40)', () => {
  it('o segundo envio com a mesma chave devolve a mesma devolução, sem outra linha, unidade ou evento', async () => {
    const idEnvio = randomUUID();
    const empresa = await empresaPadraoTeste(db);
    const primeira = await criarSemNumero(db, idEnvio, operador, empresa, AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 2 }]));
    const segunda = await criarSemNumero(db, idEnvio, operador, empresa, AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 2 }]));
    expect(segunda).toMatchObject({ id: primeira.id, codigo: primeira.codigo, unidades: 2, jaRegistrada: true });
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toHaveLength(1);
    expect(await unidades(primeira.id)).toHaveLength(2);
    expect(await eventos(primeira.id)).toHaveLength(1);
  });

  it('dois envios simultâneos com a mesma chave: uma devolução só, e os dois recebem o mesmo código', async () => {
    const idEnvio = randomUUID();
    const empresa = await empresaPadraoTeste(db);
    const [a, b] = await Promise.all([
      criarSemNumero(db, idEnvio, operador, empresa, AGORA, 'AMAZON', itens([{ ean: EAN_FONE, quantidade: 1 }])),
      criarSemNumero(db, idEnvio, operador, empresa, AGORA, 'AMAZON', itens([{ ean: EAN_FONE, quantidade: 1 }])),
    ]);
    expect(a.codigo).toBe(b.codigo);
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toHaveLength(1);
    expect(await db.select({ id: itensDevolucao.id }).from(itensDevolucao)).toHaveLength(1);
  });

  it('dois pacotes sem número de verdade (chaves diferentes) são duas devoluções', async () => {
    const empresa = await empresaPadraoTeste(db);
    const um = await criarSemNumero(db, randomUUID(), operador, empresa, AGORA, null, itens([{ ean: EAN_FONE, quantidade: 1 }]));
    const outro = await criarSemNumero(db, randomUUID(), operador, empresa, AGORA, null, itens([{ ean: EAN_FONE, quantidade: 1 }]));
    expect(um.codigo).not.toBe(outro.codigo);
    expect(await db.select({ id: devolucoes.id }).from(devolucoes)).toHaveLength(2);
  });

  it('a chave de outra pessoa não devolve a devolução dela', async () => {
    const idEnvio = randomUUID();
    const empresa = await empresaPadraoTeste(db);
    const outroOperador = await criarUsuarioTeste(db, 'OPERADOR');
    await vincularUsuarioEmpresa(db, outroOperador.id, empresa);
    const dela = await criarSemNumero(db, idEnvio, operador, empresa, AGORA, null, itens([{ ean: EAN_FONE, quantidade: 1 }]));
    const dele = await criarSemNumero(db, idEnvio, outroOperador, empresa, AGORA, null, itens([{ ean: EAN_FONE, quantidade: 1 }]));
    expect(dele.codigo).not.toBe(dela.codigo);
    expect(dele.jaRegistrada).toBeUndefined();
  });
});

describe('o Gestor liga depois à venda certa e à empresa certa (E40)', () => {
  it('"Identificar devolução" liga canal e pedido sem recriar as unidades; "Mudar de empresa" passa para a empresa do pedido', async () => {
    const empresaA = await empresaPadraoTeste(db);
    const empresaB = await criarEmpresaTeste(db, { nome: 'Empresa B' });
    const criada = await criarSemNumero(db, randomUUID(), operador, empresaA, AGORA, null, itens([{ ean: EAN_FONE, quantidade: 2 }]));
    await identificarDevolucao(
      db,
      criada.id,
      { canal: 'MERCADO_LIVRE', pedido: '2000012345678901', reclamacaoId: '', rastreio: '', transportadora: '', motivoCliente: '', postadaEm: '', itens: [] },
      gestor,
      AGORA,
    );
    expect(await linha(criada.id)).toMatchObject({ naoIdentificada: false, canal: 'MERCADO_LIVRE', pedidosExternos: ['2000012345678901'], rastreio: null });
    expect(await unidades(criada.id)).toHaveLength(2);
    await mudarEmpresaDaDevolucao(db, { devolucaoId: criada.id, empresaId: empresaB, motivo: 'O pedido é da Empresa B' }, gestor, AGORA);
    expect(await linha(criada.id)).toMatchObject({ empresaId: empresaB });
    expect((await eventos(criada.id)).map((e) => e.acao)).toEqual(['recebimento_sem_cadastro_produtos_informados', 'identificada', 'empresa_alterada']);
  });

  it('sem produtos: o Gestor identifica com os itens (as unidades nascem na identificação)', async () => {
    const criada = await criarSemNumero(db, randomUUID(), operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE');
    await identificarDevolucao(
      db,
      criada.id,
      { canal: 'SHOPEE', pedido: 'SHP-1', reclamacaoId: '', rastreio: '', transportadora: '', motivoCliente: '', postadaEm: '', itens: [{ sku: 'FONE-01', quantidade: '1' }] },
      gestor,
      AGORA,
    );
    expect(await linha(criada.id)).toMatchObject({ naoIdentificada: false, rastreio: null });
    expect((await unidades(criada.id)).map((u) => u.sku)).toEqual(['FONE-01']);
  });

  it('"Corrigir dados" com o rastreio vazio não reclama; o Gestor pode anotar um rastreio achado depois', async () => {
    const criada = await criarSemNumero(db, randomUUID(), operador, await empresaPadraoTeste(db), AGORA, 'SHOPEE', itens([{ ean: EAN_FONE, quantidade: 1 }]));
    await corrigirDados(db, criada.id, { rastreio: '', observacao: 'Caixa sem etiqueta' }, gestor, AGORA);
    expect(await linha(criada.id)).toMatchObject({ rastreio: null, observacoes: 'Caixa sem etiqueta' });
    await corrigirDados(db, criada.id, { rastreio: 'BR123ACHADO' }, gestor, AGORA);
    expect(await linha(criada.id)).toMatchObject({ rastreio: 'BR123ACHADO' });
  });
});
