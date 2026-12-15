import { describe, expect, it } from 'vitest';
import {
  escolherEmpresaPelasRespostas,
  MENSAGEM_NAO_E_PEDIDO,
  mensagemPedidoDeOutraEmpresa,
  mensagemSemEmpresa,
  nomeComSacola,
  reconhecerPedidoDaEtiqueta,
  type EmpresaDaRetiradaNova,
} from './empresa-da-sacola';

const GENERAL: EmpresaDaRetiradaNova = { id: 'g', nome: 'GENERAL', codigoSacola: 'IDMS' };
const IDMSHOP: EmpresaDaRetiradaNova = { id: 'i', nome: 'IDMSHOP', codigoSacola: 'JK' };
const HOW: EmpresaDaRetiradaNova = { id: 'h', nome: 'HOW', codigoSacola: null };

describe('reconhecerPedidoDaEtiqueta (extra, 11/12): o ID do pedido, não o triage do QR', () => {
  it('o ID do pedido: 16 dígitos começando com 2000, com espaços ou o "#" da etiqueta', () => {
    expect(reconhecerPedidoDaEtiqueta('2000019276477104')).toEqual({ tipo: 'pedido', pedido: '2000019276477104' });
    expect(reconhecerPedidoDaEtiqueta(' #2000 0192 7647 7104 ')).toEqual({ tipo: 'pedido', pedido: '2000019276477104' });
  });

  it('o triage do QR (13 dígitos, começa com 1000) e qualquer outra coisa não são pedido', () => {
    expect(reconhecerPedidoDaEtiqueta('1000087064940')).toEqual({ tipo: 'nao_e_pedido' });
    expect(reconhecerPedidoDaEtiqueta('48755572973')).toEqual({ tipo: 'nao_e_pedido' }); // a etiqueta da sacola
    expect(reconhecerPedidoDaEtiqueta('200001927647710')).toEqual({ tipo: 'nao_e_pedido' }); // 15 dígitos
    expect(reconhecerPedidoDaEtiqueta('3000019276477104')).toEqual({ tipo: 'nao_e_pedido' });
    expect(reconhecerPedidoDaEtiqueta('2000A19276477104')).toEqual({ tipo: 'nao_e_pedido' });
    expect(reconhecerPedidoDaEtiqueta('   ')).toEqual({ tipo: 'vazio' });
    expect(MENSAGEM_NAO_E_PEDIDO).toBe('Esse é o número do triage (o do QR). Digite o ID do pedido, o número que começa com 2000.');
  });
});

describe('escolherEmpresaPelasRespostas (extra, 11/12)', () => {
  const P = '2000019276477104';

  it('200 numa conta e 403 nas outras: a dona', () => {
    expect(
      escolherEmpresaPelasRespostas(P, [
        { empresa: IDMSHOP, resposta: 'fora_da_conta' },
        { empresa: GENERAL, resposta: 'achado' },
        { empresa: HOW, resposta: 'sem_conta' },
      ]),
    ).toEqual({ tipo: 'achada', pedido: P, empresa: GENERAL });
  });

  it('a dona vale mesmo com outra conta fora do ar (o pedido é de um vendedor só)', () => {
    expect(
      escolherEmpresaPelasRespostas(P, [
        { empresa: IDMSHOP, resposta: 'indisponivel' },
        { empresa: GENERAL, resposta: 'achado' },
      ]),
    ).toEqual({ tipo: 'achada', pedido: P, empresa: GENERAL });
  });

  it('nenhuma conta abre: "nenhuma"; sem dona e com erro de rede numa: "indisponivel" (nada a afirmar)', () => {
    expect(escolherEmpresaPelasRespostas(P, [{ empresa: IDMSHOP, resposta: 'fora_da_conta' }, { empresa: GENERAL, resposta: 'fora_da_conta' }])).toEqual({
      tipo: 'nenhuma',
      pedido: P,
    });
    expect(escolherEmpresaPelasRespostas(P, [{ empresa: IDMSHOP, resposta: 'fora_da_conta' }, { empresa: GENERAL, resposta: 'indisponivel' }])).toEqual({
      tipo: 'indisponivel',
      pedido: P,
      empresas: ['GENERAL'],
    });
  });

  it('nenhuma empresa com conta: "sem_contas"; duas donas: "varias"', () => {
    expect(escolherEmpresaPelasRespostas(P, [{ empresa: HOW, resposta: 'sem_conta' }])).toEqual({ tipo: 'sem_contas', pedido: P });
    expect(escolherEmpresaPelasRespostas(P, [])).toEqual({ tipo: 'sem_contas', pedido: P });
    expect(escolherEmpresaPelasRespostas(P, [{ empresa: IDMSHOP, resposta: 'achado' }, { empresa: GENERAL, resposta: 'achado' }])).toEqual({
      tipo: 'varias',
      pedido: P,
      empresas: [IDMSHOP, GENERAL],
    });
  });

  it('as mensagens oferecem o código da sacola', () => {
    expect(mensagemSemEmpresa({ tipo: 'nenhuma', pedido: P })).toBe(
      `Este pedido não é de nenhuma empresa que você acessa (pedido ${P}). Confira o número; se estiver certo, escolha pelo código da sacola ou avise o Gestor.`,
    );
    expect(mensagemSemEmpresa({ tipo: 'indisponivel', pedido: P, empresas: ['GENERAL', 'HOW'] })).toBe(
      'Não deu para consultar o Mercado Livre agora (GENERAL e HOW). Tente de novo em 1 minuto ou escolha pelo código da sacola.',
    );
    expect(mensagemSemEmpresa({ tipo: 'nao_e_pedido' })).toBe(MENSAGEM_NAO_E_PEDIDO);
  });
});

describe('textos (extra, 11/12)', () => {
  it('"GENERAL · sacola IDMS"; sem código, só o nome', () => {
    expect(nomeComSacola('GENERAL', 'IDMS')).toBe('GENERAL · sacola IDMS');
    expect(nomeComSacola('HOW', null)).toBe('HOW');
  });

  it('dentro da retirada: de quem é o pedido e o caminho do Gestor', () => {
    expect(mensagemPedidoDeOutraEmpresa('2000019276477104', 'GENERAL', 'IDMSHOP')).toBe(
      'O pedido 2000019276477104 é da empresa GENERAL, não da IDMSHOP. Peça ao Gestor para mudar a empresa desta retirada (Corrigir › Mudar de empresa).',
    );
  });
});
