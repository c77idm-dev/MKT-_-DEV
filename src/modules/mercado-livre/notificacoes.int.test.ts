import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { notificacoesRecebidas } from '@/db/schema';
import { FilaMemoria } from '@/modules/fila/fila';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { contaDiretaTeste } from '../../../tests/helpers/fabricas-bitbrain';
import { contaMLTeste } from '../../../tests/helpers/fabricas-ml';
import { marcarNotificacoesProcessadas, receberNotificacaoML } from './notificacoes';

const { db, sql } = criarDbTeste();
let fila: FilaMemoria;
beforeEach(async () => {
  await limparTabelas(sql);
  fila = new FilaMemoria();
});
afterAll(async () => {
  await sql.end();
});

const aviso = (recurso: string, vendedor: unknown = 123456789) => ({
  topico: 'post_purchase',
  recurso,
  payload: { resource: recurso, user_id: vendedor, topic: 'post_purchase' },
});

describe('receberNotificacaoML (spec §7.2)', () => {
  it('grava o aviso com a referência e enfileira a sincronização quando o vendedor está conectado', async () => {
    await contaMLTeste(db);
    const r = await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/5292183123'));
    expect(r.enfileirada).toBe(true);
    const [linha] = await db.select().from(notificacoesRecebidas);
    expect(linha).toMatchObject({
      id: r.id,
      canal: 'mercado_livre',
      topico: 'post_purchase',
      recurso: '/post-purchase/v1/claims/5292183123',
      referenciaExterna: '5292183123',
      processadaEm: null,
    });
    expect(fila.enviadas).toEqual([
      {
        nome: 'ml.sincronizar-reclamacao',
        dados: { claimId: '5292183123' },
        opcoes: expect.objectContaining({ chaveUnica: expect.stringMatching(/^ml-reclamacao-5292183123-\d+$/) }),
      },
    ]);
  });

  it('vendedor desconhecido, sem conta, ou recurso que não é reclamação: grava e não enfileira', async () => {
    expect((await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/1'))).enfileirada).toBe(false);
    await contaMLTeste(db);
    expect((await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/2', 999))).enfileirada).toBe(false);
    expect((await receberNotificacaoML(db, fila, aviso('/orders/3'))).enfileirada).toBe(false);
    expect(await db.select().from(notificacoesRecebidas)).toHaveLength(3);
    expect(fila.enviadas).toEqual([]);
  });
});

describe('receberNotificacaoML com contas diretas (extra)', () => {
  it('aviso de conta direta marcada: enfileira com a conta', async () => {
    await contaDiretaTeste(db, { conta: 'loja-a', sellerId: '111', recebe: true });
    const r = await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/77', 111));
    expect(r.enfileirada).toBe(true);
    expect(fila.enviadas).toEqual([
      {
        nome: 'ml.sincronizar-reclamacao',
        dados: { claimId: '77', conta: 'loja-a' },
        opcoes: expect.objectContaining({ chaveUnica: expect.stringMatching(/^ml-reclamacao-77-\d+$/) }),
      },
    ]);
  });

  it('aviso de conta direta desmarcada: grava e não enfileira', async () => {
    await contaDiretaTeste(db, { conta: 'loja-a', sellerId: '111', recebe: false });
    const r = await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/78', 111));
    expect(r.enfileirada).toBe(false);
    expect(await db.select().from(notificacoesRecebidas)).toHaveLength(1);
    expect(fila.enviadas).toEqual([]);
  });

  it('aviso de vendedor sem conta direta: grava e não enfileira', async () => {
    await contaDiretaTeste(db, { conta: 'loja-a', sellerId: '111', recebe: true });
    const r = await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/79', 222));
    expect(r.enfileirada).toBe(false);
    expect(await db.select().from(notificacoesRecebidas)).toHaveLength(1);
    expect(fila.enviadas).toEqual([]);
  });

  it('aviso no modo api: tarefa só com claimId, sem conta', async () => {
    await contaMLTeste(db);
    await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/80'));
    expect(fila.enviadas).toHaveLength(1);
    expect(fila.enviadas[0].dados).toEqual({ claimId: '80' });
  });
});

describe('marcarNotificacoesProcessadas', () => {
  it('marca só os avisos ainda abertos daquela reclamação', async () => {
    await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/1'));
    await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/1'));
    await receberNotificacaoML(db, fila, aviso('/post-purchase/v1/claims/2'));
    const agora = new Date('2026-11-12T15:00:00Z');
    expect(await marcarNotificacoesProcessadas(db, '1', agora)).toBe(2);
    expect(await marcarNotificacoesProcessadas(db, '1', agora)).toBe(0);
    const linhas = await db.select().from(notificacoesRecebidas);
    expect(linhas.filter((l) => l.processadaEm !== null).map((l) => l.referenciaExterna)).toEqual(['1', '1']);
  });
});
