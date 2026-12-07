import { describe, expect, it } from 'vitest';
import {
  LIMITE_TEXTO_MENSAGEM,
  lerDepois,
  normalizarCodigoConversa,
  tipoDoCodigoConversa,
  limparTexto,
  partesDoTexto,
  perfilDaConversa,
  reabreAConversa,
  situacaoAposMensagem,
  situacoesDaAba,
  trechoDaMensagem,
  validarMensagem,
} from './dominio';

describe('limparTexto', () => {
  it('apara as pontas e devolve null para vazio ou só espaços', () => {
    expect(limparTexto('  oi  ')).toBe('oi');
    expect(limparTexto('   \n\t ')).toBeNull();
    expect(limparTexto('')).toBeNull();
    expect(limparTexto(null)).toBeNull();
  });

  it('mantém as quebras de linha e troca \\r\\n por \\n', () => {
    expect(limparTexto('linha 1\r\nlinha 2')).toBe('linha 1\nlinha 2');
  });

  it('tira caracteres de controle e de direção do texto (bidi)', () => {
    expect(limparTexto('a\u0000b\u0007c\u001bd\u007fe\u0085f')).toBe('abcdef');
    expect(limparTexto('nota‮txt.exe')).toBe('notatxt.exe');
    expect(limparTexto('⁦x⁩‎‏y؜')).toBe('xy');
    expect(limparTexto('​oculto﻿')).toBe('oculto');
  });

  it('troca a tabulação por espaço', () => {
    expect(limparTexto('a\tb')).toBe('a b');
  });
});

describe('validarMensagem', () => {
  it('aceita texto, foto ou os dois', () => {
    expect(validarMensagem({ texto: 'oi', evidenciaId: null })).toBeNull();
    expect(validarMensagem({ texto: null, evidenciaId: 'x' })).toBeNull();
    expect(validarMensagem({ texto: 'oi', evidenciaId: 'x' })).toBeNull();
  });

  it('recusa mensagem vazia', () => {
    expect(validarMensagem({ texto: null, evidenciaId: null })).toMatch(/Escreva/);
  });

  it('recusa texto acima de 2000 caracteres e aceita exatamente 2000', () => {
    expect(validarMensagem({ texto: 'a'.repeat(LIMITE_TEXTO_MENSAGEM), evidenciaId: null })).toBeNull();
    expect(validarMensagem({ texto: 'a'.repeat(LIMITE_TEXTO_MENSAGEM + 1), evidenciaId: null })).toMatch(/2000/);
  });

  it('conta caracteres, não unidades de UTF-16 (emoji conta 1)', () => {
    expect(validarMensagem({ texto: '😀'.repeat(LIMITE_TEXTO_MENSAGEM), evidenciaId: null })).toBeNull();
  });
});

describe('situação da conversa', () => {
  it('mensagem do Operador: aguardando o Gestor; do Gestor: respondida', () => {
    expect(situacaoAposMensagem('OPERADOR')).toBe('AGUARDANDO_GESTOR');
    expect(situacaoAposMensagem('GESTOR')).toBe('RESPONDIDA');
  });

  it('só a resolvida reabre', () => {
    expect(reabreAConversa('RESOLVIDA')).toBe(true);
    expect(reabreAConversa('RESPONDIDA')).toBe(false);
    expect(reabreAConversa('AGUARDANDO_GESTOR')).toBe(false);
    expect(reabreAConversa(null)).toBe(false);
  });

  it('as abas da caixa', () => {
    expect(situacoesDaAba('ABERTAS')).toEqual(['AGUARDANDO_GESTOR']);
    expect(situacoesDaAba('RESPONDIDAS')).toEqual(['RESPONDIDA', 'RESOLVIDA']);
    expect(situacoesDaAba('TODAS')).toEqual(['AGUARDANDO_GESTOR', 'RESPONDIDA', 'RESOLVIDA']);
  });

  it('o Fiscal não conversa', () => {
    expect(perfilDaConversa('OPERADOR')).toBe('OPERADOR');
    expect(perfilDaConversa('GESTOR')).toBe('GESTOR');
    expect(perfilDaConversa('FISCAL')).toBeNull();
  });
});

describe('partesDoTexto (links só http e https)', () => {
  it('separa o link do texto', () => {
    expect(partesDoTexto('veja https://exemplo.com/a?b=1 agora')).toEqual([
      { tipo: 'texto', valor: 'veja ' },
      { tipo: 'link', valor: 'https://exemplo.com/a?b=1', href: 'https://exemplo.com/a?b=1' },
      { tipo: 'texto', valor: ' agora' },
    ]);
  });

  it('não vira link: javascript:, data:, ftp:, mailto: e www sem esquema', () => {
    for (const t of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'ftp://x.com', 'mailto:a@b.c', 'www.exemplo.com']) {
      expect(partesDoTexto(t)).toEqual([{ tipo: 'texto', valor: t }]);
    }
  });

  it('a pontuação do fim da frase fica fora do link', () => {
    expect(partesDoTexto('abra http://x.com/p.')).toEqual([
      { tipo: 'texto', valor: 'abra ' },
      { tipo: 'link', valor: 'http://x.com/p', href: 'http://x.com/p' },
      { tipo: 'texto', valor: '.' },
    ]);
  });

  it('texto com <script> continua texto', () => {
    expect(partesDoTexto('<script>alert(1)</script>')).toEqual([{ tipo: 'texto', valor: '<script>alert(1)</script>' }]);
  });
});

describe('trechoDaMensagem', () => {
  it('corta o texto longo e junta as linhas', () => {
    expect(trechoDaMensagem('a\nb', false)).toBe('a b');
    expect(trechoDaMensagem('x'.repeat(200), false)).toHaveLength(90);
    expect(trechoDaMensagem('x'.repeat(200), false).endsWith('…')).toBe(true);
  });
  it('mensagem só com foto', () => {
    expect(trechoDaMensagem(null, true)).toBe('Foto');
    expect(trechoDaMensagem(null, false)).toBe('');
  });
});

describe('lerDepois (parâmetro do polling)', () => {
  const agora = new Date('2026-12-03T12:00:00.000Z');
  it('sem valor: sem filtro', () => {
    expect(lerDepois(null, agora)).toBeNull();
    expect(lerDepois('', agora)).toBeNull();
  });
  it('aceita ISO com Z ou fuso', () => {
    expect(lerDepois('2026-12-03T11:59:00.123Z', agora)).toEqual(new Date('2026-12-03T11:59:00.123Z'));
    expect(lerDepois('2026-12-03T08:59:00-03:00', agora)).toEqual(new Date('2026-12-03T11:59:00.000Z'));
  });
  it.each(['ontem', '2026-12-03', '1700000000', '2026-13-40T00:00:00Z', '2026-12-03T11:59:00', "2026-12-03T11:59:00Z' or 1=1", '1999-01-01T00:00:00Z'])(
    'recusa %j',
    (v) => {
      expect(lerDepois(v, agora)).toBe('invalido');
    },
  );
  it('recusa data muito no futuro', () => {
    expect(lerDepois('2026-12-05T00:00:00Z', agora)).toBe('invalido');
  });
});

describe('normalizarCodigoConversa', () => {
  it('aceita DEV- com 6 a 12 dígitos e recusa o resto', () => {
    expect(normalizarCodigoConversa('dev-000012')).toBe('DEV-000012');
    for (const c of ['DEV-12', "DEV-000012' or 1=1", '../x', '']) expect(normalizarCodigoConversa(c)).toBeNull();
  });

  it('(E35) aceita também RF- (a retirada do Full) com 6 a 12 dígitos', () => {
    expect(normalizarCodigoConversa(' rf-000007 ')).toBe('RF-000007');
    expect(normalizarCodigoConversa('RF-1234567')).toBe('RF-1234567');
    for (const c of ['RF-12', 'RF-0000001234567', 'RFX-000001', "RF-000001' or 1=1", 'LOT-000001']) expect(normalizarCodigoConversa(c)).toBeNull();
  });

  it('(E35) tipoDoCodigoConversa diz de quem é a conversa pelo código', () => {
    expect(tipoDoCodigoConversa('DEV-000012')).toBe('devolucao');
    expect(tipoDoCodigoConversa('RF-000012')).toBe('retirada');
  });
});
