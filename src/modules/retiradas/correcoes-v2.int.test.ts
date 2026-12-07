import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { evidencias, itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { listarEventos } from '@/modules/historico/eventos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { reabrirRetirada } from './correcoes';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-03T15:00:00Z');
let operador: UsuarioSessao;
let gestor: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  gestor = await criarUsuarioTeste(db, 'GESTOR');
});
afterAll(() => sql.end());

async function linha(id: string) {
  const [r] = await db.select().from(retiradasFull).where(eq(retiradasFull.id, id));
  return r;
}
async function itens(id: string) {
  return db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, id)).orderBy(itensRetiradaFull.criadoEm, itensRetiradaFull.id);
}
async function ultimoEvento(id: string, acao: string) {
  const eventos = (await listarEventos(db, 'retirada_full', id)).filter((e) => e.acao === acao);
  return eventos[eventos.length - 1];
}

const ZERADOS = {
  situacao: 'ABERTA',
  concluidaEm: null,
  enviadaAnaliseEm: null,
  enviadaAnalisePor: null,
  analisadaEm: null,
  analisadaPor: null,
  analiseObservacao: null,
  editadaAposDecisaoEm: null,
  guardadaEm: null,
  guardadaPor: null,
  correcaoPedidaMotivo: null,
  correcaoPedidaEm: null,
};

describe('(E35) reabrirRetirada dos estados novos (fluxo 2)', () => {
  it('Aguardando análise → Aberta: zera o envio; versões mantidas; evento com o retrato', async () => {
    const r = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE' });
    const antes = await linha(r.id);
    await reabrirRetirada(db, r.id, gestor, AGORA);
    expect(await linha(r.id)).toMatchObject({ ...ZERADOS, dadosVersao: antes.dadosVersao, decisaoVersao: antes.decisaoVersao });
    expect(await ultimoEvento(r.id, 'retirada_reaberta')).toMatchObject({
      de: 'AGUARDANDO_ANALISE',
      para: 'ABERTA',
      usuarioNome: gestor.nome,
      dados: { antes: { situacao: 'AGUARDANDO_ANALISE', enviadaAnaliseEm: antes.enviadaAnaliseEm?.toISOString(), enviadaAnalisePor: operador.id }, depois: { situacao: 'ABERTA' } },
    });
  });

  it('Aguardando guardar → Aberta: zera a análise, a edição depois da decisão e solta os destinos', async () => {
    const r = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR', gestor, decisao: [{ destino: 'BOM' }, { destino: 'PROBLEMA', motivo: 'USADO' }] });
    await db.update(retiradasFull).set({ analiseObservacao: 'Caixa rasgada', editadaAposDecisaoEm: AGORA }).where(eq(retiradasFull.id, r.id));
    await reabrirRetirada(db, r.id, gestor, AGORA);
    expect(await linha(r.id)).toMatchObject({ ...ZERADOS, decisaoVersao: 1 });
    expect((await itens(r.id)).map((i) => [i.destino, i.motivo])).toEqual([
      [null, null],
      [null, null],
    ]);
    const ev = await ultimoEvento(r.id, 'retirada_reaberta');
    expect(ev.de).toBe('AGUARDANDO_GUARDAR');
    expect(ev.dados).toMatchObject({
      antes: {
        analisadaPor: gestor.id,
        analiseObservacao: 'Caixa rasgada',
        editadaAposDecisaoEm: AGORA.toISOString(),
        itens: [
          { itemId: r.itens[0], destino: 'BOM', motivo: null },
          { itemId: r.itens[1], destino: 'PROBLEMA', motivo: 'USADO' },
        ],
      },
    });
  });

  it('Conferida (v2) → Aberta: zera o "Guardei" e a conclusão, mantém a 1.ª data da planilha', async () => {
    const r = await criarRetiradaV2(db, operador, { situacao: 'CONFERIDA', gestor });
    const primeira = (await itens(r.id)).map((i) => i.entrouNaPlanilhaEm);
    expect(primeira.every((d) => d !== null)).toBe(true);
    await reabrirRetirada(db, r.id, gestor, AGORA);
    expect(await linha(r.id)).toMatchObject(ZERADOS);
    const depois = await itens(r.id);
    expect(depois.map((i) => i.entrouNaPlanilhaEm)).toEqual(primeira);
    expect(depois.map((i) => i.destino)).toEqual([null, null]);
    expect((await ultimoEvento(r.id, 'retirada_reaberta')).dados).toMatchObject({ antes: { situacao: 'CONFERIDA', guardadaPor: operador.id } });
  });

  it('(M2) a foto do guardado fica como apagada ao reabrir, com o arquivo: o próximo "Guardei" pede foto nova; o histórico guarda os hashes', async () => {
    const r = await criarRetiradaV2(db, operador, { situacao: 'CONFERIDA' });
    const guardado = r.fotos.guardado!;
    const [antes] = await db.select().from(evidencias).where(eq(evidencias.id, guardado));
    await reabrirRetirada(db, r.id, gestor, AGORA);
    const [depois] = await db.select().from(evidencias).where(eq(evidencias.id, guardado));
    // A prova do "Guardei" anterior não se perde: a linha fica APAGADA (fora das telas e do "Guardei") e o arquivo continua.
    expect(depois).toMatchObject({ situacaoProcessamento: 'APAGADA', caminho: antes.caminho, sha256Final: antes.sha256Final });
    // As outras fotos (etiqueta e as 12 de cada item) ficam como estavam.
    const outras = await db.select().from(evidencias).where(eq(evidencias.retiradaId, r.id));
    expect(outras.filter((e) => e.id !== guardado).every((e) => e.situacaoProcessamento !== 'APAGADA')).toBe(true);
    expect(await ultimoEvento(r.id, 'evidencia_removida')).toMatchObject({
      usuarioNome: gestor.nome,
      dados: { evidenciaId: guardado, tipo: 'GUARDADO', sha256_original: antes.sha256Original, sha256_final: antes.sha256Final, reaberta: true, arquivoMantido: true },
    });
  });

  it('a correção pedida some ao reabrir', async () => {
    const r = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE' });
    await db.update(retiradasFull).set({ correcaoPedidaMotivo: 'Foto escura', correcaoPedidaEm: AGORA }).where(eq(retiradasFull.id, r.id));
    await reabrirRetirada(db, r.id, gestor, AGORA);
    expect(await linha(r.id)).toMatchObject({ correcaoPedidaMotivo: null, correcaoPedidaEm: null });
  });

  it('Aberta continua recusada; o Operador continua recusado', async () => {
    const aberta = await criarRetiradaV2(db, operador, { situacao: 'ABERTA' });
    await expect(reabrirRetirada(db, aberta.id, gestor, AGORA)).rejects.toThrow('Esta retirada já está Aberta.');
    const guardar = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR' });
    await expect(reabrirRetirada(db, guardar.id, operador, AGORA)).rejects.toThrow('Só o Gestor reabre retiradas.');
  });

  it('fluxo 1 sem mudança: Conferida → Aberta mantém os destinos dos itens', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Fone', eanLido: '789', quantidade: 2 }], concluidaEm: AGORA });
    await db.update(itensRetiradaFull).set({ destino: 'BOM' }).where(eq(itensRetiradaFull.retiradaId, r.id));
    await reabrirRetirada(db, r.id, gestor, AGORA);
    expect(await linha(r.id)).toMatchObject({ situacao: 'ABERTA', concluidaEm: null });
    expect((await itens(r.id)).map((i) => i.destino)).toEqual(['BOM']);
    expect((await ultimoEvento(r.id, 'retirada_reaberta')).dados).toEqual({
      antes: { situacao: 'CONFERIDA', concluidaEm: AGORA.toISOString() },
      depois: { situacao: 'ABERTA', concluidaEm: null },
    });
  });
});
