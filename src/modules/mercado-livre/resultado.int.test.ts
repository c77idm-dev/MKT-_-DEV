import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErroML } from '@/conectores/marketplace/mercadolivre/cliente';
import { definirConectorParaTestes } from '@/conectores/marketplace/registro';
import { contestacoesCanal, devolucoes, evidencias } from '@/db/schema';
import { FilaMemoria } from '@/modules/fila/fila';
import { listarEventos } from '@/modules/historico/eventos';
import type { TipoEvidencia } from '@/modules/midia/dominio';
import { manipuladoresMercadoLivre } from '@/worker/manipuladores/mercado-livre';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { evidenciaComArquivo } from '../../../tests/helpers/fabricas-dossie-banco';
import { ConectorMLMemoria, devolucaoMLConferidaTeste, fotoTeste } from '../../../tests/helpers/fabricas-ml';
import { ErroContaML } from './contas';
import { MAX_FOTOS_CONTESTACAO, processarResultadoConferencia } from './resultado';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-11-12T15:00:00Z');
let conector: ConectorMLMemoria;

beforeEach(async () => {
  await limparTabelas(sql);
  conector = new ConectorMLMemoria();
  definirConectorParaTestes('MERCADO_LIVRE', conector);
});
afterEach(() => {
  definirConectorParaTestes('MERCADO_LIVRE', null);
  vi.restoreAllMocks();
});
afterAll(async () => {
  await sql.end();
});

async function acoes(id: string) {
  return (await listarEventos(db, 'devolucao', id)).map((e) => e.acao);
}

describe('processarResultadoConferencia (tarefa ml.enviar-resultado)', () => {
  it('todos BOM: manda o "OK" ao ML uma vez só e registra o evento', async () => {
    const d = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }, { destino: 'BOM' }] });
    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('ok_enviado');
    expect(conector.enviados).toEqual([{ devolucaoExternaId: d.externa?.devolucaoExternaId, resultado: { tipo: 'OK' } }]);
    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('ok_ja_enviado');
    expect(conector.enviados).toHaveLength(1);
    expect(await acoes(d.id)).toContain('ml_resultado_ok_enviado');
  });

  it('PROBLEMA: contestação AGUARDANDO_GESTOR com motivo, mensagem, prazo e as fotos certas (sem o vídeo)', async () => {
    const prazo = new Date('2026-11-20T23:59:59Z');
    const d = await devolucaoMLConferidaTeste(db, {
      itens: [{ destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'Caixa amassada.' }, { destino: 'BOM' }],
      externa: { prazoConferencia: prazo },
    });
    const [problema, bom] = d.itens;
    const foto1 = await fotoTeste(db, { devolucaoId: d.id, tipo: 'FOTO_1_ETIQUETA' });
    const foto2 = await fotoTeste(db, { devolucaoId: d.id, tipo: 'FOTO_2_EMBALAGEM' });
    const foto3 = await fotoTeste(db, { devolucaoId: d.id, tipo: 'FOTO_3_PRODUTO', itemId: problema.id });
    await fotoTeste(db, { devolucaoId: d.id, tipo: 'FOTO_3_PRODUTO', itemId: bom.id });
    await fotoTeste(db, { devolucaoId: d.id, tipo: 'VIDEO_PROVA' });
    await fotoTeste(db, { devolucaoId: d.id, tipo: 'FOTO_4_CODIGO_SERIAL', itemId: problema.id, situacao: 'FALHOU' });

    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('contestacao_criada');
    const [c] = await db.select().from(contestacoesCanal);
    expect(c).toMatchObject({ devolucaoId: d.id, status: 'AGUARDANDO_GESTOR', motivoCanal: 'SRF2', prazo, revisadoPor: null });
    expect(c.mensagem).toContain('- Unidade 1 (SKU SKU-ML-1): avariado. Caixa amassada.');
    expect([...c.evidencias].sort()).toEqual([foto1.id, foto2.id, foto3.id].sort());
    expect(conector.enviados).toEqual([]);
    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('contestacao_existente');
    expect((await acoes(d.id)).filter((a) => a === 'contestacao_criada')).toHaveLength(1);
  });

  it('a pré-seleção da contestação põe as Fotos 1 a 4 antes das extras (melhoria 2)', async () => {
    const d = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'PROBLEMA', motivo: 'AVARIADO' }] });
    const [problema] = d.itens;
    const extras = [];
    for (let i = 0; i < 8; i++) extras.push(await fotoTeste(db, { devolucaoId: d.id, tipo: 'EXTRA', itemId: problema.id }));
    const fixas = [
      await fotoTeste(db, { devolucaoId: d.id, tipo: 'FOTO_1_ETIQUETA' }),
      await fotoTeste(db, { devolucaoId: d.id, tipo: 'FOTO_2_EMBALAGEM' }),
      await fotoTeste(db, { devolucaoId: d.id, tipo: 'FOTO_3_PRODUTO', itemId: problema.id }),
      await fotoTeste(db, { devolucaoId: d.id, tipo: 'FOTO_4_CODIGO_SERIAL', itemId: problema.id }),
    ];
    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('contestacao_criada');
    const [c] = await db.select().from(contestacoesCanal);
    expect(c.evidencias).toHaveLength(10);
    expect(c.evidencias.slice(0, 4)).toEqual(fixas.map((f) => f.id));
    expect(c.evidencias.slice(4)).toEqual(extras.slice(0, 6).map((f) => f.id));
  });

  it('todos AUSENTE: a devolução já está CONCLUIDA e a contestação é SRF5', async () => {
    const d = await devolucaoMLConferidaTeste(db, { itens: [{ destino: null }] });
    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('contestacao_criada');
    const [c] = await db.select().from(contestacoesCanal);
    expect(c).toMatchObject({ motivoCanal: 'SRF5', evidencias: [] });
  });

  it('sem vínculo com o ML (cadastro manual): só o evento, uma vez', async () => {
    const d = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }], externa: null });
    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('sem_vinculo');
    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('sem_vinculo');
    expect((await acoes(d.id)).filter((a) => a === 'ml_resultado_sem_vinculo')).toHaveLength(1);
    expect(conector.enviados).toEqual([]);
  });

  it('outro canal ou id inexistente: nada', async () => {
    const operador = await criarUsuarioTeste(db);
    const shopee = await criarDevolucaoTeste(db, operador);
    expect(await processarResultadoConferencia(db, shopee.id, AGORA)).toBe('outro_canal');
    expect(await processarResultadoConferencia(db, '00000000-0000-0000-0000-000000000000', AGORA)).toBe('sem_devolucao');
  });

  it('o ML recusa o "OK" (400): evento ml_resultado_ok_recusado, sem lançar', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    conector.falhaNoEnvio = new ErroML(400, '{"message":"The return review is not available"}', '/post-purchase/v1/returns/1/return-review');
    const d = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }] });
    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('ok_recusado');
    expect((await listarEventos(db, 'devolucao', d.id)).at(-1)).toMatchObject({
      acao: 'ml_resultado_ok_recusado',
      dados: { erro: 'The return review is not available (HTTP 400)' },
    });
  });

  it('erro passageiro (503) ou sem conta: lança, para a fila tentar de novo', async () => {
    const d = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }] });
    conector.falhaNoEnvio = new ErroML(503, '', '/x');
    await expect(processarResultadoConferencia(db, d.id, AGORA)).rejects.toMatchObject({ status: 503 });
    definirConectorParaTestes('MERCADO_LIVRE', null);
    await expect(processarResultadoConferencia(db, d.id, AGORA)).rejects.toBeInstanceOf(ErroContaML);
    expect(await acoes(d.id)).not.toContain('ml_resultado_ok_enviado');
  });

  it('manipulador ml.enviar-resultado (contrato §5.4)', async () => {
    const d = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'BOM' }] });
    await manipuladoresMercadoLivre['ml.enviar-resultado']?.({ devolucaoId: d.id }, { db, fila: new FilaMemoria(), agora: AGORA, tentativa: 1 });
    expect(conector.enviados).toHaveLength(1);
  });
});

describe('contestação da devolução nova (extra, E34: as 12 fotos do pacote)', () => {
  /** Devolução do ML conferida, passada para o fluxo 2, com a observação do Gestor na análise. */
  async function devolucaoV2(observacao: string | null = 'Lacre rompido.') {
    const d = await devolucaoMLConferidaTeste(db, { itens: [{ destino: 'PROBLEMA', motivo: 'COM_DEFEITO' }, { destino: 'BOM' }] });
    await db.update(devolucoes).set({ fluxoVersao: 2, analiseObservacao: observacao }).where(eq(devolucoes.id, d.id));
    const foto = async (tipo: TipoEvidencia, o: { itemId?: string; situacao?: 'FALHOU' | 'APAGADA' } = {}) => {
      const e = await evidenciaComArquivo(db, { devolucaoId: d.id, tipo, itemId: o.itemId ?? null, conteudo: Buffer.from(`foto-${tipo}`), usuarioId: null });
      if (o.situacao) await db.update(evidencias).set({ situacaoProcessamento: o.situacao }).where(eq(evidencias.id, e.id));
      return e.id;
    };
    return { d, foto };
  }

  it('as 12 e mais: vão 10, Defeito e Etiq. 1 primeiro, o resto do produto e o código de barras; nada do chat, do guardado nem da avaria', async () => {
    const { d, foto } = await devolucaoV2();
    const [problema] = d.itens;
    const ids: Partial<Record<TipoEvidencia, string>> = {};
    // Gravadas fora da ordem de envio: a ordem sai do SQL, não da gravação nem do enum.
    for (const tipo of ['CODIGO_BARRAS', 'ETIQ_3', 'ETIQ_2', 'PROD_EMBALAGEM', 'PROD_BASE', 'PROD_TOPO', 'PROD_LADO_D', 'PROD_LADO_E', 'PROD_VERSO', 'PROD_FRENTE', 'ETIQ_1', 'PROD_DEFEITO'] as const) {
      ids[tipo] = await foto(tipo);
    }
    const guardado = await foto('GUARDADO');
    const chat = await foto('CHAT');
    const avaria = await foto('EXTRA', { itemId: problema.id });
    await foto('VIDEO_PROVA');

    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('contestacao_criada');
    const [c] = await db.select().from(contestacoesCanal);
    expect(c.evidencias).toHaveLength(MAX_FOTOS_CONTESTACAO);
    expect(c.evidencias).toEqual(
      (['PROD_DEFEITO', 'ETIQ_1', 'PROD_FRENTE', 'PROD_VERSO', 'PROD_LADO_E', 'PROD_LADO_D', 'PROD_TOPO', 'PROD_BASE', 'PROD_EMBALAGEM', 'CODIGO_BARRAS'] as const).map((t) => ids[t]),
    );
    for (const fora of [guardado, chat, avaria, ids.ETIQ_2, ids.ETIQ_3]) expect(c.evidencias).not.toContain(fora);
    expect(c.mensagem).toBe(
      `Na conferência da devolução ${d.codigo} encontramos:\n- Unidade 1 (SKU SKU-ML-1): com defeito.\nObservação: Lacre rompido.\nAs fotos do pacote estão anexadas.`,
    );
  });

  it('faltou alguma (sem o Defeito, uma que falhou, uma apagada): completa com a avaria das unidades com problema, depois Etiq. 2 e 3', async () => {
    const { d, foto } = await devolucaoV2(null);
    const [problema, bom] = d.itens;
    const etiq3 = await foto('ETIQ_3');
    const etiq2 = await foto('ETIQ_2');
    const codigo = await foto('CODIGO_BARRAS');
    const embalagem = await foto('PROD_EMBALAGEM');
    await foto('PROD_BASE', { situacao: 'APAGADA' });
    await foto('PROD_TOPO', { situacao: 'FALHOU' });
    const ladoD = await foto('PROD_LADO_D');
    const ladoE = await foto('PROD_LADO_E');
    const verso = await foto('PROD_VERSO');
    const frente = await foto('PROD_FRENTE');
    const etiq1 = await foto('ETIQ_1');
    await foto('EXTRA', { itemId: bom.id });
    const avaria = await foto('EXTRA', { itemId: problema.id });
    await foto('GUARDADO');
    await foto('CHAT');

    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('contestacao_criada');
    const [c] = await db.select().from(contestacoesCanal);
    expect(c.evidencias).toEqual([etiq1, frente, verso, ladoE, ladoD, embalagem, codigo, avaria, etiq2, etiq3]);
    expect(c.mensagem).not.toContain('Observação');
    expect(c.mensagem.endsWith('As fotos do pacote estão anexadas.')).toBe(true);
  });

  it('a do guardado e a do chat não completam a vaga: com poucas fotos, vão só as do pacote', async () => {
    const { d, foto } = await devolucaoV2();
    const defeito = await foto('PROD_DEFEITO');
    const etiq2 = await foto('ETIQ_2');
    await foto('GUARDADO');
    await foto('CHAT');
    expect(await processarResultadoConferencia(db, d.id, AGORA)).toBe('contestacao_criada');
    const [c] = await db.select().from(contestacoesCanal);
    expect(c.evidencias).toEqual([defeito, etiq2]);
  });
});
