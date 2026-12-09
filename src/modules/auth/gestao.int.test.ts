import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sessoes, usuarios, usuariosEmpresas } from '@/db/schema';
import { listarEventos } from '@/modules/historico/eventos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { autenticar } from './autenticar';
import { alterarPerfil, criarUsuarioPeloGestor, definirAtivo, desligarDoBitbrain, ErroGestaoUsuario, listarUsuarios } from './gestao';
import { criarSessao, validarSessao } from './sessoes';
import type { UsuarioSessao } from './usuarios';

const { db, sql } = criarDbTeste();
let gestor: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  gestor = await criarUsuarioTeste(db, 'GESTOR');
});
afterAll(async () => {
  await sql.end();
});

describe('Usuários (spec §6.8)', () => {
  it('o Gestor cria um usuário e o histórico registra quem criou', async () => {
    const novo = await criarUsuarioPeloGestor(db, { nome: 'Carla', email: 'carla@empresa.com', senha: 'senha-carla-123', perfil: 'OPERADOR' }, gestor);
    expect(novo).toMatchObject({ nome: 'Carla', perfil: 'OPERADOR' });
    expect(await listarEventos(db, 'usuario', novo.id)).toEqual([
      expect.objectContaining({ acao: 'usuario_criado', para: 'OPERADOR', usuarioNome: gestor.nome }),
    ]);
  });

  it('se o evento do histórico falha, o usuário também não é criado (mesma transação)', async () => {
    const atorFantasma = { ...gestor, id: '00000000-0000-4000-8000-000000000001' };
    await expect(
      criarUsuarioPeloGestor(db, { nome: 'Dani', email: 'dani@empresa.com', senha: 'senha-dani-123', perfil: 'OPERADOR' }, atorFantasma),
    ).rejects.toThrow();
    expect((await listarUsuarios(db)).map((u) => u.email)).not.toContain('dani@empresa.com');
  });

  it('lista os ativos primeiro, em ordem alfabética', async () => {
    const zeca = await criarUsuarioPeloGestor(db, { nome: 'Zeca', email: 'zeca@empresa.com', senha: 'senha-zeca-123', perfil: 'FISCAL' }, gestor);
    await criarUsuarioPeloGestor(db, { nome: 'Ana', email: 'ana@empresa.com', senha: 'senha-ana-1234', perfil: 'OPERADOR' }, gestor);
    await definirAtivo(db, zeca.id, false, gestor);
    expect((await listarUsuarios(db)).map((u) => [u.nome, u.ativo])).toEqual([
      ['Ana', true],
      [gestor.nome, true],
      ['Zeca', false],
    ]);
  });

  it('muda o perfil, registra de → para, e a sessão aberta já vale com o perfil novo', async () => {
    const alvo = await criarUsuarioTeste(db, 'OPERADOR');
    const { token } = await criarSessao(db, alvo.id);
    await alterarPerfil(db, alvo.id, 'FISCAL', gestor);
    expect((await validarSessao(db, token))?.perfil).toBe('FISCAL');
    expect((await listarEventos(db, 'usuario', alvo.id)).at(-1)).toMatchObject({
      acao: 'perfil_alterado',
      de: 'OPERADOR',
      para: 'FISCAL',
      usuarioNome: gestor.nome,
    });
  });

  it('desativar encerra as sessões na hora; reativar deixa entrar de novo', async () => {
    const alvo = await criarUsuarioTeste(db, 'OPERADOR');
    await criarSessao(db, alvo.id);
    await criarSessao(db, alvo.id);
    await definirAtivo(db, alvo.id, false, gestor);
    expect(await db.select().from(sessoes).where(eq(sessoes.usuarioId, alvo.id))).toHaveLength(0);
    expect((await autenticar(db, alvo.email, 'senha-de-teste-123')).ok).toBe(false);
    await definirAtivo(db, alvo.id, true, gestor);
    expect((await autenticar(db, alvo.email, 'senha-de-teste-123')).ok).toBe(true);
    expect((await listarEventos(db, 'usuario', alvo.id)).map((e) => e.acao)).toEqual(['usuario_desativado', 'usuario_reativado']);
  });

  it('o Gestor não muda o próprio perfil nem se desativa (sempre sobra um Gestor ativo)', async () => {
    await expect(alterarPerfil(db, gestor.id, 'OPERADOR', gestor)).rejects.toThrow(new ErroGestaoUsuario('Você não pode mudar o próprio perfil.'));
    await expect(definirAtivo(db, gestor.id, false, gestor)).rejects.toThrow(new ErroGestaoUsuario('Você não pode desativar o próprio usuário.'));
  });

  it('só o Gestor gerencia usuários; perfil e usuário precisam existir', async () => {
    const operador = await criarUsuarioTeste(db, 'OPERADOR');
    const alvo = await criarUsuarioTeste(db, 'FISCAL');
    await expect(definirAtivo(db, alvo.id, false, operador)).rejects.toThrow('Só o Gestor gerencia usuários.');
    await expect(alterarPerfil(db, alvo.id, 'CHEFE', gestor)).rejects.toThrow('Perfil inválido.');
    await expect(alterarPerfil(db, '00000000-0000-0000-0000-000000000000', 'FISCAL', gestor)).rejects.toThrow('Usuário não encontrado.');
  });
});

describe('Trava contra ficar sem Gestor', () => {
  it('recusa rebaixar ou desativar o último Gestor ativo, mesmo por um ator desatualizado', async () => {
    const outro = await criarUsuarioTeste(db, 'GESTOR');
    // O outro Gestor foi desativado enquanto a sessão do ator ainda estava aberta: só `outro` sobra com o perfil.
    await db.update(usuarios).set({ ativo: false }).where(eq(usuarios.id, gestor.id));
    await expect(alterarPerfil(db, outro.id, 'OPERADOR', gestor)).rejects.toThrow(
      new ErroGestaoUsuario('O sistema precisa de pelo menos um Gestor ativo.'),
    );
    await expect(definirAtivo(db, outro.id, false, gestor)).rejects.toThrow(
      new ErroGestaoUsuario('O sistema precisa de pelo menos um Gestor ativo.'),
    );
    expect((await listarUsuarios(db)).find((u) => u.id === outro.id)).toMatchObject({ perfil: 'GESTOR', ativo: true });
  });

  it('com dois Gestores ativos, um pode rebaixar o outro', async () => {
    const outro = await criarUsuarioTeste(db, 'GESTOR');
    await alterarPerfil(db, outro.id, 'FISCAL', gestor);
    expect((await listarUsuarios(db)).find((u) => u.id === outro.id)?.perfil).toBe('FISCAL');
  });

  it('desativar um Gestor com sessões abertas as encerra', async () => {
    const outro = await criarUsuarioTeste(db, 'GESTOR');
    await criarSessao(db, outro.id);
    await definirAtivo(db, outro.id, false, gestor);
    expect(await db.select().from(sessoes).where(eq(sessoes.usuarioId, outro.id))).toHaveLength(0);
  });

  // Dois Gestores se rebaixando/desativando ao mesmo tempo: um passa, o outro recebe a recusa (nunca deadlock).
  const MSG = 'O sistema precisa de pelo menos um Gestor ativo.';
  /**
   * Segura as duas linhas de Gestor numa transação externa, dispara as duas operações juntas e só então solta.
   * Assim as duas começam no mesmo instante, cada uma com a linha do seu alvo (no código sem trava global,
   * cada uma trava o próprio alvo e espera a do outro: deadlock garantido).
   */
  async function corrida(operacao: (alvo: UsuarioSessao, ator: UsuarioSessao) => Promise<void>) {
    // Só A e B podem ser os Gestores ativos nesta corrida.
    await db.update(usuarios).set({ ativo: false }).where(eq(usuarios.id, gestor.id));
    const a = await criarUsuarioTeste(db, 'GESTOR');
    const b = await criarUsuarioTeste(db, 'GESTOR');
    let soltar!: () => void;
    const segurar = new Promise<void>((resolve) => (soltar = resolve));
    let travou!: () => void;
    const jaTravou = new Promise<void>((resolve) => (travou = resolve));
    const externa = sql.begin(async (tx) => {
      await tx`select id from usuarios where id in (${a.id}, ${b.id}) for update`;
      travou();
      await segurar;
    });
    await jaTravou;
    const resultados = Promise.allSettled([operacao(b, a), operacao(a, b)]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    soltar();
    await externa;
    const falhas = (await resultados).filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(falhas.map((f) => String(f.reason))).toEqual([String(new ErroGestaoUsuario(MSG))]);
    const ativos = (await listarUsuarios(db)).filter((u) => u.perfil === 'GESTOR' && u.ativo);
    expect(ativos).toHaveLength(1);
  }

  it('dois Gestores se rebaixando ao mesmo tempo: um passa, o outro é recusado, sem deadlock', async () => {
    await corrida((alvo, ator) => alterarPerfil(db, alvo.id, 'OPERADOR', ator));
  });

  it('dois Gestores se desativando ao mesmo tempo: um passa, o outro é recusado, sem deadlock', async () => {
    await corrida((alvo, ator) => definirAtivo(db, alvo.id, false, ator));
  });
});

// (extra, 07/12) O Operador trabalha com todas as empresas: nasce vinculado a todas as ativas (o Gestor pode desmarcar depois).
describe('Operador novo nasce com todas as empresas ativas (extra)', () => {
  async function empresasDe(usuarioId: string): Promise<string[]> {
    const linhas = await db.select({ id: usuariosEmpresas.empresaId }).from(usuariosEmpresas).where(eq(usuariosEmpresas.usuarioId, usuarioId));
    return linhas.map((l) => l.id).sort();
  }

  it('vincula às empresas ativas, fora do balde "A classificar" e das inativas, e registra no histórico', async () => {
    const a = await criarEmpresaTeste(db, { nome: 'Loja A' });
    const b = await criarEmpresaTeste(db, { nome: 'Loja B' });
    await criarEmpresaTeste(db, { nome: 'Loja Inativa', ativa: false });
    await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    const novo = await criarUsuarioPeloGestor(db, { nome: 'Otto', email: 'otto@empresa.com', senha: 'senha-otto-123', perfil: 'OPERADOR' }, gestor);
    expect(await empresasDe(novo.id)).toEqual([a, b].sort());
    expect(await listarEventos(db, 'usuario', novo.id)).toEqual(
      expect.arrayContaining([expect.objectContaining({ acao: 'usuario_empresas_alteradas', usuarioNome: gestor.nome })]),
    );
  });

  it('Gestor e Fiscal não ganham vínculo (já veem todas pelo perfil)', async () => {
    await criarEmpresaTeste(db, { nome: 'Loja A' });
    const g = await criarUsuarioPeloGestor(db, { nome: 'Gil', email: 'gil@empresa.com', senha: 'senha-gil-1234', perfil: 'GESTOR' }, gestor);
    const f = await criarUsuarioPeloGestor(db, { nome: 'Fia', email: 'fia@empresa.com', senha: 'senha-fia-1234', perfil: 'FISCAL' }, gestor);
    expect(await empresasDe(g.id)).toEqual([]);
    expect(await empresasDe(f.id)).toEqual([]);
  });

  it('quem vira Operador sem nenhuma empresa ganha todas as ativas; quem já tinha vínculo fica como estava', async () => {
    const a = await criarEmpresaTeste(db, { nome: 'Loja A' });
    const b = await criarEmpresaTeste(db, { nome: 'Loja B' });
    const fiscal = await criarUsuarioPeloGestor(db, { nome: 'Fia', email: 'fia@empresa.com', senha: 'senha-fia-1234', perfil: 'FISCAL' }, gestor);
    await alterarPerfil(db, fiscal.id, 'OPERADOR', gestor);
    expect(await empresasDe(fiscal.id)).toEqual([a, b].sort());

    const op = await criarUsuarioPeloGestor(db, { nome: 'Otto', email: 'otto@empresa.com', senha: 'senha-otto-123', perfil: 'OPERADOR' }, gestor);
    await db.delete(usuariosEmpresas).where(eq(usuariosEmpresas.empresaId, b));
    await alterarPerfil(db, op.id, 'FISCAL', gestor);
    await alterarPerfil(db, op.id, 'OPERADOR', gestor);
    expect(await empresasDe(op.id)).toEqual([a]);
  });
});

describe('Vínculo com o Bitbrain (extra)', () => {
  async function ligarAoBitbrain(id: string, em: Date | null = new Date('2026-12-01T15:00:00Z')) {
    await db.update(usuarios).set({ bitbrainId: `bb-${id}`, ultimaEntradaBitbrainEm: em }).where(eq(usuarios.id, id));
  }

  it('listarUsuarios diz quem entra pelo Bitbrain e quando entrou pela última vez', async () => {
    const alvo = await criarUsuarioTeste(db, 'OPERADOR');
    const outro = await criarUsuarioTeste(db, 'OPERADOR');
    await ligarAoBitbrain(alvo.id);
    const lista = await listarUsuarios(db);
    expect(lista.find((u) => u.id === alvo.id)).toMatchObject({ entraPeloBitbrain: true, ultimaEntradaBitbrainEm: new Date('2026-12-01T15:00:00Z') });
    expect(lista.find((u) => u.id === outro.id)).toMatchObject({ entraPeloBitbrain: false, ultimaEntradaBitbrainEm: null });
  });

  it('desligar limpa o id, apaga só as sessões do Bitbrain e grava o evento', async () => {
    const alvo = await criarUsuarioTeste(db, 'OPERADOR');
    await ligarAoBitbrain(alvo.id);
    await criarSessao(db, alvo.id, new Date(), 'bitbrain');
    await criarSessao(db, alvo.id, new Date(), 'senha');
    await desligarDoBitbrain(db, alvo.id, gestor);
    const [linha] = await db.select({ bitbrainId: usuarios.bitbrainId }).from(usuarios).where(eq(usuarios.id, alvo.id));
    expect(linha.bitbrainId).toBeNull();
    const restantes = await db.select({ origem: sessoes.origem }).from(sessoes).where(eq(sessoes.usuarioId, alvo.id));
    expect(restantes).toEqual([{ origem: 'senha' }]);
    expect((await listarEventos(db, 'usuario', alvo.id)).at(-1)).toMatchObject({ acao: 'usuario_desligado_bitbrain', usuarioNome: gestor.nome });
  });

  it('só o Gestor desliga; Operador como ator é recusado e nada muda', async () => {
    const alvo = await criarUsuarioTeste(db, 'OPERADOR');
    const operador = await criarUsuarioTeste(db, 'OPERADOR');
    await ligarAoBitbrain(alvo.id);
    await expect(desligarDoBitbrain(db, alvo.id, operador)).rejects.toThrow(ErroGestaoUsuario);
    const [linha] = await db.select({ bitbrainId: usuarios.bitbrainId }).from(usuarios).where(eq(usuarios.id, alvo.id));
    expect(linha.bitbrainId).toBe(`bb-${alvo.id}`);
  });

  it('recusa usuário inexistente e id inválido', async () => {
    await expect(desligarDoBitbrain(db, '00000000-0000-4000-8000-000000000009', gestor)).rejects.toThrow(ErroGestaoUsuario);
    await expect(desligarDoBitbrain(db, 'nao-e-uuid', gestor)).rejects.toThrow(ErroGestaoUsuario);
  });
});
