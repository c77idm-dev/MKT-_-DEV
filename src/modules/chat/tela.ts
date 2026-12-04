import type { PerfilConversa, SituacaoConversa } from './dominio';
import type { ConversaTela, DonoConversa } from './nucleo';

/**
 * (extra, E34, Frente C) O que a rota `GET /api/conversas/[codigo]/mensagens` devolve ao navegador (datas em ISO).
 * Sem imports de servidor: o componente da conversa usa só os tipos.
 */
export type MensagemJson = {
  id: string;
  autorPerfil: PerfilConversa;
  autorNome: string | null;
  minha: boolean;
  doMeuLado: boolean;
  texto: string | null;
  criadaEm: string;
  foto: { evidenciaId: string; situacao: string; url: string | null } | null;
  fotoRemovida: boolean;
  vistaPeloOutroLado: boolean;
};

export type ConversaJson = {
  /** O dono da conversa: a devolução (DEV-…) ou, desde a E35, a retirada do Full (RF-…). Só um dos dois vem. */
  devolucaoId?: string;
  retiradaId?: string;
  codigo: string;
  mensagens: MensagemJson[];
  situacao: SituacaoConversa | null;
  vistoPeloOutroLadoAte: string | null;
  ultimaMensagemEm: string | null;
  resolvidaEm: string | null;
  temMaisAntigas: boolean;
  /** O lado de quem vê (null para o Fiscal, que só lê). */
  meuLado: PerfilConversa | null;
  podeEscrever: boolean;
  /** Nome da empresa do dono (o rodapé do Operador: "O Gestor da Empresa X recebe…"). */
  empresaNome: string | null;
  /** Hora do servidor da resposta: o próximo `depois` não depende do relógio do celular. */
  geradaEm: string;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function conversaParaJson(
  t: ConversaTela,
  extras: { dono: DonoConversa; codigo: string; meuLado: PerfilConversa | null; podeEscrever: boolean; empresaNome: string | null; geradaEm: Date },
): ConversaJson {
  return {
    ...(extras.dono.tipo === 'retirada' ? { retiradaId: extras.dono.id } : { devolucaoId: extras.dono.id }),
    codigo: extras.codigo,
    situacao: t.situacao,
    vistoPeloOutroLadoAte: iso(t.vistoPeloOutroLadoAte),
    ultimaMensagemEm: iso(t.ultimaMensagemEm),
    resolvidaEm: iso(t.resolvidaEm),
    temMaisAntigas: t.temMaisAntigas,
    meuLado: extras.meuLado,
    podeEscrever: extras.podeEscrever,
    empresaNome: extras.empresaNome,
    geradaEm: extras.geradaEm.toISOString(),
    mensagens: t.mensagens.map((m) => ({ ...m, criadaEm: m.criadaEm.toISOString() })),
  };
}
