import { describe, expect, it } from 'vitest';
import { MENSAGEM_CODIGO_SACOLA, validarDadosEmpresa, validarVinculos } from './dominio';

describe('validarDadosEmpresa (Configurações › Empresas, E34)', () => {
  it('nome de 2 a 60 letras, sem espaços sobrando', () => {
    expect(validarDadosEmpresa({ nome: '  Loja Azul  ' })).toEqual({ dados: { nome: 'Loja Azul', cnpj: null, contaBitbrain: null, codigoSacola: null }, erros: [] });
    expect(validarDadosEmpresa({ nome: 'A' }).erros).toEqual(['Nome: de 2 a 60 caracteres.']);
    expect(validarDadosEmpresa({ nome: 'x'.repeat(61) }).erros).toEqual(['Nome: de 2 a 60 caracteres.']);
  });

  it('CNPJ é opcional; quando vem, precisa ser válido (só os dígitos ficam)', () => {
    expect(validarDadosEmpresa({ nome: 'Loja', cnpj: '11.222.333/0001-81' }).dados?.cnpj).toBe('11222333000181');
    expect(validarDadosEmpresa({ nome: 'Loja', cnpj: '11.222.333/0001-00' }).erros).toEqual(['CNPJ inválido.']);
    expect(validarDadosEmpresa({ nome: 'Loja', cnpj: '   ' }).dados?.cnpj).toBeNull();
  });

  it('conta do ML: vazio desliga', () => {
    expect(validarDadosEmpresa({ nome: 'Loja', contaBitbrain: ' megadino ' }).dados?.contaBitbrain).toBe('megadino');
    expect(validarDadosEmpresa({ nome: 'Loja', contaBitbrain: '' }).dados?.contaBitbrain).toBeNull();
  });
});

describe('código da sacola do Full (extra, 11/12)', () => {
  it('opcional, em maiúsculas; letras e números, até 12, sem espaço', () => {
    expect(validarDadosEmpresa({ nome: 'Loja', codigoSacola: ' idms ' }).dados?.codigoSacola).toBe('IDMS');
    expect(validarDadosEmpresa({ nome: 'Loja', codigoSacola: '' }).dados?.codigoSacola).toBeNull();
    expect(validarDadosEmpresa({ nome: 'Loja', codigoSacola: 'ID MS' }).erros).toEqual([MENSAGEM_CODIGO_SACOLA]);
    expect(validarDadosEmpresa({ nome: 'Loja', codigoSacola: 'X'.repeat(13) }).erros).toEqual([MENSAGEM_CODIGO_SACOLA]);
    expect(validarDadosEmpresa({ nome: 'Loja', codigoSacola: 'JOÃO' }).erros).toEqual([MENSAGEM_CODIGO_SACOLA]);
  });
});

describe('validarVinculos (empresas de um usuário)', () => {
  const ids = ['8b1f3c3e-1111-4a5b-9c2d-000000000001', '8b1f3c3e-1111-4a5b-9c2d-000000000002'];
  it('aceita uuids, tira repetidos e recusa lixo', () => {
    expect(validarVinculos([ids[0], ids[0], ids[1]])).toEqual({ ids: [ids[0], ids[1]], erro: null });
    expect(validarVinculos(['x'])).toEqual({ ids: [], erro: 'Empresa não encontrada.' });
    expect(validarVinculos([])).toEqual({ ids: [], erro: null });
  });
});
