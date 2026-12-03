import { rotuloDaAcao, type EventoListado } from './eventos';
import type { ItemLinhaDoTempo } from './linha-do-tempo';
import { detalheDoEvento } from './visoes';

/**
 * (extra, E34) A linha do tempo montada dos eventos já carregados da devolução (`listarEventos`), da mais nova para a mais
 * antiga. Serve à devolução APAGADA, que só o Gestor abre (pela lista Apagadas): `linhaDoTempo` filtra as apagadas e
 * voltaria vazia, e o Gestor precisa ver os eventos, inclusive o de apagar com o motivo. Visão do Gestor (tudo).
 */
export function linhaDoTempoDosEventos(eventos: readonly EventoListado[]): ItemLinhaDoTempo[] {
  return [...eventos]
    .sort((a, b) => b.id - a.id)
    .map((e) => ({
      id: e.id,
      em: e.em,
      acao: e.acao,
      rotulo: rotuloDaAcao(e.acao),
      detalhe: detalheDoEvento(e),
      quem: e.usuarioNome,
      perfil: null,
      doUsuario: false,
    }));
}
