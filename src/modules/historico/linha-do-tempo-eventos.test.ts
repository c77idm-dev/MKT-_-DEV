import { describe, expect, it } from 'vitest';
import type { EventoListado } from './eventos';
import { linhaDoTempoDosEventos } from './linha-do-tempo-eventos';

const evento = (e: Partial<EventoListado> & Pick<EventoListado, 'id' | 'acao'>): EventoListado => ({
  de: null,
  para: null,
  em: new Date('2026-12-01T12:00:00Z'),
  usuarioNome: null,
  dados: null,
  ...e,
});

describe('linhaDoTempoDosEventos (devolução apagada)', () => {
  it('da mais nova para a mais antiga, com rótulo, quem fez e o motivo de apagar', () => {
    const itens = linhaDoTempoDosEventos([
      evento({ id: 1, acao: 'devolucao_criada', usuarioNome: 'Ana' }),
      evento({ id: 7, acao: 'devolucao_apagada', usuarioNome: 'Gil', dados: { motivo: 'Cadastro duplicado' } }),
    ]);
    expect(itens.map((i) => i.id)).toEqual([7, 1]);
    expect(itens[0]).toMatchObject({ acao: 'devolucao_apagada', quem: 'Gil', doUsuario: false, perfil: null });
    expect(itens[0]?.detalhe).toContain('Motivo: Cadastro duplicado');
    expect(itens[0]?.rotulo).toBe('Devolução apagada (Gestor)');
    expect(itens[1]?.quem).toBe('Ana');
  });

  it('sem usuário é o sistema (quem null); lista vazia continua vazia', () => {
    expect(linhaDoTempoDosEventos([evento({ id: 3, acao: 'qualquer_acao' })])[0]).toMatchObject({ quem: null, rotulo: 'qualquer_acao', detalhe: null });
    expect(linhaDoTempoDosEventos([])).toEqual([]);
  });
});
