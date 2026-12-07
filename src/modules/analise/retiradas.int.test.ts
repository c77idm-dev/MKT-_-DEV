import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eventosHistorico, evidencias, itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2, fotoRetiradaTeste, type OpcoesRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import {
  confirmarDecisaoRetiradaAposEdicao,
  decidirAnaliseRetirada,
  MENSAGEM_FOTOS_REFEITAS,
  pedirCorrecaoRetirada,
  type EntradaDecisaoRetirada,
} from './retiradas';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-04T15:00:00Z');
let A: string;
let B: string;
let gestor: UsuarioSessao;
let operador: UsuarioSessao;
let fiscal: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
});
afterAll(async () => {
  await sql.end();
});

function v2(situacao: OpcoesRetiradaV2['situacao'] = 'AGUARDANDO_ANALISE', o: OpcoesRetiradaV2 = {}) {
  return criarRetiradaV2(db, operador, { situacao, empresaId: A, ...o });
}
async function linha(id: string) {
  const [r] = await db.select().from(retiradasFull).where(eq(retiradasFull.id, id));
  return r;
}
async function itens(id: string) {
  return db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, id)).orderBy(asc(itensRetiradaFull.criadoEm), asc(itensRetiradaFull.id));
}
async function eventos(id: string, acao: string) {
  return db
    .select()
    .from(eventosHistorico)
    .where(and(eq(eventosHistorico.entidade, 'retirada_full'), eq(eventosHistorico.entidadeId, id), eq(eventosHistorico.acao, acao)))
    .orderBy(asc(eventosHistorico.id));
}

const todosBom = (retiradaId: string, m: Partial<EntradaDecisaoRetirada> = {}): EntradaDecisaoRetirada => ({
  retiradaId,
  dadosVersao: 1,
  geral: { destino: 'BOM', motivo: null },
  porItem: [],
  observacao: null,
  ...m,
});

describe('decidirAnaliseRetirada (E35)', () => {
  it('todos Bom: itens no Estoque Bom, Aguardando guardar, versão e evento com os hashes por item e o da etiqueta', async () => {
    const r = await v2();
    const res = await decidirAnaliseRetirada(db, todosBom(r.id, { observacao: '  Tudo lacrado.  ' }), gestor, AGORA);
    expect(res).toEqual({ decisaoVersao: 1, alterada: false });
    expect(await linha(r.id)).toMatchObject({
      situacao: 'AGUARDANDO_GUARDAR',
      decisaoVersao: 1,
      analisadaEm: AGORA,
      analisadaPor: gestor.id,
      analiseObservacao: 'Tudo lacrado.',
      editadaAposDecisaoEm: null,
      concluidaEm: null,
    });
    expect((await itens(r.id)).map((i) => [i.destino, i.motivo, i.entrouNaPlanilhaEm])).toEqual([
      ['BOM', null, null],
      ['BOM', null, null],
    ]);
    const [ev] = await eventos(r.id, 'retirada_full_analise_decidida');
    expect(ev).toMatchObject({ de: 'AGUARDANDO_ANALISE', para: 'AGUARDANDO_GUARDAR', usuarioId: gestor.id });
    const dados = ev.dados as { porItem: unknown[]; fotos: Record<string, Record<string, string>>; etiqueta: string; decisaoVersao: number; dadosVersao: number };
    expect(dados).toMatchObject({ geral: { destino: 'BOM', motivo: null }, observacao: 'Tudo lacrado.', dadosVersao: 1, decisaoVersao: 1 });
    expect(dados.porItem).toEqual(r.itens.map((itemId) => ({ itemId, destino: 'BOM', motivo: null })));
    expect(Object.keys(dados.fotos).sort()).toEqual([...r.itens].sort());
    expect(Object.keys(dados.fotos[r.itens[0]])).toHaveLength(12);
    const [frente] = await db.select().from(evidencias).where(eq(evidencias.id, r.fotos.porItem[r.itens[0]].PROD_FRENTE!));
    expect(dados.fotos[r.itens[0]].PROD_FRENTE).toBe(frente.sha256Final);
    const [etiqueta] = await db.select().from(evidencias).where(eq(evidencias.id, r.fotos.etiqueta!));
    expect(dados.etiqueta).toBe(etiqueta.sha256Final);
    // No fluxo 2 não há "concluída" nem "destino decidido" pelo Operador.
    expect(await eventos(r.id, 'retirada_full_concluida')).toEqual([]);
  });

  it('todos Problema com motivo; Problema sem motivo e motivo Ausente recusados', async () => {
    const r = await v2();
    await expect(decidirAnaliseRetirada(db, todosBom(r.id, { geral: { destino: 'PROBLEMA', motivo: null } }), gestor, AGORA)).rejects.toThrow(
      'Escolha o motivo do Estoque Problema.',
    );
    await expect(decidirAnaliseRetirada(db, todosBom(r.id, { geral: { destino: 'PROBLEMA', motivo: 'AUSENTE' } }), gestor, AGORA)).rejects.toThrow(
      'Escolha o motivo do Estoque Problema.',
    );
    await decidirAnaliseRetirada(db, todosBom(r.id, { geral: { destino: 'PROBLEMA', motivo: 'USADO' } }), gestor, AGORA);
    expect((await itens(r.id)).map((i) => [i.destino, i.motivo])).toEqual([
      ['PROBLEMA', 'USADO'],
      ['PROBLEMA', 'USADO'],
    ]);
  });

  it('mista pelo ajuste por item (o ajuste vence o geral); sem geral, todo item precisa estar decidido', async () => {
    const r = await v2();
    await expect(
      decidirAnaliseRetirada(db, todosBom(r.id, { geral: null, porItem: [{ itemId: r.itens[0], destino: 'BOM', motivo: null }] }), gestor, AGORA),
    ).rejects.toThrow('Decida o estoque de todos os itens.');
    await decidirAnaliseRetirada(db, todosBom(r.id, { porItem: [{ itemId: r.itens[1], destino: 'PROBLEMA', motivo: 'AVARIADO' }] }), gestor, AGORA);
    expect((await itens(r.id)).map((i) => [i.destino, i.motivo])).toEqual([
      ['BOM', null],
      ['PROBLEMA', 'AVARIADO'],
    ]);
  });

  it('mudar a decisão em Aguardando guardar sobe a versão e grava o evento de alteração com antes e depois', async () => {
    const r = await v2();
    await decidirAnaliseRetirada(db, todosBom(r.id, { observacao: 'Primeira' }), gestor, AGORA);
    const depois = new Date(AGORA.getTime() + 60_000);
    const res = await decidirAnaliseRetirada(db, todosBom(r.id, { geral: { destino: 'PROBLEMA', motivo: 'DIVERGENTE' } }), gestor, depois);
    expect(res).toEqual({ decisaoVersao: 2, alterada: true });
    expect(await linha(r.id)).toMatchObject({ situacao: 'AGUARDANDO_GUARDAR', decisaoVersao: 2, analisadaEm: depois, analiseObservacao: null });
    const [ev] = await eventos(r.id, 'retirada_full_analise_decisao_alterada');
    expect(ev).toMatchObject({ de: null, para: null });
    expect(ev.dados).toMatchObject({
      antes: { observacao: 'Primeira', itens: [{ destino: 'BOM' }, { destino: 'BOM' }] },
      depois: { observacao: null, itens: [{ destino: 'PROBLEMA', motivo: 'DIVERGENTE' }, { destino: 'PROBLEMA', motivo: 'DIVERGENTE' }] },
      decisaoVersao: 2,
    });
  });

  it('dadosVersao velha (o Operador refez foto) é recusada', async () => {
    const r = await v2();
    await db.update(retiradasFull).set({ dadosVersao: 2 }).where(eq(retiradasFull.id, r.id));
    await expect(decidirAnaliseRetirada(db, todosBom(r.id), gestor, AGORA)).rejects.toThrow(MENSAGEM_FOTOS_REFEITAS);
    expect(await linha(r.id)).toMatchObject({ situacao: 'AGUARDANDO_ANALISE', decisaoVersao: 0 });
  });

  it('foto que não está pronta, foto que falta e etiqueta que falta recusam; "Sem defeito" dispensa o Defeito', async () => {
    const processando = await v2('AGUARDANDO_ANALISE', { situacaoFotos: 'PROCESSANDO' });
    await expect(decidirAnaliseRetirada(db, todosBom(processando.id), gestor, AGORA)).rejects.toThrow('Ainda há fotos que não estão prontas');

    const faltando = await v2();
    await db.delete(evidencias).where(eq(evidencias.id, faltando.fotos.porItem[faltando.itens[1]].ETIQ_2!));
    await expect(decidirAnaliseRetirada(db, todosBom(faltando.id), gestor, AGORA)).rejects.toThrow('Etiq. 2 do item 2');

    const semEtiqueta = await v2();
    await db.delete(evidencias).where(eq(evidencias.id, semEtiqueta.fotos.etiqueta!));
    await expect(decidirAnaliseRetirada(db, todosBom(semEtiqueta.id), gestor, AGORA)).rejects.toThrow('Ainda há fotos que não estão prontas');

    const semDefeito = await v2('AGUARDANDO_ANALISE', { itens: [{ descricao: 'Sem defeito', quantidade: 1, semDefeito: true }] });
    await expect(decidirAnaliseRetirada(db, todosBom(semDefeito.id), gestor, AGORA)).resolves.toMatchObject({ decisaoVersao: 1 });

    // Uma foto extra que existe (o Defeito do item "Sem defeito") também precisa estar pronta.
    const extra = await v2('AGUARDANDO_ANALISE', { itens: [{ descricao: 'Sem defeito', quantidade: 1, semDefeito: true }] });
    await fotoRetiradaTeste(db, { retiradaId: extra.id, itemId: extra.itens[0], tipo: 'PROD_DEFEITO', situacao: 'FALHOU' });
    await expect(decidirAnaliseRetirada(db, todosBom(extra.id), gestor, AGORA)).rejects.toThrow('Defeito do item 1');
  });

  it('item de outra retirada e item repetido recusados', async () => {
    const r = await v2();
    const outra = await v2();
    await expect(
      decidirAnaliseRetirada(db, todosBom(r.id, { porItem: [{ itemId: outra.itens[0], destino: 'BOM', motivo: null }] }), gestor, AGORA),
    ).rejects.toThrow('Item não encontrado nesta retirada.');
    await expect(
      decidirAnaliseRetirada(
        db,
        todosBom(r.id, {
          porItem: [
            { itemId: r.itens[0], destino: 'BOM', motivo: null },
            { itemId: r.itens[0], destino: 'BOM', motivo: null },
          ],
        }),
        gestor,
        AGORA,
      ),
    ).rejects.toThrow('Item repetido na decisão.');
    expect((await itens(outra.id)).map((i) => i.destino)).toEqual([null, null]);
  });

  it('Operador e Fiscal recusados; outra empresa e apagada = não encontrada; v1 recusada; Aberta e Conferida recusadas', async () => {
    const r = await v2();
    await expect(decidirAnaliseRetirada(db, todosBom(r.id), operador, AGORA)).rejects.toThrow('Só o Gestor decide a análise.');
    await expect(decidirAnaliseRetirada(db, todosBom(r.id), fiscal, AGORA)).rejects.toThrow('Só o Gestor decide a análise.');

    // Só o Gestor decide e ele vê todas as empresas pelo perfil (E34): "outra empresa" só existe para quem tem vínculo, e a
    // resposta é a mesma da inexistente e da apagada (exigirAcessoRetirada dentro da trava).
    await expect(decidirAnaliseRetirada(db, todosBom('00000000-0000-4000-8000-000000000000'), gestor, AGORA)).rejects.toThrow('Retirada não encontrada.');
    await expect(decidirAnaliseRetirada(db, todosBom('nao-e-uuid'), gestor, AGORA)).rejects.toThrow('Retirada não encontrada.');
    const apagada = await v2();
    await db.update(retiradasFull).set({ apagadaEm: new Date() }).where(eq(retiradasFull.id, apagada.id));
    await expect(decidirAnaliseRetirada(db, todosBom(apagada.id), gestor, AGORA)).rejects.toThrow('Retirada não encontrada.');
    const deB = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE', empresaId: B });
    await expect(decidirAnaliseRetirada(db, todosBom(deB.id), gestor, AGORA)).resolves.toMatchObject({ decisaoVersao: 1 });

    const v1 = await criarRetiradaTeste(db, operador, { itens: [{ quantidade: 1 }], empresaId: A });
    await expect(decidirAnaliseRetirada(db, todosBom(v1.id), gestor, AGORA)).rejects.toThrow('Esta retirada segue o fluxo antigo');

    const aberta = await v2('ABERTA');
    await expect(decidirAnaliseRetirada(db, todosBom(aberta.id, { dadosVersao: 0 }), gestor, AGORA)).rejects.toThrow('Esta retirada não está aguardando a análise.');
    const conferida = await v2('CONFERIDA');
    await expect(decidirAnaliseRetirada(db, todosBom(conferida.id), gestor, AGORA)).rejects.toThrow('O Operador já guardou esta retirada');
  });

  it('corrida decidir × refazer foto: só um vence; se a foto vier antes, a decisão é recusada', async () => {
    const r = await v2();
    const refazer = db.transaction(async (tx) => {
      // O registro da foto trava a retirada e sobe a versão (aoMudarRetirada, Frente A).
      await tx.select({ id: retiradasFull.id }).from(retiradasFull).where(eq(retiradasFull.id, r.id)).for('update');
      await tx.update(retiradasFull).set({ dadosVersao: 2 }).where(eq(retiradasFull.id, r.id));
    });
    const [decisao, foto] = await Promise.allSettled([decidirAnaliseRetirada(db, todosBom(r.id), gestor, AGORA), refazer]);
    expect(foto.status).toBe('fulfilled');
    const final = await linha(r.id);
    if (decisao.status === 'fulfilled') {
      expect(final).toMatchObject({ situacao: 'AGUARDANDO_GUARDAR', decisaoVersao: 1, dadosVersao: 2 });
    } else {
      expect(String(decisao.reason)).toContain(MENSAGEM_FOTOS_REFEITAS);
      expect(final).toMatchObject({ situacao: 'AGUARDANDO_ANALISE', decisaoVersao: 0, dadosVersao: 2 });
    }
  });
});

describe('confirmarDecisaoRetiradaAposEdicao (E35)', () => {
  it('zera a edição pendente e grava o evento; repetir não faz nada; versão velha recusada', async () => {
    const r = await v2('AGUARDANDO_GUARDAR', { gestor });
    await db.update(retiradasFull).set({ editadaAposDecisaoEm: new Date(), dadosVersao: 2 }).where(eq(retiradasFull.id, r.id));
    await expect(confirmarDecisaoRetiradaAposEdicao(db, { retiradaId: r.id, dadosVersao: 1 }, gestor, AGORA)).rejects.toThrow(MENSAGEM_FOTOS_REFEITAS);
    await confirmarDecisaoRetiradaAposEdicao(db, { retiradaId: r.id, dadosVersao: 2 }, gestor, AGORA);
    expect(await linha(r.id)).toMatchObject({ editadaAposDecisaoEm: null, situacao: 'AGUARDANDO_GUARDAR', decisaoVersao: 1 });
    const [ev] = await eventos(r.id, 'retirada_full_analise_decisao_confirmada');
    expect(ev.dados).toMatchObject({ dadosVersao: 2, decisaoVersao: 1 });
    await confirmarDecisaoRetiradaAposEdicao(db, { retiradaId: r.id, dadosVersao: 2 }, gestor, AGORA);
    expect(await eventos(r.id, 'retirada_full_analise_decisao_confirmada')).toHaveLength(1);
  });

  it('fora de Aguardando guardar recusa; Operador recusado', async () => {
    const r = await v2();
    await expect(confirmarDecisaoRetiradaAposEdicao(db, { retiradaId: r.id, dadosVersao: 1 }, gestor, AGORA)).rejects.toThrow('não está aguardando guardar');
    await expect(confirmarDecisaoRetiradaAposEdicao(db, { retiradaId: r.id, dadosVersao: 1 }, operador, AGORA)).rejects.toThrow('Só o Gestor');
  });
});

describe('pedirCorrecaoRetirada (E35)', () => {
  it('volta a Aberta com o motivo, apaga só as fotos recusadas (etiqueta e foto de um item) e grava os eventos', async () => {
    const r = await v2();
    await pedirCorrecaoRetirada(
      db,
      {
        retiradaId: r.id,
        motivo: '  A etiqueta 2 do item 2 está desfocada.  ',
        fotosRecusadas: [
          { itemId: r.itens[1], tipo: 'ETIQ_2' },
          { itemId: null, tipo: 'FOTO_1_ETIQUETA' },
          { itemId: r.itens[1], tipo: 'ETIQ_2' },
        ],
      },
      gestor,
      AGORA,
    );
    expect(await linha(r.id)).toMatchObject({
      situacao: 'ABERTA',
      correcaoPedidaMotivo: 'A etiqueta 2 do item 2 está desfocada.',
      correcaoPedidaEm: AGORA,
      dadosVersao: 2,
    });
    const restantes = await db.select().from(evidencias).where(eq(evidencias.retiradaId, r.id));
    expect(restantes.map((e) => e.id)).not.toContain(r.fotos.etiqueta);
    expect(restantes.map((e) => e.id)).not.toContain(r.fotos.porItem[r.itens[1]].ETIQ_2);
    // O ETIQ_2 do item 1 fica.
    expect(restantes.map((e) => e.id)).toContain(r.fotos.porItem[r.itens[0]].ETIQ_2);
    expect(restantes).toHaveLength(24 + 1 - 2);
    const removidas = await eventos(r.id, 'evidencia_removida');
    expect(removidas).toHaveLength(2);
    expect(removidas.map((e) => (e.dados as { correcaoPedida: boolean }).correcaoPedida)).toEqual([true, true]);
    const [ev] = await eventos(r.id, 'retirada_full_correcao_pedida');
    expect(ev).toMatchObject({ de: 'AGUARDANDO_ANALISE', para: 'ABERTA' });
    expect(ev.dados).toMatchObject({ motivo: 'A etiqueta 2 do item 2 está desfocada.', dadosVersao: 2 });
    expect((ev.dados as { fotosRecusadas: unknown[] }).fotosRecusadas).toHaveLength(2);
  });

  it('sem foto recusada só devolve (a versão não sobe); motivo de 2 e de 501 caracteres recusados', async () => {
    const r = await v2();
    await expect(pedirCorrecaoRetirada(db, { retiradaId: r.id, motivo: 'ok', fotosRecusadas: [] }, gestor, AGORA)).rejects.toThrow('de 3 a 500 caracteres');
    await expect(pedirCorrecaoRetirada(db, { retiradaId: r.id, motivo: 'x'.repeat(501), fotosRecusadas: [] }, gestor, AGORA)).rejects.toThrow('de 3 a 500 caracteres');
    await pedirCorrecaoRetirada(db, { retiradaId: r.id, motivo: 'Confira as quantidades.', fotosRecusadas: [] }, gestor, AGORA);
    expect(await linha(r.id)).toMatchObject({ situacao: 'ABERTA', dadosVersao: 1 });
    expect(await db.select().from(evidencias).where(eq(evidencias.retiradaId, r.id))).toHaveLength(25);
  });

  it('foto inválida, item de outra retirada, fora de Aguardando análise e Operador recusados', async () => {
    const r = await v2();
    const outra = await v2();
    await expect(
      pedirCorrecaoRetirada(db, { retiradaId: r.id, motivo: 'Refazer.', fotosRecusadas: [{ itemId: null, tipo: 'PROD_FRENTE' }] }, gestor, AGORA),
    ).rejects.toThrow('Foto recusada inválida.');
    await expect(
      pedirCorrecaoRetirada(db, { retiradaId: r.id, motivo: 'Refazer.', fotosRecusadas: [{ itemId: r.itens[0], tipo: 'GUARDADO' }] }, gestor, AGORA),
    ).rejects.toThrow('Foto recusada inválida.');
    await expect(
      pedirCorrecaoRetirada(db, { retiradaId: r.id, motivo: 'Refazer.', fotosRecusadas: [{ itemId: outra.itens[0], tipo: 'PROD_FRENTE' }] }, gestor, AGORA),
    ).rejects.toThrow('Item não encontrado nesta retirada.');
    expect(await db.select().from(evidencias).where(eq(evidencias.retiradaId, outra.id))).toHaveLength(25);
    await expect(pedirCorrecaoRetirada(db, { retiradaId: r.id, motivo: 'Refazer.', fotosRecusadas: [] }, operador, AGORA)).rejects.toThrow('Só o Gestor');
    const decidida = await v2('AGUARDANDO_GUARDAR');
    await expect(pedirCorrecaoRetirada(db, { retiradaId: decidida.id, motivo: 'Refazer.', fotosRecusadas: [] }, gestor, AGORA)).rejects.toThrow(
      'Só dá para pedir correção de uma retirada aguardando a análise.',
    );
  });
});
