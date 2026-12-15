import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { empresas, evidencias, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { escopoDe } from '@/modules/empresas/escopo';
import { registrarEvento } from '@/modules/historico/eventos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarProdutoTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2, fotoRetiradaTeste, type OpcoesRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { devolucaoV2Teste } from './apoio-testes';
import { contagemParaDecidir } from './consultas';
import { contagemParaDecidirRetiradas, detalheDaAnaliseRetirada, filaDeAnaliseRetiradas } from './consultas-retiradas';

const { db, sql } = criarDbTeste();
let A: string;
let B: string;
let gestor: UsuarioSessao;
let opA: UsuarioSessao;
let opB: UsuarioSessao;

async function escopo(id: string, usuario: UsuarioSessao = gestor) {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
  return escopoDe({ id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa }, usuario);
}
function v2(situacao: OpcoesRetiradaV2['situacao'], o: OpcoesRetiradaV2 = {}) {
  const empresaId = o.empresaId ?? A;
  return criarRetiradaV2(db, empresaId === A ? opA : opB, { situacao, empresaId, gestor, ...o });
}
async function mudar(id: string, valores: Partial<typeof retiradasFull.$inferInsert>) {
  await db.update(retiradasFull).set(valores).where(eq(retiradasFull.id, id));
}

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  opB = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
});
afterAll(async () => {
  await sql.end();
});

describe('filaDeAnaliseRetiradas (E35)', () => {
  it('(extra) o cartão traz quem enviou para análise (id e nome)', async () => {
    await v2('AGUARDANDO_ANALISE');
    const fila = await filaDeAnaliseRetiradas(db, await escopo(A));
    expect(fila.paraDecidir[0]).toMatchObject({ enviadaPorId: opA.id, enviadaPorNome: opA.nome });
  });

  it('(extra) a decidida traz quem decidiu (id e nome); a não decidida, nulos', async () => {
    await v2('AGUARDANDO_GUARDAR');
    await v2('AGUARDANDO_ANALISE');
    const fila = await filaDeAnaliseRetiradas(db, await escopo(A));
    expect(fila.aguardandoGuardar[0]).toMatchObject({ analisadaPorId: gestor.id, analisadaPorNome: gestor.nome });
    expect(fila.paraDecidir[0]).toMatchObject({ analisadaPorId: null, analisadaPorNome: null });
  });

  it('Para decidir: só a empresa do escopo, a enviada há mais tempo primeiro; Aberta, Conferida, v1 e apagada fora', async () => {
    const velha = await v2('AGUARDANDO_ANALISE', { enviadaAnaliseEm: new Date('2026-12-01T10:00:00Z') });
    const nova = await v2('AGUARDANDO_ANALISE', { enviadaAnaliseEm: new Date('2026-12-02T10:00:00Z') });
    const apagada = await v2('AGUARDANDO_ANALISE');
    await mudar(apagada.id, { apagadaEm: new Date() });
    await v2('AGUARDANDO_ANALISE', { empresaId: B });
    await v2('ABERTA');
    await v2('CONFERIDA');
    await criarRetiradaTeste(db, opA, { itens: [{ quantidade: 1 }], empresaId: A });

    const fila = await filaDeAnaliseRetiradas(db, await escopo(A));
    expect(fila.paraDecidir.map((c) => c.codigo)).toEqual([velha.codigo, nova.codigo]);
    expect(fila.paraDecidir[0]).toMatchObject({
      situacao: 'AGUARDANDO_ANALISE',
      itens: 2,
      unidades: 3,
      fotosProntas: 24,
      fotosEsperadas: 24,
      editada: false,
      guardaVencida: false,
      decisao: null,
      dadosVersao: 1,
      decisaoVersao: 0,
    });
    expect(fila.revisar).toEqual([]);
    expect(fila.aguardandoGuardar).toEqual([]);
    expect((await filaDeAnaliseRetiradas(db, await escopo(B))).paraDecidir).toHaveLength(1);
  });

  it('"Sem defeito" tira o Defeito das esperadas; foto ainda processando não conta como pronta', async () => {
    const r = await v2('AGUARDANDO_ANALISE', {
      itens: [
        { descricao: 'A', quantidade: 1, semDefeito: true },
        { descricao: 'B', quantidade: 1 },
      ],
      fotos: 'nenhuma',
    });
    await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: r.itens[0], tipo: 'PROD_FRENTE' });
    await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: r.itens[0], tipo: 'PROD_DEFEITO' });
    await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: r.itens[1], tipo: 'PROD_FRENTE', situacao: 'PROCESSANDO' });
    const [c] = (await filaDeAnaliseRetiradas(db, await escopo(A))).paraDecidir;
    expect(c).toMatchObject({ fotosEsperadas: 23, fotosProntas: 1 });
  });

  it('decididas: a guarda vencida primeiro; a editada depois da decisão vai para Revisar; a refeita depois do envio fica marcada', async () => {
    const AGORA = new Date('2026-12-03T15:00:00Z'); // 12:00 em São Paulo
    const hoje = await v2('AGUARDANDO_GUARDAR', { analisadaEm: new Date('2026-12-03T13:00:00Z'), decisao: [{ destino: 'BOM' }, { destino: 'PROBLEMA', motivo: 'USADO' }] });
    // 23:30 de 02/12 em São Paulo: venceu à meia-noite.
    const ontem = await v2('AGUARDANDO_GUARDAR', { analisadaEm: new Date('2026-12-03T02:30:00Z'), decisao: 'PROBLEMA' });
    const editada = await v2('AGUARDANDO_GUARDAR', { analisadaEm: new Date('2026-12-03T11:00:00Z') });
    await mudar(editada.id, { editadaAposDecisaoEm: new Date(), dadosVersao: 2 });
    const refeita = await v2('AGUARDANDO_ANALISE', { enviadaAnaliseEm: new Date('2026-12-03T10:00:00Z') });
    await registrarEvento(db, {
      entidade: 'retirada_full',
      entidadeId: refeita.id,
      acao: 'retirada_full_editada_pelo_operador',
      usuarioId: opA.id,
      em: new Date('2026-12-03T11:00:00Z'),
    });
    await mudar(hoje.id, { analiseObservacao: 'Caixa amassada' });

    const fila = await filaDeAnaliseRetiradas(db, await escopo(A), AGORA);
    expect(fila.aguardandoGuardar.map((c) => c.codigo)).toEqual([ontem.codigo, hoje.codigo]);
    expect(fila.aguardandoGuardar[0]).toMatchObject({ guardaVencida: true, decisao: 'PROBLEMA', decisaoVersao: 1 });
    expect(fila.aguardandoGuardar[1]).toMatchObject({ guardaVencida: false, decisao: 'MISTA', observacao: 'Caixa amassada' });
    expect(fila.revisar.map((c) => c.codigo)).toEqual([editada.codigo]);
    expect(fila.revisar[0]).toMatchObject({ editada: true, dadosVersao: 2 });
    expect(fila.paraDecidir.map((c) => [c.codigo, c.editada])).toEqual([[refeita.codigo, true]]);
  });
});

describe('contagemParaDecidir soma as retiradas (E35)', () => {
  it('devoluções e retiradas aguardando a análise, por empresa', async () => {
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: opA, operador: opA, gestor });
    await v2('AGUARDANDO_ANALISE');
    await v2('AGUARDANDO_ANALISE');
    await v2('AGUARDANDO_GUARDAR');
    await v2('AGUARDANDO_ANALISE', { empresaId: B });
    expect(await contagemParaDecidirRetiradas(db, await escopo(A))).toBe(2);
    expect(await contagemParaDecidir(db, await escopo(A))).toBe(3);
    expect(await contagemParaDecidir(db, await escopo(B))).toBe(1);
  });
});

describe('detalheDaAnaliseRetirada (E35)', () => {
  it('a etiqueta e as 12 de cada item na ordem da grade, com link; o "Sem defeito"; outra empresa e apagada = não encontrada', async () => {
    const produto = await criarProdutoTeste(db, { sku: 'SKU-RF-1', descricao: 'Fone de ouvido' });
    const r = await v2('AGUARDANDO_ANALISE', {
      itens: [
        { produtoId: produto, eanLido: '7891', quantidade: 2, observacao: 'Caixa amassada' },
        { descricao: 'Peça sem cadastro', eanLido: '7892', quantidade: 1, semDefeito: true },
      ],
    });
    const det = await detalheDaAnaliseRetirada(db, gestor, r.id);
    expect(det).toMatchObject({ codigo: r.codigo, situacao: 'AGUARDANDO_ANALISE', fluxoVersao: 2, dadosVersao: 1, decisaoVersao: 0, decisao: null, guardado: null });
    expect(det.etiqueta).toMatchObject({ tipo: 'FOTO_1_ETIQUETA', situacao: 'PRONTA', id: r.fotos.etiqueta });
    expect(typeof det.etiqueta.url).toBe('string');
    expect(det.itens.map((i) => [i.numero, i.rotulo, i.descricao, i.quantidade, i.semDefeito, i.fotosProntas, i.fotosExigidas])).toEqual([
      [1, 'Item 1 (SKU SKU-RF-1)', 'Fone de ouvido', 2, false, 12, 12],
      [2, 'Item 2 (EAN 7892)', 'Peça sem cadastro', 1, true, 11, 11],
    ]);
    expect(det.itens[0].observacao).toBe('Caixa amassada');
    expect(det.itens[0].fotos.map((f) => f.tipo)).toEqual([
      'PROD_FRENTE',
      'PROD_VERSO',
      'PROD_LADO_E',
      'PROD_LADO_D',
      'PROD_TOPO',
      'PROD_BASE',
      'PROD_EMBALAGEM',
      'PROD_DEFEITO',
      'ETIQ_1',
      'ETIQ_2',
      'ETIQ_3',
      'CODIGO_BARRAS',
    ]);
    expect(det.itens[0].fotos.every((f) => f.situacao === 'PRONTA' && typeof f.url === 'string')).toBe(true);
    expect(det.itens[1].fotos.find((f) => f.tipo === 'PROD_DEFEITO')).toMatchObject({ id: null, url: null });
    // A foto de um item não aparece no outro.
    expect(det.itens[1].fotos[0].id).toBe(r.fotos.porItem[r.itens[1]].PROD_FRENTE);

    await expect(detalheDaAnaliseRetirada(db, opB, r.id)).rejects.toThrow('Retirada não encontrada.');
    await expect(detalheDaAnaliseRetirada(db, opA, r.id)).resolves.toMatchObject({ codigo: r.codigo });
    await mudar(r.id, { apagadaEm: new Date() });
    await expect(detalheDaAnaliseRetirada(db, gestor, r.id)).rejects.toThrow('Retirada não encontrada.');
  });

  it('(extra, 11/12) o Vídeo de Prova de cada item, com link quando pronto; o item sem vídeo vem vazio; o vídeo não conta nas fotos', async () => {
    const r = await v2('AGUARDANDO_ANALISE', { video: true });
    await db.delete(evidencias).where(eq(evidencias.id, r.fotos.videoPorItem[r.itens[1]]));
    const det = await detalheDaAnaliseRetirada(db, gestor, r.id);
    expect(det.itens[0].video).toMatchObject({ tipo: 'VIDEO_PROVA', rotulo: 'Vídeo de Prova', id: r.fotos.videoPorItem[r.itens[0]], situacao: 'PRONTA' });
    expect(typeof det.itens[0].video.url).toBe('string');
    expect(det.itens[1].video).toMatchObject({ tipo: 'VIDEO_PROVA', id: null, situacao: null, url: null });
    expect(det.itens[0].fotos).toHaveLength(12);
    expect(det.itens[0].fotos.some((f) => f.tipo === 'VIDEO_PROVA')).toBe(false);
    expect(det.itens[0].fotosProntas).toBe(12);
  });

  it('a decidida traz a decisão e a guardada, a foto do guardado', async () => {
    const r = await v2('CONFERIDA', { decisao: [{ destino: 'BOM' }, { destino: 'PROBLEMA', motivo: 'AVARIADO' }] });
    const det = await detalheDaAnaliseRetirada(db, gestor, r.id);
    expect(det.decisao).toBe('MISTA');
    expect(det.itens.map((i) => [i.destino, i.motivo])).toEqual([
      ['BOM', null],
      ['PROBLEMA', 'AVARIADO'],
    ]);
    expect(det.guardado).toMatchObject({ tipo: 'GUARDADO', id: r.fotos.guardado });
    expect(det.guardadaEm).not.toBeNull();
  });
});
