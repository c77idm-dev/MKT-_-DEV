import { describe, expect, it } from 'vitest';
import { arquivosSemEscopo } from './arquitetura';
import { EXCECOES_ARQUITETURA } from './escopo.manifesto';

/**
 * Teste de arquitetura (contrato §3.3 e R6): nenhum arquivo de produção lê devolução, retirada ou tabela filha sem importar o
 * escopo ou o controle de acesso, salvo os da lista de exceções (que só encolhe).
 */
describe('escopo por empresa: arquitetura', () => {
  const achados = arquivosSemEscopo();

  it('nenhum arquivo novo lê as tabelas protegidas sem escopo (os atuais estão no manifesto)', () => {
    const novos = achados.filter((a) => !(a in EXCECOES_ARQUITETURA));
    expect(novos, `Importe o escopo (devolucaoNoEscopo, exigirAcessoDevolucao…) ou justifique em escopo.manifesto.ts:\n${novos.join('\n')}`).toEqual([]);
  });

  it('a lista de exceções não tem linha velha: arquivo que já usa o escopo sai do manifesto', () => {
    const velhas = Object.keys(EXCECOES_ARQUITETURA).filter((a) => !achados.includes(a));
    expect(velhas, `Remova de EXCECOES_ARQUITETURA:\n${velhas.join('\n')}`).toEqual([]);
  });

  it('o detector enxerga os padrões (guarda contra um teste que nunca falha)', () => {
    expect(achados.length).toBeGreaterThan(20);
    // (E34) O quadro já usa o escopo; a sentinela é uma tarefa do sistema que continua sem escopo de propósito.
    expect(achados).toContain('src/modules/acabamento/retencao.ts');
  });
});
