import { describe, expect, it } from 'vitest';
import { PERFIS, type Perfil } from '@/modules/auth/perfis';
import { SITUACOES_RETIRADA, type SituacaoRetirada } from './dominio';
import { ErroRetirada } from './erros';
import { exigirTransicaoRetirada, podeTransitarRetirada, REGRAS_TRANSICAO_RETIRADA } from './transicoes';

// Plano da E35, §2, escrito aqui de novo de propósito: o teste não lê a tabela do código.
const PERMITIDAS: [SituacaoRetirada, SituacaoRetirada, Perfil[]][] = [
  ['ABERTA', 'AGUARDANDO_ANALISE', ['OPERADOR', 'GESTOR']],
  ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', ['GESTOR']],
  ['AGUARDANDO_ANALISE', 'ABERTA', ['GESTOR']],
  ['AGUARDANDO_GUARDAR', 'CONFERIDA', ['OPERADOR', 'GESTOR']],
  ['ABERTA', 'CONFERIDA', ['OPERADOR', 'GESTOR']],
  ['AGUARDANDO_GUARDAR', 'ABERTA', ['GESTOR']],
  ['CONFERIDA', 'ABERTA', ['GESTOR']],
];

const esperado = (de: SituacaoRetirada, para: SituacaoRetirada, ator: Perfil) =>
  PERMITIDAS.some(([d, p, atores]) => d === de && p === para && atores.includes(ator));

describe('(extra, E35) transições da retirada do Full', () => {
  it.each(PERMITIDAS)('%s → %s é permitida para %j', (de, para, atores) => {
    for (const ator of atores) expect(podeTransitarRetirada({ de, para, ator })).toBe(true);
  });

  it('recusa todo par fora da tabela e todo ator errado (inclusive o Fiscal, sempre)', () => {
    for (const de of SITUACOES_RETIRADA) {
      for (const para of SITUACOES_RETIRADA) {
        for (const ator of PERFIS) {
          expect(podeTransitarRetirada({ de, para, ator }), `${de} → ${para} por ${ator}`).toBe(esperado(de, para, ator));
        }
      }
    }
  });

  it('a tabela do código tem exatamente as regras do plano', () => {
    expect(REGRAS_TRANSICAO_RETIRADA).toHaveLength(PERMITIDAS.length);
  });

  it('exigirTransicaoRetirada lança ErroRetirada com a mensagem da tela', () => {
    expect(() => exigirTransicaoRetirada({ de: 'ABERTA', para: 'AGUARDANDO_ANALISE', ator: 'OPERADOR' }, 'x')).not.toThrow();
    expect(() => exigirTransicaoRetirada({ de: 'ABERTA', para: 'AGUARDANDO_GUARDAR', ator: 'GESTOR' }, 'Não dá agora.')).toThrow(
      new ErroRetirada('Não dá agora.'),
    );
    expect(() => exigirTransicaoRetirada({ de: 'AGUARDANDO_ANALISE', para: 'AGUARDANDO_GUARDAR', ator: 'OPERADOR' }, 'Só o Gestor decide.')).toThrow(
      ErroRetirada,
    );
  });
});
