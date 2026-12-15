import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, empresas, usuariosEmpresas } from '@/db/schema';
import { definirEmpresasDoUsuario, empresasDosUsuarios } from '@/modules/auth/gestao';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { listarEventos } from '@/modules/historico/eventos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { alterarEmpresa, contasSemEmpresa, criarEmpresa, definirEmpresaAtiva, listarEmpresasCadastro } from './gestao';

/** (E34, Frente E) Configurações › Empresas e o vínculo do Operador com as empresas. */
const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-03T15:00:00Z');
let gestor: UsuarioSessao;
let operador: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  operador = await criarUsuarioTeste(db, 'OPERADOR');
});
afterAll(() => sql.end());

describe('cadastro de empresas', () => {
  it('cria, lista (com a conta do ML e quantos Operadores) e grava o evento', async () => {
    await sql`insert into contas_bitbrain (empresa, nome, seller_id) values ('conta-1', 'Conta Um', '1'), ('conta-2', 'Conta Dois', '2')`;
    const { id } = await criarEmpresa(db, { nome: '  Loja Azul ', contaBitbrain: 'conta-1' }, gestor, AGORA);
    await definirEmpresasDoUsuario(db, operador.id, [id], gestor, AGORA);
    const lista = await listarEmpresasCadastro(db, gestor);
    expect(lista).toEqual([
      { id, nome: 'Loja Azul', cnpj: null, contaBitbrain: 'conta-1', contaNome: 'Conta Um', codigoSacola: null, aClassificar: false, ativa: true, operadores: 1 },
    ]);
    expect((await contasSemEmpresa(db)).map((c) => c.conta)).toEqual(['conta-2']);
    const [evento] = await listarEventos(db, 'empresa', id);
    expect(evento.acao).toBe('empresa_criada');
  });

  it('recusa: só o Gestor, nome repetido (sem diferenciar maiúsculas), conta já ligada e conta fora do cadastro', async () => {
    await sql`insert into contas_bitbrain (empresa, nome, seller_id) values ('conta-1', 'Conta Um', '1')`;
    await criarEmpresa(db, { nome: 'Loja Azul', contaBitbrain: 'conta-1' }, gestor, AGORA);
    await expect(criarEmpresa(db, { nome: 'Outra' }, operador, AGORA)).rejects.toThrow('Só o Gestor');
    await expect(criarEmpresa(db, { nome: 'LOJA AZUL' }, gestor, AGORA)).rejects.toThrow('Já existe');
    await expect(criarEmpresa(db, { nome: 'Outra', contaBitbrain: 'conta-1' }, gestor, AGORA)).rejects.toThrow('já é da empresa Loja Azul');
    await expect(criarEmpresa(db, { nome: 'Outra', contaBitbrain: 'nao-existe' }, gestor, AGORA)).rejects.toThrow('não encontrada');
  });

  it('renomeia e desliga a conta, com o antes e o depois no evento; sem mudança, nada', async () => {
    await sql`insert into contas_bitbrain (empresa, nome, seller_id) values ('conta-1', 'Conta Um', '1')`;
    const { id } = await criarEmpresa(db, { nome: 'Loja Azul', contaBitbrain: 'conta-1' }, gestor, AGORA);
    expect(await alterarEmpresa(db, id, { nome: 'Loja Azul', contaBitbrain: 'conta-1' }, gestor, AGORA)).toEqual({ mudou: false });
    expect(await alterarEmpresa(db, id, { nome: 'Loja Verde', contaBitbrain: '' }, gestor, AGORA)).toEqual({ mudou: true });
    const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
    expect([e.nome, e.contaBitbrain]).toEqual(['Loja Verde', null]);
    const eventos = await listarEventos(db, 'empresa', id);
    expect(eventos.find((x) => x.acao === 'empresa_alterada_cadastro')?.dados).toMatchObject({
      antes: { nome: 'Loja Azul', contaBitbrain: 'conta-1' },
      depois: { nome: 'Loja Verde', contaBitbrain: null },
    });
  });

  it('desativa e reativa; não deixa o sistema sem empresa ativa; o balde "A classificar" não se edita', async () => {
    const a = (await criarEmpresa(db, { nome: 'Empresa A' }, gestor, AGORA)).id;
    const b = (await criarEmpresa(db, { nome: 'Empresa B' }, gestor, AGORA)).id;
    await definirEmpresaAtiva(db, a, false, gestor, AGORA);
    await expect(definirEmpresaAtiva(db, b, false, gestor, AGORA)).rejects.toThrow('pelo menos uma empresa ativa');
    await definirEmpresaAtiva(db, a, true, gestor, AGORA);
    const balde = await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    await expect(alterarEmpresa(db, balde, { nome: 'Outro nome' }, gestor, AGORA)).rejects.toThrow('não se edita');
  });

  it('o balde "A classificar" aparece na lista do Gestor só quando tem registro', async () => {
    const a = await criarEmpresaTeste(db, { nome: 'Empresa A' });
    const balde = await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    expect((await listarEmpresasCadastro(db, gestor)).map((e) => e.nome)).toEqual(['Empresa A']);
    const d = await criarDevolucaoTeste(db, gestor, {}, a);
    await db.update(devolucoes).set({ empresaId: balde }).where(eq(devolucoes.id, d.id));
    expect((await listarEmpresasCadastro(db, gestor)).map((e) => e.nome)).toEqual(['Empresa A', 'A classificar']);
  });
});

describe('empresas do Operador (usuarios_empresas)', () => {
  it('troca o conjunto inteiro e grava um evento com o antes e o depois', async () => {
    const a = await criarEmpresaTeste(db, { nome: 'Empresa A' });
    const b = await criarEmpresaTeste(db, { nome: 'Empresa B' });
    const op = await criarUsuarioDaEmpresa(db, 'OPERADOR', a);
    expect(await definirEmpresasDoUsuario(db, op.id, [a, b], gestor, AGORA)).toEqual({ mudou: true });
    expect((await empresasDosUsuarios(db)).get(op.id)?.sort()).toEqual([a, b].sort());
    expect(await definirEmpresasDoUsuario(db, op.id, [b, a], gestor, AGORA)).toEqual({ mudou: false });
    await definirEmpresasDoUsuario(db, op.id, [b], gestor, AGORA);
    expect((await db.select().from(usuariosEmpresas).where(eq(usuariosEmpresas.usuarioId, op.id))).map((l) => l.empresaId)).toEqual([b]);
    const eventos = (await listarEventos(db, 'usuario', op.id)).filter((e) => e.acao === 'usuario_empresas_alteradas');
    expect(eventos).toHaveLength(2);
    expect(eventos.map((e) => e.dados)).toContainEqual(expect.objectContaining({ sairam: [a], entraram: [] }));
  });

  it('recusa: só o Gestor, perfil que não é Operador, empresa inativa ou o balde', async () => {
    const a = await criarEmpresaTeste(db, { nome: 'Empresa A' });
    const inativa = await criarEmpresaTeste(db, { nome: 'Antiga', ativa: false });
    const balde = await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    await expect(definirEmpresasDoUsuario(db, operador.id, [a], operador, AGORA)).rejects.toThrow('Só o Gestor');
    await expect(definirEmpresasDoUsuario(db, gestor.id, [a], gestor, AGORA)).rejects.toThrow('vínculo é só do Operador');
    await expect(definirEmpresasDoUsuario(db, operador.id, [inativa], gestor, AGORA)).rejects.toThrow('inativa');
    await expect(definirEmpresasDoUsuario(db, operador.id, [balde], gestor, AGORA)).rejects.toThrow('inativa');
    await expect(definirEmpresasDoUsuario(db, operador.id, ['lixo'], gestor, AGORA)).rejects.toThrow('não encontrada');
  });
});
