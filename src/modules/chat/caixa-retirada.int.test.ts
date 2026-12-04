import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { empresas, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { escopoDe } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { caixaDeEntrada, contagemAbertas, contagemNaoVistasDoOperador, idsConversasAbertas, idsNaoVistasDoOperador } from './caixa';
import { LINHAS_POR_PAGINA_CAIXA } from './dominio';
import { enviarMensagem, marcarVisto } from './mensagens';
import { enviarMensagemRetirada, marcarVistoRetirada, resolverConversaRetirada } from './retirada';

/** (extra, E35, Frente C) A caixa do Gestor e as contagens com as conversas das devoluções e das retiradas juntas. */

const { db, sql } = criarDbTeste();

let A: string;
let B: string;
let gestor: UsuarioSessao;
let opA: UsuarioSessao;
let opB: UsuarioSessao;

const T0 = new Date('2026-12-04T12:00:00.000Z');
const seg = (s: number) => new Date(T0.getTime() + s * 1000);

async function escopo(id: string, usuario: UsuarioSessao): Promise<Escopo> {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
  return escopoDe({ id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa }, usuario);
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

describe('caixa com devoluções e retiradas', () => {
  it('as duas origens juntas, por aba, a mais recente primeiro, com o tipo e o id certo', async () => {
    const dev = await criarDevolucaoTeste(db, gestor, {}, A);
    const ret = await criarRetiradaV2(db, gestor, {
      empresaId: A,
      itens: [
        { descricao: 'Caneca azul', quantidade: 2 },
        { descricao: 'Prato', quantidade: 3 },
      ],
    });
    const retRespondida = await criarRetiradaV2(db, gestor, { empresaId: A });
    await enviarMensagem(db, { devolucaoId: dev.id, texto: 'pergunta da devolução', evidenciaId: null }, opA, seg(1));
    await enviarMensagemRetirada(db, { retiradaId: ret.id, texto: 'pergunta da retirada', evidenciaId: null }, opA, seg(2));
    await enviarMensagemRetirada(db, { retiradaId: retRespondida.id, texto: 'oi', evidenciaId: null }, opA, seg(3));
    await enviarMensagemRetirada(db, { retiradaId: retRespondida.id, texto: 'Pode separar.', evidenciaId: null }, gestor, seg(4));

    const e = await escopo(A, gestor);
    const abertas = await caixaDeEntrada(db, e, { aba: 'ABERTAS', pagina: 1 });
    expect(abertas.total).toBe(2);
    expect(abertas.linhas).toHaveLength(2);
    expect(abertas.linhas[0]).toMatchObject({
      tipo: 'RETIRADA',
      retiradaId: ret.id,
      codigo: ret.codigo,
      canal: null,
      produto: 'Caneca azul',
      unidades: 5,
      situacao: 'AGUARDANDO_GESTOR',
      ultimaDoPerfil: 'OPERADOR',
      trecho: 'pergunta da retirada',
      naoVistaPeloGestor: true,
    });
    expect(abertas.linhas[0].ultimaMensagemEm).toEqual(seg(2));
    expect(abertas.linhas[0].devolucaoId).toBeUndefined();
    expect(abertas.linhas[1]).toMatchObject({ tipo: 'DEVOLUCAO', devolucaoId: dev.id, codigo: dev.codigo, trecho: 'pergunta da devolução' });
    expect(abertas.linhas[1].retiradaId).toBeUndefined();

    const respondidas = await caixaDeEntrada(db, e, { aba: 'RESPONDIDAS', pagina: 1 });
    expect(respondidas.linhas.map((l) => l.codigo)).toEqual([retRespondida.codigo]);
    expect(respondidas.linhas[0]).toMatchObject({ situacao: 'RESPONDIDA', ultimaDoPerfil: 'GESTOR', naoVistaPeloGestor: false });

    await resolverConversaRetirada(db, { retiradaId: retRespondida.id, ultimaMensagemEm: seg(4) }, gestor, seg(5));
    const todas = await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 1 });
    expect(todas.total).toBe(3);
    // Resolver não muda a última mensagem: a respondida (às 4 s) continua a mais recente.
    expect(todas.linhas.map((l) => l.codigo)).toEqual([retRespondida.codigo, ret.codigo, dev.codigo]);
    expect(todas.linhas[0].situacao).toBe('RESOLVIDA');
  });

  it('a empresa A não vê a conversa da retirada da B; a apagada some da caixa e das contagens', async () => {
    const retA = await criarRetiradaV2(db, gestor, { empresaId: A });
    const retB = await criarRetiradaV2(db, gestor, { empresaId: B });
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'da A', evidenciaId: null }, opA, seg(1));
    await enviarMensagemRetirada(db, { retiradaId: retB.id, texto: 'da B', evidenciaId: null }, opB, seg(2));

    const eA = await escopo(A, gestor);
    const eB = await escopo(B, gestor);
    expect((await caixaDeEntrada(db, eA, { aba: 'TODAS', pagina: 1 })).linhas.map((l) => l.retiradaId)).toEqual([retA.id]);
    expect((await caixaDeEntrada(db, eB, { aba: 'TODAS', pagina: 1 })).linhas.map((l) => l.retiradaId)).toEqual([retB.id]);
    expect(await idsConversasAbertas(db, eA)).toEqual([retA.id]);
    expect(await idsConversasAbertas(db, eB)).toEqual([retB.id]);
    expect(await contagemAbertas(db, eA)).toBe(1);

    await db.update(retiradasFull).set({ apagadaEm: seg(3), apagadaPor: gestor.id }).where(eq(retiradasFull.id, retA.id));
    expect((await caixaDeEntrada(db, eA, { aba: 'TODAS', pagina: 1 })).total).toBe(0);
    expect(await contagemAbertas(db, eA)).toBe(0);
  });

  it('busca pelo código RF, pela etiqueta e pelo texto, sem curinga do usuário', async () => {
    const ret = await criarRetiradaV2(db, gestor, { empresaId: A, etiqueta: 'FULL-ETQ-777' });
    const outra = await criarRetiradaV2(db, gestor, { empresaId: A });
    await enviarMensagemRetirada(db, { retiradaId: ret.id, texto: 'faltou a tampa', evidenciaId: null }, opA, seg(1));
    await enviarMensagemRetirada(db, { retiradaId: outra.id, texto: 'tudo certo', evidenciaId: null }, opA, seg(2));
    const e = await escopo(A, gestor);
    const busca = async (q: string) => (await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 1, busca: q })).linhas.map((l) => l.codigo);
    expect(await busca(ret.codigo)).toEqual([ret.codigo]);
    expect(await busca('ETQ-777')).toEqual([ret.codigo]);
    expect(await busca('TAMPA')).toEqual([ret.codigo]);
    expect(await busca('%')).toEqual([]);
  });

  it('paginada pelas duas origens juntas (20 por página)', async () => {
    for (let i = 0; i < 12; i += 1) {
      const d = await criarDevolucaoTeste(db, gestor, {}, A);
      await enviarMensagem(db, { devolucaoId: d.id, texto: `d${i}`, evidenciaId: null }, gestor, seg(i * 10));
      const r = await criarRetiradaV2(db, gestor, { empresaId: A });
      await enviarMensagemRetirada(db, { retiradaId: r.id, texto: `r${i}`, evidenciaId: null }, gestor, seg(i * 10 + 5));
    }
    const e = await escopo(A, gestor);
    const p1 = await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 1 });
    const p2 = await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 2 });
    expect(p1.total).toBe(24);
    expect(p1.linhas).toHaveLength(LINHAS_POR_PAGINA_CAIXA);
    expect(p2.linhas).toHaveLength(4);
    expect(p1.linhas[0].trecho).toBe('r11');
    expect(p1.linhas[1].trecho).toBe('d11');
    expect(p2.linhas.map((l) => l.trecho)).toEqual(['r1', 'd1', 'r0', 'd0']);
  });

  it('contagens somam as duas origens: abertas do Gestor e respostas não vistas pelo Operador', async () => {
    const dev = await criarDevolucaoTeste(db, gestor, {}, A);
    const ret = await criarRetiradaV2(db, gestor, { empresaId: A });
    await enviarMensagem(db, { devolucaoId: dev.id, texto: 'oi', evidenciaId: null }, opA, seg(1));
    await enviarMensagemRetirada(db, { retiradaId: ret.id, texto: 'oi', evidenciaId: null }, opA, seg(2));
    const e = await escopo(A, opA);
    expect(await contagemAbertas(db, e)).toBe(2);
    expect(new Set(await idsConversasAbertas(db, e))).toEqual(new Set([dev.id, ret.id]));
    expect(await contagemNaoVistasDoOperador(db, e)).toBe(0);

    await enviarMensagem(db, { devolucaoId: dev.id, texto: 'resposta', evidenciaId: null }, gestor, seg(3));
    await enviarMensagemRetirada(db, { retiradaId: ret.id, texto: 'resposta', evidenciaId: null }, gestor, seg(4));
    expect(await contagemAbertas(db, e)).toBe(0);
    expect(await contagemNaoVistasDoOperador(db, e)).toBe(2);
    expect(new Set(await idsNaoVistasDoOperador(db, e))).toEqual(new Set([dev.id, ret.id]));

    await marcarVistoRetirada(db, opA, ret.id);
    expect(await idsNaoVistasDoOperador(db, e)).toEqual([dev.id]);
    await marcarVisto(db, opA, dev.id);
    expect(await contagemNaoVistasDoOperador(db, e)).toBe(0);
  });
});
