import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, empresas } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { escopoDe } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { caixaDeEntrada, contagemAbertas, contagemNaoVistasDoOperador, idsConversasAbertas, idsNaoVistasDoOperador } from './caixa';
import { enviarMensagem, marcarVisto, resolverConversa } from './mensagens';

const { db, sql } = criarDbTeste();

let A: string;
let B: string;
let gestor: UsuarioSessao;
let opA: UsuarioSessao;
let opB: UsuarioSessao;

const T0 = new Date('2026-12-03T12:00:00.000Z');
const seg = (s: number) => new Date(T0.getTime() + s * 1000);

async function escopo(id: string, usuario: UsuarioSessao): Promise<Escopo> {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
  return escopoDe({ id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa }, usuario);
}

async function devolucao(empresaId: string, dados: { rastreio?: string } = {}) {
  return criarDevolucaoTeste(db, gestor, dados, empresaId);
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

describe('caixa de entrada do Gestor', () => {
  it('abas Abertas, Respondidas e Todas, a mais recente primeiro', async () => {
    const aberta = await devolucao(A);
    const respondida = await devolucao(A);
    const resolvida = await devolucao(A);
    await enviarMensagem(db, { devolucaoId: respondida.id, texto: 'pergunta 2', evidenciaId: null }, opA, seg(1));
    await enviarMensagem(db, { devolucaoId: respondida.id, texto: 'Pode guardar como Estoque Bom.', evidenciaId: null }, gestor, seg(2));
    await enviarMensagem(db, { devolucaoId: resolvida.id, texto: 'pergunta 3', evidenciaId: null }, opA, seg(3));
    await resolverConversa(db, { devolucaoId: resolvida.id, ultimaMensagemEm: seg(3) }, gestor, seg(4));
    await enviarMensagem(db, { devolucaoId: aberta.id, texto: 'Feito, já enviei as fotos.', evidenciaId: null }, opA, seg(5));

    const e = await escopo(A, gestor);
    const abertas = await caixaDeEntrada(db, e, { aba: 'ABERTAS', pagina: 1 });
    expect(abertas.total).toBe(1);
    expect(abertas.linhas[0]).toMatchObject({
      devolucaoId: aberta.id,
      codigo: aberta.codigo,
      canal: 'SHOPEE',
      produto: 'SKU-TESTE',
      unidades: 1,
      situacao: 'AGUARDANDO_GESTOR',
      ultimaDoPerfil: 'OPERADOR',
      trecho: 'Feito, já enviei as fotos.',
      naoVistaPeloGestor: true,
    });
    expect((await caixaDeEntrada(db, e, { aba: 'RESPONDIDAS', pagina: 1 })).linhas.map((l) => l.devolucaoId)).toEqual([resolvida.id, respondida.id]);
    expect((await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 1 })).linhas.map((l) => l.devolucaoId)).toEqual([aberta.id, resolvida.id, respondida.id]);

    await marcarVisto(db, gestor, aberta.id);
    expect((await caixaDeEntrada(db, e, { aba: 'ABERTAS', pagina: 1 })).linhas[0].naoVistaPeloGestor).toBe(false);
  });

  it('busca pelo código, pelo rastreio e pelo texto; o curinga do usuário não vira curinga', async () => {
    const d1 = await devolucao(A, { rastreio: 'BR123RASTREIO' });
    const d2 = await devolucao(A);
    await enviarMensagem(db, { devolucaoId: d1.id, texto: 'a caixa veio amassada', evidenciaId: null }, opA, seg(1));
    await enviarMensagem(db, { devolucaoId: d2.id, texto: 'faltou o cabo 100%', evidenciaId: null }, opA, seg(2));
    const e = await escopo(A, gestor);
    const ids = async (busca: string) => (await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 1, busca })).linhas.map((l) => l.devolucaoId);
    expect(await ids('AMASSADA')).toEqual([d1.id]);
    expect(await ids(d2.codigo)).toEqual([d2.id]);
    expect(await ids('br123')).toEqual([d1.id]);
    expect(await ids('100%')).toEqual([d2.id]);
    expect(await ids('%')).toEqual([d2.id]);
    expect(await ids('_')).toEqual([]);
    expect(await ids('   ')).toEqual([d2.id, d1.id]);
  });

  it('pagina de 20 em 20', async () => {
    for (let i = 0; i < 21; i += 1) {
      const d = await devolucao(A);
      await enviarMensagem(db, { devolucaoId: d.id, texto: `p${i}`, evidenciaId: null }, gestor, seg(i * 4));
    }
    const e = await escopo(A, gestor);
    const p1 = await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 1 });
    const p2 = await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 2 });
    expect(p1.total).toBe(21);
    expect(p1.linhas).toHaveLength(20);
    expect(p2.linhas.map((l) => l.trecho)).toEqual(['p0']);
    expect((await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 0 })).linhas).toHaveLength(20);
  });

  it('mensagem só com foto aparece como "Foto"', async () => {
    const d = await devolucao(A);
    await enviarMensagem(db, { devolucaoId: d.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    await sql`update mensagens_devolucao set texto = null, tinha_foto = true`;
    expect((await caixaDeEntrada(db, await escopo(A, gestor), { aba: 'TODAS', pagina: 1 })).linhas[0].trecho).toBe('Foto');
  });
});

describe('vazamento entre empresas: a caixa e as contagens', () => {
  it('empresa A e B com conversas espelhadas: resultados disjuntos', async () => {
    const dA = await devolucao(A);
    const dB = await devolucao(B);
    await enviarMensagem(db, { devolucaoId: dA.id, texto: 'mesma pergunta', evidenciaId: null }, opA, seg(0));
    await enviarMensagem(db, { devolucaoId: dB.id, texto: 'mesma pergunta', evidenciaId: null }, opB, seg(0));
    const dA2 = await devolucao(A);
    const dB2 = await devolucao(B);
    await enviarMensagem(db, { devolucaoId: dA2.id, texto: 'resposta', evidenciaId: null }, gestor, seg(1));
    await enviarMensagem(db, { devolucaoId: dB2.id, texto: 'resposta', evidenciaId: null }, gestor, seg(1));

    const eA = await escopo(A, gestor);
    const eB = await escopo(B, gestor);
    const caixaA = (await caixaDeEntrada(db, eA, { aba: 'TODAS', pagina: 1, busca: 'mesma' })).linhas.map((l) => l.devolucaoId);
    const caixaB = (await caixaDeEntrada(db, eB, { aba: 'TODAS', pagina: 1, busca: 'mesma' })).linhas.map((l) => l.devolucaoId);
    expect(caixaA).toEqual([dA.id]);
    expect(caixaB).toEqual([dB.id]);
    expect(await idsConversasAbertas(db, eA)).toEqual([dA.id]);
    expect(await idsConversasAbertas(db, eB)).toEqual([dB.id]);
    expect(await contagemAbertas(db, eA)).toBe(1);
    expect(await contagemAbertas(db, eB)).toBe(1);
    expect(await idsNaoVistasDoOperador(db, await escopo(A, opA))).toEqual([dA2.id]);
    expect(await idsNaoVistasDoOperador(db, await escopo(B, opB))).toEqual([dB2.id]);
  });

  it('a devolução apagada some da caixa e das contagens', async () => {
    const d = await devolucao(A);
    await enviarMensagem(db, { devolucaoId: d.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    await db.update(devolucoes).set({ apagadaEm: seg(1), apagadaPor: gestor.id }).where(eq(devolucoes.id, d.id));
    const e = await escopo(A, gestor);
    expect((await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 1 })).total).toBe(0);
    expect(await contagemAbertas(db, e)).toBe(0);
  });
});

describe('contagens', () => {
  it('abertas: só as que esperam o Gestor; não vistas do Operador: respostas que o lado do Operador não abriu', async () => {
    const d1 = await devolucao(A);
    const d2 = await devolucao(A);
    await enviarMensagem(db, { devolucaoId: d1.id, texto: 'pergunta', evidenciaId: null }, opA, seg(0));
    await enviarMensagem(db, { devolucaoId: d2.id, texto: 'pergunta', evidenciaId: null }, opA, seg(0));
    const eGestor = await escopo(A, gestor);
    const eOp = await escopo(A, opA);
    expect(await contagemAbertas(db, eGestor)).toBe(2);
    expect(await contagemNaoVistasDoOperador(db, eOp)).toBe(0);

    await enviarMensagem(db, { devolucaoId: d1.id, texto: 'resposta', evidenciaId: null }, gestor, seg(5));
    expect(await contagemAbertas(db, eGestor)).toBe(1);
    expect(await contagemNaoVistasDoOperador(db, eOp)).toBe(1);

    await marcarVisto(db, opA, d1.id);
    expect(await contagemNaoVistasDoOperador(db, eOp)).toBe(0);
    await resolverConversa(db, { devolucaoId: d2.id, ultimaMensagemEm: seg(0) }, gestor, seg(6));
    expect(await contagemAbertas(db, eGestor)).toBe(0);
  });
});
