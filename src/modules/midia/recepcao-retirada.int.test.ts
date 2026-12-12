import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { evidencias, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { aoMudarRetirada } from '@/modules/retiradas/dados-versao';
import { autorizarEnvioRetiradaV2 } from '@/modules/retiradas/fotos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste, empresaPadraoTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { autorizarEnvio, registrarRecebida, type MetadadosEnvio } from './recepcao';

/**
 * (extra, E35) O despachante do upload da retirada (`autorizarEnvio` em `midia/recepcao.ts`): acesso por empresa nos dois
 * fluxos, lista fechada por `fluxo_versao`, v1 no autorizador de hoje, v2 no da Frente A (aqui substituído por um espião, para
 * o teste não depender do esqueleto) e o hook `aoMudarRetirada` depois do registro das fotos v2 que são edição.
 */
vi.mock('@/modules/retiradas/fotos', () => ({ autorizarEnvioRetiradaV2: vi.fn(async () => undefined) }));
vi.mock('@/modules/retiradas/dados-versao', () => ({ aoMudarRetirada: vi.fn(async () => undefined) }));

const { db, sql } = criarDbTeste();
let fila: FilaMemoria;
let empresa: string;
let operador: UsuarioSessao;
let deOutraEmpresa: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  fila = new FilaMemoria();
  definirFilaParaTestes(fila);
  vi.mocked(autorizarEnvioRetiradaV2).mockClear();
  vi.mocked(aoMudarRetirada).mockClear();
  empresa = await empresaPadraoTeste(db);
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', empresa);
  deOutraEmpresa = await criarUsuarioDaEmpresa(db, 'OPERADOR', await criarEmpresaTeste(db, { nome: 'Outra' }));
});
afterAll(async () => {
  await sql.end();
});

function meta(retiradaId: string, extra: Partial<MetadadosEnvio> = {}): MetadadosEnvio {
  return { idCliente: randomUUID(), devolucaoId: null, retiradaId, itemId: null, tipo: 'FOTO_1_ETIQUETA', tipoConteudo: 'image/jpeg', nome: 'foto.jpg', ...extra };
}
const recusa = (p: Promise<unknown>) => p.then(() => ({ status: 0, message: '' }), (e: { status: number; message: string }) => e);

describe('despachante do upload da retirada: fluxo 1 (o de hoje)', () => {
  it('a etiqueta e a foto do item continuam valendo, sem passar pelo autorizador v2', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }] });
    await autorizarEnvio(db, meta(r.id), 1000, operador);
    expect(autorizarEnvioRetiradaV2).not.toHaveBeenCalled();
  });

  it('tipo do fluxo 2 (as 12 e o GUARDADO) numa retirada v1 é recusado com 409', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }] });
    for (const extra of [{ tipo: 'PROD_FRENTE' as const, itemId: randomUUID() }, { tipo: 'PROD_FRENTE' as const }, { tipo: 'GUARDADO' as const }]) {
      const e = await recusa(autorizarEnvio(db, meta(r.id, extra), 1000, operador));
      expect(e).toMatchObject({ status: 409, message: 'Este tipo de foto não vale para esta retirada.' });
    }
  });

  it('(extra, 11/12) o Vídeo de Prova continua recusado no fluxo 1, com a mensagem de hoje (400)', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }] });
    for (const extra of [{ tipo: 'VIDEO_PROVA' as const, tipoConteudo: 'video/mp4' }]) {
      const e = await recusa(autorizarEnvio(db, meta(r.id, extra), 1000, operador));
      expect(e).toMatchObject({ status: 400, message: 'Na retirada do Full só vão a foto da etiqueta e a foto de cada item.' });
    }
    expect(autorizarEnvioRetiradaV2).not.toHaveBeenCalled();
  });

  it('retirada de outra empresa = 404 igual à inexistente (D18)', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [] });
    const fora = await recusa(autorizarEnvio(db, meta(r.id), 1000, deOutraEmpresa));
    const inexistente = await recusa(autorizarEnvio(db, meta(randomUUID()), 1000, deOutraEmpresa));
    expect(fora).toMatchObject({ status: 404, message: 'Retirada não encontrada.' });
    expect(fora.message).toBe(inexistente.message);
  });

  it('retirada apagada = 404', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [] });
    await db.update(retiradasFull).set({ apagadaEm: new Date() }).where(eq(retiradasFull.id, r.id));
    expect(await recusa(autorizarEnvio(db, meta(r.id), 1000, operador))).toMatchObject({ status: 404 });
  });
});

describe('despachante do upload da retirada: fluxo 2', () => {
  it('as 12 com item e a etiqueta e o GUARDADO sem item vão ao autorizador v2', async () => {
    const r = await criarRetiradaV2(db, operador);
    await autorizarEnvio(db, meta(r.id, { tipo: 'PROD_FRENTE', itemId: r.itens[0] }), 1000, operador);
    await autorizarEnvio(db, meta(r.id, { tipo: 'CODIGO_BARRAS', itemId: r.itens[1] }), 1000, operador);
    await autorizarEnvio(db, meta(r.id), 1000, operador);
    await autorizarEnvio(db, meta(r.id, { tipo: 'GUARDADO' }), 1000, operador);
    expect(autorizarEnvioRetiradaV2).toHaveBeenCalledTimes(4);
    expect(vi.mocked(autorizarEnvioRetiradaV2).mock.calls[0][1]).toMatchObject({ retiradaId: r.id, tipo: 'PROD_FRENTE', itemId: r.itens[0] });
  });

  it('(extra, 11/12) o Vídeo de Prova com item vai ao autorizador v2; sem item é recusado (400)', async () => {
    const r = await criarRetiradaV2(db, operador);
    await autorizarEnvio(db, meta(r.id, { tipo: 'VIDEO_PROVA', tipoConteudo: 'video/mp4', itemId: r.itens[0] }), 1000, operador);
    expect(vi.mocked(autorizarEnvioRetiradaV2).mock.calls[0][1]).toMatchObject({ retiradaId: r.id, tipo: 'VIDEO_PROVA', itemId: r.itens[0] });
    const semItem = await recusa(autorizarEnvio(db, meta(r.id, { tipo: 'VIDEO_PROVA', tipoConteudo: 'video/mp4' }), 1000, operador));
    expect(semItem).toMatchObject({ status: 400 });
    expect(autorizarEnvioRetiradaV2).toHaveBeenCalledTimes(1);
  });

  it('fora da lista fechada do fluxo 2: Foto 3 antiga, EXTRA e Foto 2 recusados com 409, sem chegar ao autorizador', async () => {
    const r = await criarRetiradaV2(db, operador);
    for (const extra of [
      { tipo: 'FOTO_3_PRODUTO' as const, itemId: r.itens[0] },
      { tipo: 'EXTRA' as const, itemId: r.itens[0] },
      { tipo: 'FOTO_2_EMBALAGEM' as const },
    ]) {
      expect(await recusa(autorizarEnvio(db, meta(r.id, extra), 1000, operador))).toMatchObject({ status: 409 });
    }
    expect(autorizarEnvioRetiradaV2).not.toHaveBeenCalled();
  });

  it('as 12 exigem o item; a etiqueta e o GUARDADO não levam item (400)', async () => {
    const r = await criarRetiradaV2(db, operador);
    expect(await recusa(autorizarEnvio(db, meta(r.id, { tipo: 'PROD_FRENTE' }), 1000, operador))).toMatchObject({ status: 400 });
    expect(await recusa(autorizarEnvio(db, meta(r.id, { itemId: r.itens[0] }), 1000, operador))).toMatchObject({ status: 400 });
    expect(await recusa(autorizarEnvio(db, meta(r.id, { tipo: 'GUARDADO', itemId: r.itens[0] }), 1000, operador))).toMatchObject({ status: 400 });
    expect(autorizarEnvioRetiradaV2).not.toHaveBeenCalled();
  });

  it('retirada v2 de outra empresa = 404 igual à inexistente; o Fiscal = 403', async () => {
    const r = await criarRetiradaV2(db, operador);
    const fora = await recusa(autorizarEnvio(db, meta(r.id, { tipo: 'PROD_FRENTE', itemId: r.itens[0] }), 1000, deOutraEmpresa));
    expect(fora).toMatchObject({ status: 404, message: 'Retirada não encontrada.' });
    const fiscal = await criarUsuarioTeste(db, 'FISCAL');
    expect(await recusa(autorizarEnvio(db, meta(r.id), 1000, fiscal))).toMatchObject({ status: 403 });
    expect(autorizarEnvioRetiradaV2).not.toHaveBeenCalled();
  });

  it('registrar: a foto do item vai para item_retirada_id e chama aoMudarRetirada com o campo do evento; GUARDADO não chama', async () => {
    const r = await criarRetiradaV2(db, operador);
    const enviar = (extra: Partial<MetadadosEnvio>) =>
      registrarRecebida(db, { meta: meta(r.id, extra), caminhoTemporario: `/tmp/${randomUUID()}`, tamanho: 1000, sha256: 'b'.repeat(64), usuario: operador });
    const { evidenciaId } = await enviar({ tipo: 'PROD_VERSO', itemId: r.itens[1] });
    const [e] = await db.select().from(evidencias).where(eq(evidencias.id, evidenciaId));
    expect(e).toMatchObject({ retiradaId: r.id, itemRetiradaId: r.itens[1], devolucaoId: null, tipo: 'PROD_VERSO' });
    await enviar({});
    await enviar({ tipo: 'GUARDADO' });
    expect(vi.mocked(aoMudarRetirada).mock.calls.map((c) => [c[1], c[3].campo])).toEqual([
      [r.id, `foto:PROD_VERSO:item ${r.itens[1]}`],
      [r.id, 'foto:FOTO_1_ETIQUETA'],
    ]);
    // Refazer a mesma vaga (retirada, tipo, item) apaga a anterior.
    await enviar({ tipo: 'PROD_VERSO', itemId: r.itens[1] });
    expect(await db.select().from(evidencias).where(eq(evidencias.itemRetiradaId, r.itens[1]))).toHaveLength(1);
  });

  it('(extra, 11/12) registrar o Vídeo de Prova do item: vai para item_retirada_id, conta como edição e entra na fila de conversão do vídeo', async () => {
    const r = await criarRetiradaV2(db, operador);
    const enviar = () =>
      registrarRecebida(db, {
        meta: meta(r.id, { tipo: 'VIDEO_PROVA', tipoConteudo: 'video/mp4', nome: 'video.mp4', itemId: r.itens[0] }),
        caminhoTemporario: `/tmp/${randomUUID()}`,
        tamanho: 5_000_000,
        sha256: 'c'.repeat(64),
        usuario: operador,
      });
    const { evidenciaId } = await enviar();
    const [e] = await db.select().from(evidencias).where(eq(evidencias.id, evidenciaId));
    expect(e).toMatchObject({ retiradaId: r.id, itemRetiradaId: r.itens[0], devolucaoId: null, tipo: 'VIDEO_PROVA', tipoConteudo: 'video/mp4' });
    expect(vi.mocked(aoMudarRetirada).mock.calls.map((c) => c[3].campo)).toEqual([`foto:VIDEO_PROVA:item ${r.itens[0]}`]);
    expect(fila.enviadas.map((f) => [f.nome, f.dados])).toEqual([['midia.transcodificar', { evidenciaId }]]);
    // Gravar de novo substitui o vídeo do mesmo item (um por item).
    await enviar();
    expect(await db.select().from(evidencias).where(eq(evidencias.itemRetiradaId, r.itens[0]))).toHaveLength(1);
  });

  it('registrar na retirada v1 não chama aoMudarRetirada', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [] });
    await registrarRecebida(db, { meta: meta(r.id), caminhoTemporario: `/tmp/${randomUUID()}`, tamanho: 1000, sha256: 'b'.repeat(64), usuario: operador });
    expect(aoMudarRetirada).not.toHaveBeenCalled();
  });
});
