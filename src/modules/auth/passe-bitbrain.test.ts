import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { conferirPasse, destinoInterno } from './passe-bitbrain';

const SEGREDO = 'segredo-de-teste-NAO-USAR-em-producao-0123456789';
const PASSE_DO_BITBRAIN =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJiaXRicmFpbiIsImF1ZCI6ImRldm9sdWNvZXMiLCJzdWIiOiI0MiIsImVtYWlsIjoib3BlcmFkb3JAZXhlbXBsby5jb20uYnIiLCJub21lIjoiT3BlcmFkb3IgR2FscMOjbyIsImlhdCI6MTc2NTI5NjAwMCwiZXhwIjoxNzY1Mjk2MDYwLCJqdGkiOiI5YjJmNmMxZS0zZDRhLTRiOGUtOWYwMC0xYTJiM2M0ZDVlNmYifQ.xmZwYIcsQr2uqFOKXT1RvmW7ppRXT94nde5m1pei3oE';
const IAT = 1765296000;
const NO_PRAZO = new Date((IAT + 10) * 1000);

type Campos = Record<string, unknown>;
const CONTEUDO_BOM: Campos = {
  iss: 'bitbrain',
  aud: 'devolucoes',
  sub: '42',
  email: 'operador@exemplo.com.br',
  nome: 'Operador Galpão',
  iat: IAT,
  exp: IAT + 60,
  jti: 'jti-1',
};

function b64(valor: unknown): string {
  return Buffer.from(JSON.stringify(valor), 'utf8').toString('base64url');
}

/** Monta um passe com o cabeçalho e o conteúdo dados, assinado com o segredo. */
function assinar(cabecalho: Campos, conteudo: Campos, segredo = SEGREDO): string {
  const corpo = `${b64(cabecalho)}.${b64(conteudo)}`;
  return `${corpo}.${createHmac('sha256', Buffer.from(segredo, 'utf8')).update(corpo).digest('base64url')}`;
}
const CAB = { alg: 'HS256', typ: 'JWT' };
const com = (mudancas: Campos): string => assinar(CAB, { ...CONTEUDO_BOM, ...mudancas });
const motivo = (passe: string, agora: Date = NO_PRAZO) => {
  const r = conferirPasse(passe, SEGREDO, agora);
  return r.ok ? 'ok' : r.motivo;
};

describe('conferirPasse (extra)', () => {
  it('aceita o passe de exemplo do Bitbrain', () => {
    expect(conferirPasse(PASSE_DO_BITBRAIN, SEGREDO, NO_PRAZO)).toEqual({
      ok: true,
      dados: { sub: '42', email: 'operador@exemplo.com.br', nome: 'Operador Galpão', iat: 1765296000, exp: 1765296060, jti: '9b2f6c1e-3d4a-4b8e-9f00-1a2b3c4d5e6f' },
    });
  });

  it('aceita um passe montado pelo ajudante (confere o ajudante)', () => {
    expect(motivo(com({}))).toBe('ok');
  });

  it('segredo errado: assinatura', () => {
    expect(conferirPasse(PASSE_DO_BITBRAIN, `${SEGREDO}x`, NO_PRAZO)).toEqual({ ok: false, motivo: 'assinatura' });
  });

  it('um caractere do conteúdo trocado: assinatura', () => {
    const [cab, conteudo, assinatura] = PASSE_DO_BITBRAIN.split('.');
    const trocado = `${conteudo.slice(0, 10)}${conteudo[10] === 'A' ? 'B' : 'A'}${conteudo.slice(11)}`;
    expect(motivo(`${cab}.${trocado}.${assinatura}`)).toBe('assinatura');
  });

  it('alg none com assinatura vazia: algoritmo', () => {
    expect(motivo(`${b64({ alg: 'none', typ: 'JWT' })}.${b64(CONTEUDO_BOM)}.`)).toBe('algoritmo');
  });

  it('alg HS512: algoritmo', () => {
    expect(motivo(assinar({ alg: 'HS512', typ: 'JWT' }, CONTEUDO_BOM))).toBe('algoritmo');
  });

  it('iss diferente: emissor', () => {
    expect(motivo(com({ iss: 'outro' }))).toBe('emissor');
  });

  it('aud diferente: audiencia', () => {
    expect(motivo(com({ aud: 'bitbrain' }))).toBe('audiencia');
  });

  it('sem jti: campo', () => {
    const semJti: Campos = { ...CONTEUDO_BOM };
    delete semJti.jti;
    expect(motivo(assinar(CAB, semJti))).toBe('campo');
  });

  it('sub numérico em vez de texto: campo', () => {
    expect(motivo(com({ sub: 42 }))).toBe('campo');
  });

  it('exp = iat + 61: validade', () => {
    expect(motivo(com({ exp: IAT + 61 }))).toBe('validade');
  });

  it('exp <= iat: validade', () => {
    expect(motivo(com({ exp: IAT }))).toBe('validade');
  });

  it('agora = exp: vencido', () => {
    expect(motivo(com({}), new Date((IAT + 60) * 1000))).toBe('vencido');
  });

  it('iat = agora + 31 s: futuro', () => {
    expect(motivo(com({}), new Date((IAT - 31) * 1000))).toBe('futuro');
  });

  it('iat = agora + 29 s: aceito', () => {
    expect(motivo(com({}), new Date((IAT - 29) * 1000))).toBe('ok');
  });

  it.each([['abc'], ['a.b'], ['']])('formato: %j', (passe) => {
    expect(motivo(passe)).toBe('formato');
  });

  it('texto de 5000 caracteres: formato', () => {
    expect(motivo('a'.repeat(5000))).toBe('formato');
    expect(motivo(`${'a'.repeat(2000)}.${'a'.repeat(2000)}.${'a'.repeat(1000)}`)).toBe('formato');
  });

  it('caracteres fora do base64url: formato', () => {
    expect(motivo('a b.c.d')).toBe('formato');
    expect(motivo('a+b.c.d=')).toBe('formato');
  });

  it('e-mail com espaços e maiúsculas sai normalizado', () => {
    const r = conferirPasse(com({ email: '  Operador@Exemplo.com.br ' }), SEGREDO, NO_PRAZO);
    expect(r.ok && r.dados.email).toBe('operador@exemplo.com.br');
  });

  it('nome vazio vale o e-mail; nome com espaços é aparado', () => {
    const vazio = conferirPasse(com({ nome: '' }), SEGREDO, NO_PRAZO);
    expect(vazio.ok && vazio.dados.nome).toBe('operador@exemplo.com.br');
    const aparado = conferirPasse(com({ nome: '  Ana  ' }), SEGREDO, NO_PRAZO);
    expect(aparado.ok && aparado.dados.nome).toBe('Ana');
  });

  it('segredo com menos de 32 caracteres (inclusive vazio): assinatura, mesmo com passe assinado por ele', () => {
    for (const curto of ['', 'curto', 'a'.repeat(31)]) {
      expect(conferirPasse(assinar(CAB, CONTEUDO_BOM, curto), curto, NO_PRAZO)).toEqual({ ok: false, motivo: 'assinatura' });
    }
    expect(conferirPasse(assinar(CAB, CONTEUDO_BOM, 'a'.repeat(32)), 'a'.repeat(32), NO_PRAZO).ok).toBe(true);
  });

  it('agora inválido: vencido', () => {
    expect(motivo(com({}), new Date(Number.NaN))).toBe('vencido');
  });

  it.each([['sub'], ['email'], ['jti']])('%s só com espaços: campo', (nomeCampo) => {
    expect(motivo(com({ [nomeCampo]: '   ' }))).toBe('campo');
  });

  it('HS256 com assinatura vazia ou "abc": assinatura, sem lançar', () => {
    const corpo = `${b64(CAB)}.${b64(CONTEUDO_BOM)}`;
    expect(motivo(`${corpo}.`)).toBe('assinatura');
    expect(motivo(`${corpo}.abc`)).toBe('assinatura');
  });

  it.each([[1], [[]], [null]])('cabeçalho JSON que não é objeto (%j): algoritmo', (valor) => {
    expect(motivo(`${b64(valor)}.${b64(CONTEUDO_BOM)}.x`)).toBe('algoritmo');
  });

  it.each([[1], [[]], [null]])('conteúdo JSON que não é objeto (%j), bem assinado: campo', (valor) => {
    const corpo = `${b64(CAB)}.${b64(valor)}`;
    const assinatura = createHmac('sha256', Buffer.from(SEGREDO, 'utf8')).update(corpo).digest('base64url');
    expect(motivo(`${corpo}.${assinatura}`)).toBe('campo');
  });

  it('iat fracionário: campo', () => {
    expect(motivo(com({ iat: 1.5 }))).toBe('campo');
  });

  it('assinatura é conferida antes do conteúdo: conteúdo inválido com assinatura errada dá assinatura', () => {
    const corpo = `${b64(CAB)}.${b64({ ...CONTEUDO_BOM, iss: 'outro' })}`;
    expect(motivo(`${corpo}.${'A'.repeat(43)}`)).toBe('assinatura');
  });
});

describe('destinoInterno (extra)', () => {
  it('aceita caminho do próprio site', () => {
    expect(destinoInterno('/fluxo/analise?x=1')).toBe('/fluxo/analise?x=1');
  });

  it.each([
    [null], [undefined], [''], ['fluxo'], ['//evil.com'], ['/\\evil.com'], ['https://evil.com'], ['/a\nb'], [`/${'a'.repeat(500)}`],
    ['/日本'], ['/café'], ['/\t/evil.com'], ['/\r\nLocation: x'],
  ])(
    'recusa %j',
    (destino) => {
      expect(destinoInterno(destino)).toBeNull();
    },
  );
});
