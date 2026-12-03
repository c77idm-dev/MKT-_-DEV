import { describe, expect, it } from 'vitest';
import type { ConversaJson, MensagemJson } from '@/modules/chat/tela';
import {
  comSeparadoresDeDia,
  mesclarConversa,
  precisaRecarregarTudo,
  quandoNaLista,
  RECARREGAR_TUDO_MS,
  rodapeDaMensagem,
  rotuloDoDia,
  temNovaDoOutroLado,
  ultimaMensagemEm,
} from './apresentacao';

function msg(p: Partial<MensagemJson> = {}): MensagemJson {
  return {
    id: 'm1',
    autorPerfil: 'OPERADOR',
    autorNome: 'Ana',
    minha: true,
    doMeuLado: true,
    texto: 'oi',
    criadaEm: '2026-12-03T12:24:00.000Z',
    foto: null,
    fotoRemovida: false,
    vistaPeloOutroLado: false,
    ...p,
  };
}

function conversa(p: Partial<ConversaJson> = {}): ConversaJson {
  return {
    devolucaoId: 'd',
    codigo: 'DEV-000012',
    mensagens: [],
    situacao: null,
    vistoPeloOutroLadoAte: null,
    ultimaMensagemEm: null,
    resolvidaEm: null,
    temMaisAntigas: false,
    meuLado: 'OPERADOR',
    podeEscrever: true,
    empresaNome: 'Empresa A',
    geradaEm: '2026-12-03T12:30:00.000Z',
    ...p,
  };
}

describe('dias e horas (fuso de Brasília)', () => {
  const agora = new Date('2026-12-03T15:00:00.000Z');
  it('Hoje, Ontem e a data', () => {
    expect(rotuloDoDia('2026-12-03T12:00:00.000Z', agora)).toBe('Hoje');
    // 01:00 UTC do dia 3 ainda é dia 2 em Brasília.
    expect(rotuloDoDia('2026-12-03T01:00:00.000Z', agora)).toBe('Ontem');
    expect(rotuloDoDia('2026-11-30T12:00:00.000Z', agora)).toBe('30/11/2026');
  });
  it('separador antes da primeira mensagem de cada dia', () => {
    const lista = comSeparadoresDeDia([msg({ id: 'a', criadaEm: '2026-12-02T12:00:00.000Z' }), msg({ id: 'b' }), msg({ id: 'c' })], agora);
    expect(lista.map((x) => (x.tipo === 'dia' ? x.rotulo : x.mensagem.id))).toEqual(['Ontem', 'a', 'Hoje', 'b', 'c']);
  });
});

describe('rodapé da bolha', () => {
  it('do meu lado: enviada, depois visto pelo outro lado', () => {
    expect(rodapeDaMensagem(msg(), 'OPERADOR', null)).toBe('Você · 09:24 · enviada');
    expect(rodapeDaMensagem(msg(), 'OPERADOR', '2026-12-03T12:24:00.000Z')).toBe('Você · 09:24 · visto pelo Gestor');
    expect(rodapeDaMensagem(msg({ autorPerfil: 'GESTOR' }), 'GESTOR', '2026-12-03T13:00:00.000Z')).toBe('Você · 09:24 · visto pelo Operador');
  });
  it('de um colega do meu lado: o nome dele', () => {
    expect(rodapeDaMensagem(msg({ minha: false, autorNome: 'Bia' }), 'OPERADOR', null)).toBe('Bia · 09:24 · enviada');
  });
  it('do outro lado e para o Fiscal: perfil, nome e hora', () => {
    expect(rodapeDaMensagem(msg({ autorPerfil: 'GESTOR', autorNome: 'Gil', minha: false, doMeuLado: false }), 'OPERADOR', null)).toBe('Gestor · Gil · 09:24');
    expect(rodapeDaMensagem(msg({ minha: false, doMeuLado: false, autorNome: null }), null, null)).toBe('Operador · 09:24');
  });
});

describe('polling', () => {
  it('junta só as novas, sem repetir', () => {
    const antes = conversa({ mensagens: [msg({ id: 'a' })], temMaisAntigas: true });
    const novas = conversa({ mensagens: [msg({ id: 'a' }), msg({ id: 'b' })], situacao: 'RESPONDIDA' });
    const junto = mesclarConversa(antes, novas, false);
    expect(junto.mensagens.map((m) => m.id)).toEqual(['a', 'b']);
    expect(junto.situacao).toBe('RESPONDIDA');
    expect(junto.temMaisAntigas).toBe(true);
    expect(mesclarConversa(antes, novas, true)).toBe(novas);
  });

  it('recarrega tudo: no começo, antes de os links vencerem e enquanto uma foto processa', () => {
    expect(precisaRecarregarTudo(null, 0, 0)).toBe(true);
    const c = conversa({ mensagens: [msg()] });
    expect(precisaRecarregarTudo(c, 1000, 2000)).toBe(false);
    expect(precisaRecarregarTudo(c, 0, RECARREGAR_TUDO_MS)).toBe(true);
    const processando = conversa({ mensagens: [msg({ foto: { evidenciaId: 'e', situacao: 'PROCESSANDO', url: null } })] });
    expect(precisaRecarregarTudo(processando, 1000, 2000)).toBe(true);
    const falhou = conversa({ mensagens: [msg({ foto: { evidenciaId: 'e', situacao: 'FALHOU', url: null } })] });
    expect(precisaRecarregarTudo(falhou, 1000, 2000)).toBe(false);
  });

  it('marca visto só com mensagem nova do outro lado, e só quem conversa', () => {
    const c = conversa({ mensagens: [msg({ doMeuLado: false, criadaEm: '2026-12-03T12:00:00.000Z' })] });
    expect(temNovaDoOutroLado(c, null)).toBe(true);
    expect(temNovaDoOutroLado(c, '2026-12-03T12:00:00.000Z')).toBe(false);
    expect(temNovaDoOutroLado(conversa({ mensagens: [msg()] }), null)).toBe(false);
    expect(temNovaDoOutroLado({ ...c, meuLado: null, podeEscrever: false }, null)).toBe(false);
  });

  it('última mensagem da tela', () => {
    expect(ultimaMensagemEm(null)).toBeNull();
    expect(ultimaMensagemEm(conversa({ mensagens: [msg({ criadaEm: '2026-12-03T10:00:00.000Z' })] }))).toBe('2026-12-03T10:00:00.000Z');
  });
});

describe('quandoNaLista', () => {
  const agora = new Date('2026-12-03T15:00:00.000Z');
  it('hora, ontem ou dia/mês', () => {
    expect(quandoNaLista('2026-12-03T12:40:00.000Z', agora)).toBe('09:40');
    expect(quandoNaLista('2026-12-02T12:40:00.000Z', agora)).toBe('ontem');
    expect(quandoNaLista('2026-11-20T12:40:00.000Z', agora)).toBe('20/11');
  });
});
