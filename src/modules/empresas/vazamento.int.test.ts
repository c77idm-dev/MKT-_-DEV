import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { conversas, devolucoes, empresas, eventosHistorico, evidencias, mensagensDevolucao, usuariosEmpresas } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import {
  criarDevolucaoTeste,
  criarEmpresaTeste,
  criarUsuarioDaEmpresa,
  criarUsuarioTeste,
  vincularUsuarioEmpresa,
} from '../../../tests/helpers/fabricas';
import { devolucaoV2Teste } from '@/modules/analise/apoio-testes';
import { criarRetiradaTeste, criarRetiradaV2, type EstadoRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import {
  empresasDoUsuario,
  exigirAcessoDevolucao,
  exigirAcessoDevolucaoPorCodigo,
  exigirAcessoEmpresa,
  exigirAcessoEvidenciaPorCaminho,
  exigirAcessoRetirada,
} from './acesso';
import { atualizarContasBitbrain } from '@/modules/mercado-livre/contas-bitbrain';
import { empresaDaConta, garantirEmpresaDaConta } from './contas';
import { escopoDe, sqlDevolucaoNoEscopo } from './escopo';
import { FUNCOES_ESCOPADAS } from './escopo.manifesto';
import { ErroEmpresa, type Empresa, type Escopo } from './tipos';

const { db, sql } = criarDbTeste();

let A: string;
let B: string;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;
let opA: UsuarioSessao;
let opB: UsuarioSessao;
let opAB: UsuarioSessao;
let opSemEmpresa: UsuarioSessao;
let devA: { id: string; codigo: string };
let devB: { id: string; codigo: string };
let retA: { id: string; codigo: string };
let retB: { id: string; codigo: string };

async function empresa(id: string): Promise<Empresa> {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
  return { id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa };
}
async function escopo(id: string, usuario: UsuarioSessao): Promise<Escopo> {
  return escopoDe(await empresa(id), usuario);
}

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  opB = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
  opAB = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  await vincularUsuarioEmpresa(db, opAB.id, B);
  opSemEmpresa = await criarUsuarioTeste(db, 'OPERADOR');
  // Dados espelhados: o mesmo SKU, o mesmo canal, uma devolução e uma retirada em cada empresa.
  devA = await criarDevolucaoTeste(db, gestor, { rastreio: 'ESPELHO1', pedido: 'PED-ESP-A' }, A);
  devB = await criarDevolucaoTeste(db, gestor, { rastreio: 'ESPELHO2', pedido: 'PED-ESP-B' }, B);
  retA = await criarRetiradaTeste(db, opA, { itens: [{ descricao: 'Item', quantidade: 1 }], etiqueta: 'ESP-A', empresaId: A });
  retB = await criarRetiradaTeste(db, opB, { itens: [{ descricao: 'Item', quantidade: 1 }], etiqueta: 'ESP-B', empresaId: B });
});
afterAll(async () => {
  await sql.end();
});

describe('vazamento entre empresas: funções do manifesto', () => {
  it('o manifesto tem as funções da Frente 0', () => {
    expect(FUNCOES_ESCOPADAS.map((f) => f.nome)).toEqual(expect.arrayContaining(['idsDevolucoesNoEscopo', 'idsRetiradasNoEscopo']));
  });

  it.each(FUNCOES_ESCOPADAS.map((f) => [f.nome, f] as const))('%s: o escopo de A e o de B são disjuntos', async (_nome, f) => {
    const doA = await f.ids(db, await escopo(A, gestor));
    const doB = await f.ids(db, await escopo(B, gestor));
    expect(doA.filter((id) => doB.includes(id) && id !== '')).toEqual([]);
  });

  it('cada escopo vê só o que é da sua empresa (devoluções e retiradas)', async () => {
    const f = Object.fromEntries(FUNCOES_ESCOPADAS.map((x) => [x.nome, x]));
    expect(await f.idsDevolucoesNoEscopo.ids(db, await escopo(A, opA))).toEqual([devA.id]);
    expect(await f.idsDevolucoesNoEscopo.ids(db, await escopo(B, opB))).toEqual([devB.id]);
    expect(await f.idsRetiradasNoEscopo.ids(db, await escopo(A, opA))).toEqual([retA.id]);
    expect(await f.idsRetiradasNoEscopo.ids(db, await escopo(B, opB))).toEqual([retB.id]);
  });

  it('apagada some do escopo (o filtro da E29 continua valendo)', async () => {
    await db.update(devolucoes).set({ apagadaEm: new Date() }).where(eq(devolucoes.id, devA.id));
    const f = FUNCOES_ESCOPADAS.find((x) => x.nome === 'idsDevolucoesNoEscopo')!;
    expect(await f.ids(db, await escopo(A, gestor))).toEqual([]);
  });

  it('o balde "A classificar" enxerga também o registro ainda sem empresa, e as outras empresas não', async () => {
    const balde = await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    const solta = await criarDevolucaoTeste(db, gestor, { rastreio: 'SOLTA1', pedido: 'PED-SOLTA' }, A);
    await db.update(devolucoes).set({ empresaId: null }).where(eq(devolucoes.id, solta.id));
    const noBalde = await criarDevolucaoTeste(db, gestor, { rastreio: 'BALDE1', pedido: 'PED-BALDE' }, A);
    await db.update(devolucoes).set({ empresaId: balde }).where(eq(devolucoes.id, noBalde.id));
    const f = FUNCOES_ESCOPADAS.find((x) => x.nome === 'idsDevolucoesNoEscopo')!;
    expect((await f.ids(db, await escopo(balde, gestor))).sort()).toEqual([solta.id, noBalde.id].sort());
    expect(await f.ids(db, await escopo(A, gestor))).toEqual([devA.id]);
  });
});

describe('(extra, E35) retiradas do fluxo 2 em cada estado, espelhadas nas duas empresas', () => {
  const ESTADOS: EstadoRetiradaV2[] = ['ABERTA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'CONFERIDA'];
  const ontem = () => new Date(Date.now() - 36 * 60 * 60 * 1000);
  let doA: Set<string>;
  let doB: Set<string>;

  beforeEach(async () => {
    doA = new Set([retA.id]);
    doB = new Set([retB.id]);
    for (const situacao of ESTADOS) {
      // Enviadas e decididas "ontem": entram também nos alertas (análise parada, decidida e não guardada).
      const datas = { enviadaAnaliseEm: ontem(), analisadaEm: ontem() };
      doA.add((await criarRetiradaV2(db, opA, { situacao, empresaId: A, gestor, ...datas })).id);
      doB.add((await criarRetiradaV2(db, opB, { situacao, empresaId: B, gestor, ...datas })).id);
    }
  });

  it.each(FUNCOES_ESCOPADAS.map((f) => [f.nome, f] as const))('%s: A e B disjuntos, e nenhuma retirada da outra empresa', async (_nome, f) => {
    const vistoA = await f.ids(db, await escopo(A, gestor));
    const vistoB = await f.ids(db, await escopo(B, gestor));
    expect(vistoA.filter((id) => vistoB.includes(id) && id !== '')).toEqual([]);
    expect(vistoA.filter((id) => doB.has(id))).toEqual([]);
    expect(vistoB.filter((id) => doA.has(id))).toEqual([]);
  });

  it('idsRetiradasNoEscopo vê as v1 e as v2 de cada empresa, só elas', async () => {
    const f = FUNCOES_ESCOPADAS.find((x) => x.nome === 'idsRetiradasNoEscopo')!;
    expect(new Set(await f.ids(db, await escopo(A, opA)))).toEqual(doA);
    expect(new Set(await f.ids(db, await escopo(B, opB)))).toEqual(doB);
  });

  it('acesso por id: a retirada v2 de B é "não encontrada" para o Operador de A, igual à inexistente', async () => {
    const deB = [...doB].find((id) => id !== retB.id)!;
    const fora = await exigirAcessoRetirada(db, opA, deB).catch((e) => e);
    const inexistente = await exigirAcessoRetirada(db, opA, randomUUID()).catch((e) => e);
    expect(fora).toBeInstanceOf(ErroEmpresa);
    expect(fora.message).toBe(inexistente.message);
  });
});

describe('acesso por id: fora do acesso é "não encontrada" (igual a inexistente)', () => {
  const INEXISTENTE = randomUUID();

  it('Operador de A não acessa a devolução de B, com a mesma resposta de um id inexistente', async () => {
    const fora = await exigirAcessoDevolucao(db, opA, devB.id).catch((e) => e);
    const inexistente = await exigirAcessoDevolucao(db, opA, INEXISTENTE).catch((e) => e);
    expect(fora).toBeInstanceOf(ErroEmpresa);
    expect(fora.message).toBe(inexistente.message);
  });

  it('Operador acessa a sua; vinculado às duas acessa as duas; sem vínculo, nenhuma', async () => {
    expect(await exigirAcessoDevolucao(db, opA, devA.id)).toEqual({ empresaId: A });
    expect(await exigirAcessoDevolucao(db, opAB, devA.id)).toEqual({ empresaId: A });
    expect(await exigirAcessoDevolucao(db, opAB, devB.id)).toEqual({ empresaId: B });
    await expect(exigirAcessoDevolucao(db, opSemEmpresa, devA.id)).rejects.toBeInstanceOf(ErroEmpresa);
  });

  it('Gestor e Fiscal acessam todas', async () => {
    for (const u of [gestor, fiscal]) {
      expect((await exigirAcessoDevolucao(db, u, devA.id)).empresaId).toBe(A);
      expect((await exigirAcessoDevolucao(db, u, devB.id)).empresaId).toBe(B);
    }
  });

  it('retirada: mesma regra', async () => {
    await expect(exigirAcessoRetirada(db, opA, retB.id)).rejects.toBeInstanceOf(ErroEmpresa);
    expect(await exigirAcessoRetirada(db, opA, retA.id)).toEqual({ empresaId: A });
    expect((await exigirAcessoRetirada(db, gestor, retB.id)).empresaId).toBe(B);
  });

  it('id que não é uuid não chega ao banco', async () => {
    await expect(exigirAcessoDevolucao(db, gestor, "x'; drop table devolucoes;--")).rejects.toBeInstanceOf(ErroEmpresa);
  });

  it('por código DEV-…', async () => {
    await expect(exigirAcessoDevolucaoPorCodigo(db, opA, devB.codigo)).rejects.toBeInstanceOf(ErroEmpresa);
    await expect(exigirAcessoDevolucaoPorCodigo(db, opA, 'DEV-999999')).rejects.toBeInstanceOf(ErroEmpresa);
    expect((await exigirAcessoDevolucaoPorCodigo(db, opA, devA.codigo)).devolucaoId).toBe(devA.id);
  });

  it('link assinado de mídia: vale só para quem acessa a empresa do dono da evidência', async () => {
    await db.insert(evidencias).values({
      devolucaoId: devB.id,
      tipo: 'FOTO_1_ETIQUETA',
      tipoConteudo: 'image/jpeg',
      tamanhoOriginal: 10,
      sha256Original: 'a'.repeat(64),
      idCliente: randomUUID(),
      caminho: 'dev/b/foto.jpg',
      provedor: 'disco',
      situacaoProcessamento: 'PRONTA',
    });
    await expect(exigirAcessoEvidenciaPorCaminho(db, opA, 'dev/b/foto.jpg')).rejects.toBeInstanceOf(ErroEmpresa);
    await expect(exigirAcessoEvidenciaPorCaminho(db, opB, 'dev/b/foto.jpg')).resolves.toBeUndefined();
    await expect(exigirAcessoEvidenciaPorCaminho(db, gestor, 'dev/b/foto.jpg')).resolves.toBeUndefined();
    // Arquivo que não é evidência (DANFE, XML): só sessão e assinatura, como antes.
    await expect(exigirAcessoEvidenciaPorCaminho(db, opA, 'nf/danfe.pdf')).resolves.toBeUndefined();
  });
});

describe('empresas do usuário', () => {
  it('Operador: só as vinculadas e ativas, nunca o balde', async () => {
    const balde = await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    await vincularUsuarioEmpresa(db, opA.id, balde);
    const inativa = await criarEmpresaTeste(db, { nome: 'Antiga', ativa: false });
    await vincularUsuarioEmpresa(db, opA.id, inativa);
    expect((await empresasDoUsuario(db, opA)).map((e) => e.id)).toEqual([A]);
    expect(await empresasDoUsuario(db, opSemEmpresa)).toEqual([]);
  });

  it('Gestor e Fiscal: todas (inclusive inativas, para o histórico, por último); o balde só quando há registro nele', async () => {
    const balde = await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    await criarEmpresaTeste(db, { nome: 'Antiga', ativa: false });
    const nomes = async (u: UsuarioSessao) => (await empresasDoUsuario(db, u)).map((e) => e.nome);
    expect(await nomes(gestor)).toEqual(['Empresa A', 'Empresa B', 'Antiga']);
    await db.update(devolucoes).set({ empresaId: balde }).where(eq(devolucoes.id, devA.id));
    expect(await nomes(fiscal)).toEqual(['Empresa A', 'Empresa B', 'A classificar', 'Antiga']);
  });

  it('exigirAcessoEmpresa: escrita recusa empresa inativa e o balde; leitura de empresa sem acesso é "não encontrada"', async () => {
    const inativa = await criarEmpresaTeste(db, { nome: 'Antiga', ativa: false });
    const balde = await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    await db.update(devolucoes).set({ empresaId: balde }).where(eq(devolucoes.id, devA.id));
    await expect(exigirAcessoEmpresa(db, gestor, inativa, { escrita: true })).rejects.toBeInstanceOf(ErroEmpresa);
    await expect(exigirAcessoEmpresa(db, gestor, balde, { escrita: true })).rejects.toBeInstanceOf(ErroEmpresa);
    await expect(exigirAcessoEmpresa(db, gestor, A, { escrita: true })).resolves.toMatchObject({ id: A });
    await expect(exigirAcessoEmpresa(db, opA, B)).rejects.toBeInstanceOf(ErroEmpresa);
    await expect(exigirAcessoEmpresa(db, opA, 'lixo')).rejects.toBeInstanceOf(ErroEmpresa);
  });
});

describe('SQL escrito à mão', () => {
  it('sqlDevolucaoNoEscopo filtra pela empresa e pelo "apagada_em"', async () => {
    const consulta = `select d."id" from "devolucoes" d where ${sqlDevolucaoNoEscopo('d', '$1')}`;
    expect((await sql.unsafe(consulta, [A])).map((r) => r.id)).toEqual([devA.id]);
    expect((await sql.unsafe(consulta, [B])).map((r) => r.id)).toEqual([devB.id]);
    await db.update(devolucoes).set({ apagadaEm: new Date() }).where(eq(devolucoes.id, devA.id));
    expect(await sql.unsafe(consulta, [A])).toEqual([]);
  });

  it('o valor da empresa nunca é interpolado: um texto malicioso vira erro de uuid, não SQL', async () => {
    const consulta = `select d."id" from "devolucoes" d where ${sqlDevolucaoNoEscopo('d', '$1')}`;
    await expect(sql.unsafe(consulta, ["' or '1'='1"])).rejects.toThrow();
  });
});

describe('integridade: a empresa da conversa e das mensagens nunca diverge da devolução', () => {
  it('FK composta: conversa com empresa diferente da devolução é recusada', async () => {
    await expect(
      db.insert(conversas).values({ devolucaoId: devA.id, empresaId: B, situacao: 'AGUARDANDO_GESTOR', ultimaMensagemEm: new Date(), ultimaDoPerfil: 'OPERADOR' }),
    ).rejects.toThrow();
  });

  it('mudar a empresa da devolução propaga (on update cascade) para a conversa e as mensagens', async () => {
    await db.insert(conversas).values({ devolucaoId: devA.id, empresaId: A, situacao: 'AGUARDANDO_GESTOR', ultimaMensagemEm: new Date(), ultimaDoPerfil: 'OPERADOR' });
    await db.insert(mensagensDevolucao).values({ devolucaoId: devA.id, empresaId: A, autorId: opA.id, autorPerfil: 'OPERADOR', texto: 'oi' });
    await db.update(devolucoes).set({ empresaId: B }).where(eq(devolucoes.id, devA.id));
    expect((await db.select().from(conversas))[0].empresaId).toBe(B);
    expect((await db.select().from(mensagensDevolucao))[0].empresaId).toBe(B);
  });

  it('mensagem sem texto nem foto é recusada; com a foto apagada depois (tinha_foto) é aceita', async () => {
    await expect(db.insert(mensagensDevolucao).values({ devolucaoId: devA.id, empresaId: A, autorId: opA.id, autorPerfil: 'OPERADOR' })).rejects.toThrow();
    await expect(
      db.insert(mensagensDevolucao).values({ devolucaoId: devA.id, empresaId: A, autorId: opA.id, autorPerfil: 'OPERADOR', tinhaFoto: true }),
    ).resolves.toBeDefined();
  });

  it('texto só de espaços é recusado; acima de 2000 também', async () => {
    const base = { devolucaoId: devA.id, empresaId: A, autorId: opA.id, autorPerfil: 'OPERADOR' } as const;
    await expect(db.insert(mensagensDevolucao).values({ ...base, texto: '   ' })).rejects.toThrow();
    await expect(db.insert(mensagensDevolucao).values({ ...base, texto: 'x'.repeat(2001) })).rejects.toThrow();
    await expect(db.insert(mensagensDevolucao).values({ ...base, texto: 'x'.repeat(2000) })).resolves.toBeDefined();
  });
});

describe('empresa da conta do ML', () => {
  it('garantirEmpresaDaConta cria uma vez, é idempotente e resolve colisão de nome', async () => {
    await sql`insert into contas_bitbrain (empresa, nome, seller_id) values ('conta-x', 'Empresa A', '1'), ('conta-y', 'Outra', '2')`;
    const x1 = await garantirEmpresaDaConta(db, { empresa: 'conta-x', nome: 'Empresa A' });
    const x2 = await garantirEmpresaDaConta(db, { empresa: 'conta-x', nome: 'Empresa A' });
    expect(x1).toBe(x2);
    const [criada] = await db.select().from(empresas).where(eq(empresas.id, x1));
    expect(criada.nome).toBe('Empresa A (conta-x)');
    const [y] = await Promise.all([garantirEmpresaDaConta(db, { empresa: 'conta-y', nome: 'Outra' }), garantirEmpresaDaConta(db, { empresa: 'conta-y', nome: 'Outra' })]);
    expect(await db.select().from(empresas).where(eq(empresas.contaBitbrain, 'conta-y'))).toHaveLength(1);
    expect(y).toBeTruthy();
  });

  it('garantirEmpresaDaConta: só a criação vincula os Operadores ativos (um evento por vínculo); "já existia" não vincula', async () => {
    const inativo = await criarUsuarioTeste(db, 'OPERADOR');
    await sql`update usuarios set ativo = false where id = ${inativo.id}`;
    await sql`insert into contas_bitbrain (empresa, nome, seller_id) values ('conta-z', 'Zeta', '1'), ('conta-w', 'Wapa', '2')`;
    const eventos = async () => (await db.select().from(eventosHistorico).where(eq(eventosHistorico.acao, 'usuario_empresas_alteradas'))).length;
    const antes = await eventos();
    const z = await garantirEmpresaDaConta(db, { empresa: 'conta-z', nome: 'Zeta' });
    const vinculados = (await db.select().from(usuariosEmpresas).where(eq(usuariosEmpresas.empresaId, z))).map((v) => v.usuarioId).sort();
    expect(vinculados).toEqual([opA.id, opB.id, opAB.id, opSemEmpresa.id].sort());
    expect(await eventos()).toBe(antes + 4);
    // Segunda chamada (empresa já existe): nada muda.
    expect(await garantirEmpresaDaConta(db, { empresa: 'conta-z', nome: 'Zeta' })).toBe(z);
    expect(await eventos()).toBe(antes + 4);
    // Empresa criada por outro caminho antes: não vincula ninguém.
    const w = await criarEmpresaTeste(db, { nome: 'Wapa', contaBitbrain: 'conta-w' });
    expect(await garantirEmpresaDaConta(db, { empresa: 'conta-w', nome: 'Wapa' })).toBe(w);
    expect(await db.select().from(usuariosEmpresas).where(eq(usuariosEmpresas.empresaId, w))).toHaveLength(0);
    expect(await eventos()).toBe(antes + 4);
  });
});

describe('empresa da conta: sincronização e modo api', () => {
  it('atualizar as contas do Bitbrain cria a empresa da conta nova, uma vez', async () => {
    const lista = [{ empresa: 'conta-nova', nome: 'Conta Nova', sellerId: '9' }];
    await atualizarContasBitbrain(db, lista as never, new Date());
    await atualizarContasBitbrain(db, lista as never, new Date());
    const achadas = await db.select().from(empresas).where(eq(empresas.contaBitbrain, 'conta-nova'));
    expect(achadas).toHaveLength(1);
    expect(achadas[0].nome).toBe('Conta Nova');
  });

  it('empresaDaConta: conta conhecida, conta do cadastro sem empresa, e conta nula (balde)', async () => {
    await sql`insert into contas_bitbrain (empresa, nome, seller_id) values ('c1', 'Cadastrada', '1')`;
    const c1 = await empresaDaConta(db, 'c1');
    expect(await empresaDaConta(db, 'c1')).toBe(c1);
    const balde = await empresaDaConta(db, null);
    expect(await empresaDaConta(db, 'fora-do-cadastro')).toBe(balde);
    const [b] = await db.select().from(empresas).where(eq(empresas.id, balde));
    expect(b.aClassificar).toBe(true);
    expect(await empresaDaConta(db, null)).toBe(balde);
  });
});

describe('(extra) aba Operador: devolução em conferência e guardada nas duas empresas', () => {
  it.each(FUNCOES_ESCOPADAS.map((f) => [f.nome, f] as const))('%s: A e B disjuntos, sem as devoluções da outra empresa', async (_nome, f) => {
    const dA = [
      (await devolucaoV2Teste(db, { status: 'EM_CONFERENCIA', empresaId: A, criador: gestor, operador: opA, fotos: false })).id,
      (await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: opA, gestor })).id,
    ];
    const dB = [
      (await devolucaoV2Teste(db, { status: 'EM_CONFERENCIA', empresaId: B, criador: gestor, operador: opB, fotos: false })).id,
      (await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: B, criador: gestor, operador: opB, gestor })).id,
    ];
    const vistoA = await f.ids(db, await escopo(A, gestor));
    const vistoB = await f.ids(db, await escopo(B, gestor));
    expect(vistoA.filter((id) => dB.includes(id))).toEqual([]);
    expect(vistoB.filter((id) => dA.includes(id))).toEqual([]);
  });
});
