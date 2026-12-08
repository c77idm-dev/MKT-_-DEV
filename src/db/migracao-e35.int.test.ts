import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { conversasRetirada, evidencias, itensRetiradaFull, mensagensRetirada, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FLUXO_DAS_RETIRADAS } from '@/modules/retiradas/dominio';
import { criarRetirada } from '@/modules/retiradas/retiradas';
import { criarDbTeste, limparTabelas } from '../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste, empresaPadraoTeste } from '../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2, type EstadoRetiradaV2 } from '../../tests/helpers/fabricas-retiradas';

const { db, sql } = criarDbTeste();
let operador: UsuarioSessao;

function codigoPg(erro: unknown): string | undefined {
  const e = erro as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}
async function codigoDoErro(promessa: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await promessa;
    return undefined;
  } catch (erro) {
    return codigoPg(erro);
  }
}

beforeEach(async () => {
  await limparTabelas(sql);
  // (E35, D18) O Operador precisa do vínculo com a empresa para registrar a retirada.
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', await empresaPadraoTeste(db));
});
afterAll(async () => {
  await sql.end();
});

describe('0027: enum, fluxo da retirada e chave', () => {
  it('o enum ganhou as duas situações no fim', async () => {
    const [{ valores }] = await sql<{ valores: string }[]>`select enum_range(null::situacao_retirada_full)::text as valores`;
    expect(valores).toBe('{ABERTA,CONFERIDA,AGUARDANDO_ANALISE,AGUARDANDO_GUARDAR}');
  });

  it('(M1, 0028) sem valor explícito, a retirada nasce 1 pelo banco: uma imagem antiga (que não grava a coluna) não cria v2 por engano; a fábrica antiga grava 1', async () => {
    const [{ column_default: padrao }] = await sql<{ column_default: string }[]>`
      select column_default from information_schema.columns where table_name = 'retiradas_full' and column_name = 'fluxo_versao'`;
    expect(padrao).toBe('1');
    const [pelBanco] = await db
      .insert(retiradasFull)
      .values({ codigoEtiqueta: 'PELO-BANCO', recebidaEm: new Date(), empresaId: await empresaPadraoTeste(db) })
      .returning({ fluxo: retiradasFull.fluxoVersao });
    expect(pelBanco.fluxo).toBe(1);
    const antiga = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }] });
    expect((await db.select({ f: retiradasFull.fluxoVersao }).from(retiradasFull).where(eq(retiradasFull.id, antiga.id)))[0].f).toBe(1);
  });

  it('criarRetirada grava o valor explícito da chave FLUXO_DAS_RETIRADAS (sem a chave: 1)', async () => {
    const r = await criarRetirada(db, 'FULL-CHAVE', operador, await empresaPadraoTeste(db));
    const [{ f }] = await db.select({ f: retiradasFull.fluxoVersao }).from(retiradasFull).where(eq(retiradasFull.id, r.id));
    expect(f).toBe(FLUXO_DAS_RETIRADAS);
    expect(f).toBe(process.env.FLUXO_DAS_RETIRADAS?.trim() === '2' ? 2 : 1);
  });

  it('item: sem_defeito nasce falso', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }] });
    const [i] = await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id));
    expect(i.semDefeito).toBe(false);
  });
});

describe('0027: CHECKs da retirada', () => {
  it('os estados novos só existem no fluxo 2, com envio; "guardar" exige decisão', async () => {
    const v1 = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }] });
    const agora = new Date();
    const de = (id: string) => eq(retiradasFull.id, id);
    expect(await codigoDoErro(db.update(retiradasFull).set({ situacao: 'AGUARDANDO_ANALISE', enviadaAnaliseEm: agora }).where(de(v1.id)))).toBe('23514');
    await db.update(retiradasFull).set({ fluxoVersao: 2 }).where(de(v1.id));
    expect(await codigoDoErro(db.update(retiradasFull).set({ situacao: 'AGUARDANDO_ANALISE' }).where(de(v1.id)))).toBe('23514');
    expect(await codigoDoErro(db.update(retiradasFull).set({ situacao: 'AGUARDANDO_GUARDAR', enviadaAnaliseEm: agora }).where(de(v1.id)))).toBe('23514');
    await db.update(retiradasFull).set({ situacao: 'AGUARDANDO_GUARDAR', enviadaAnaliseEm: agora, analisadaEm: agora }).where(de(v1.id));
    // A Conferida continua exigindo concluida_em (CHECK da melhoria 3).
    expect(await codigoDoErro(db.update(retiradasFull).set({ situacao: 'CONFERIDA' }).where(de(v1.id)))).toBe('23514');
  });

  it('fluxo só 1 ou 2; versões não negativas; observação e motivo da correção até 500', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [] });
    const onde = eq(retiradasFull.id, r.id);
    expect(await codigoDoErro(db.update(retiradasFull).set({ fluxoVersao: 3 }).where(onde))).toBe('23514');
    expect(await codigoDoErro(db.update(retiradasFull).set({ dadosVersao: -1 }).where(onde))).toBe('23514');
    expect(await codigoDoErro(db.update(retiradasFull).set({ decisaoVersao: -1 }).where(onde))).toBe('23514');
    expect(await codigoDoErro(db.update(retiradasFull).set({ analiseObservacao: 'x'.repeat(501) }).where(onde))).toBe('23514');
    expect(await codigoDoErro(db.update(retiradasFull).set({ correcaoPedidaMotivo: 'x'.repeat(501) }).where(onde))).toBe('23514');
    await db.update(retiradasFull).set({ analiseObservacao: 'x'.repeat(500), correcaoPedidaMotivo: 'y'.repeat(500) }).where(onde);
  });

  it('a fábrica criarRetiradaV2 monta cada estado do fluxo 2 dentro dos CHECKs', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    for (const situacao of ['ABERTA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'CONFERIDA'] as EstadoRetiradaV2[]) {
      const r = await criarRetiradaV2(db, operador, { situacao, gestor, decisao: [{ destino: 'BOM' }, { destino: 'PROBLEMA', motivo: 'USADO' }] });
      const [linha] = await db.select().from(retiradasFull).where(eq(retiradasFull.id, r.id));
      expect(linha).toMatchObject({ situacao, fluxoVersao: 2 });
      const fotos = await db.select().from(evidencias).where(eq(evidencias.retiradaId, r.id));
      const esperadas = situacao === 'ABERTA' ? 0 : 1 + 2 * 12 + (situacao === 'CONFERIDA' ? 1 : 0);
      expect(fotos).toHaveLength(esperadas);
      const itens = await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id)).orderBy(itensRetiradaFull.criadoEm);
      if (situacao === 'AGUARDANDO_GUARDAR' || situacao === 'CONFERIDA') {
        expect(new Set(itens.map((i) => `${i.destino}:${i.motivo}`))).toEqual(new Set(['BOM:null', 'PROBLEMA:USADO']));
      } else {
        expect(itens.every((i) => i.destino === null)).toBe(true);
      }
      if (situacao === 'CONFERIDA') {
        expect(itens.find((i) => i.destino === 'BOM')!.entrouNaPlanilhaEm).not.toBeNull();
        expect(itens.find((i) => i.destino === 'PROBLEMA')!.entrouNaPlanilhaEm).toBeNull();
      }
    }
  });
});

describe('0027: fotos da retirada', () => {
  it('várias fotos de CHAT por retirada; uma etiqueta e um GUARDADO por retirada; uma foto por tipo e item', async () => {
    const r = await criarRetiradaV2(db, operador, { fotos: 'nenhuma' });
    const [itemA, itemB] = r.itens;
    const base = { retiradaId: r.id, tipoConteudo: 'image/jpeg', tamanhoOriginal: 10, sha256Original: 'a'.repeat(64) };
    const nova = (extra: Partial<typeof evidencias.$inferInsert>) => db.insert(evidencias).values({ ...base, idCliente: randomUUID(), tipo: 'CHAT', ...extra });
    await nova({ origemChat: true });
    await nova({ origemChat: true });
    await nova({ tipo: 'FOTO_1_ETIQUETA' });
    expect(await codigoDoErro(nova({ tipo: 'FOTO_1_ETIQUETA' }))).toBe('23505');
    await nova({ tipo: 'GUARDADO' });
    expect(await codigoDoErro(nova({ tipo: 'GUARDADO' }))).toBe('23505');
    await nova({ tipo: 'PROD_FRENTE', itemRetiradaId: itemA });
    await nova({ tipo: 'PROD_FRENTE', itemRetiradaId: itemB });
    expect(await codigoDoErro(nova({ tipo: 'PROD_FRENTE', itemRetiradaId: itemA }))).toBe('23505');
  });
});

describe('0027: chat da retirada', () => {
  async function conversa(retiradaId: string, empresaId: string) {
    return db.insert(conversasRetirada).values({ retiradaId, empresaId, situacao: 'AGUARDANDO_GESTOR', ultimaMensagemEm: new Date(), ultimaDoPerfil: 'OPERADOR' });
  }
  async function mensagem(retiradaId: string, empresaId: string) {
    return db.insert(mensagensRetirada).values({ retiradaId, empresaId, autorId: operador.id, autorPerfil: 'OPERADOR', texto: 'Oi' });
  }

  it('a empresa da conversa e da mensagem é a da retirada (FK composta)', async () => {
    const outra = await criarEmpresaTeste(db, { nome: 'Outra' });
    const r = await criarRetiradaV2(db, operador);
    expect(await codigoDoErro(conversa(r.id, outra))).toBe('23503');
    expect(await codigoDoErro(mensagem(r.id, outra))).toBe('23503');
  });

  it('mudar a empresa da retirada leva a conversa e as mensagens junto (on update cascade); apagar a retirada apaga o chat', async () => {
    const empresa = await empresaPadraoTeste(db);
    const outra = await criarEmpresaTeste(db, { nome: 'Outra' });
    const r = await criarRetiradaV2(db, operador, { empresaId: empresa });
    await conversa(r.id, empresa);
    await mensagem(r.id, empresa);
    await db.update(retiradasFull).set({ empresaId: outra }).where(eq(retiradasFull.id, r.id));
    expect((await db.select().from(conversasRetirada).where(eq(conversasRetirada.retiradaId, r.id)))[0].empresaId).toBe(outra);
    expect((await db.select().from(mensagensRetirada).where(eq(mensagensRetirada.retiradaId, r.id)))[0].empresaId).toBe(outra);
    await db.delete(retiradasFull).where(eq(retiradasFull.id, r.id));
    expect(await db.select().from(conversasRetirada)).toHaveLength(0);
    expect(await db.select().from(mensagensRetirada)).toHaveLength(0);
  });

  it('mensagem: texto ou foto; perfil de quem escreve; situação da conversa', async () => {
    const empresa = await empresaPadraoTeste(db);
    const r = await criarRetiradaV2(db, operador, { empresaId: empresa });
    expect(
      await codigoDoErro(db.insert(mensagensRetirada).values({ retiradaId: r.id, empresaId: empresa, autorPerfil: 'OPERADOR', texto: null })),
    ).toBe('23514');
    expect(await codigoDoErro(db.insert(mensagensRetirada).values({ retiradaId: r.id, empresaId: empresa, autorPerfil: 'FISCAL', texto: 'x' }))).toBe('23514');
    expect(
      await codigoDoErro(
        db.insert(conversasRetirada).values({ retiradaId: r.id, empresaId: empresa, situacao: 'OUTRA', ultimaMensagemEm: new Date(), ultimaDoPerfil: 'OPERADOR' }),
      ),
    ).toBe('23514');
  });
});
