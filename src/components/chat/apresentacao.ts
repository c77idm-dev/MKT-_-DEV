import type { PerfilConversa } from '@/modules/chat/dominio';
import type { ConversaJson, MensagemJson } from '@/modules/chat/tela';

/** (extra, E34, Frente C) Regras de tela da conversa, puras (testadas sem navegador). */

const FUSO = 'America/Sao_Paulo';
const HORA = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const DIA = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });

export function horaCurta(iso: string): string {
  return HORA.format(new Date(iso));
}

/** "2026-12-03" no fuso de Brasília. */
function diaDe(data: Date): string {
  return DIA.format(data);
}

/** "Hoje", "Ontem" ou "03/12/2026". */
export function rotuloDoDia(iso: string, agora: Date): string {
  const dia = diaDe(new Date(iso));
  if (dia === diaDe(agora)) return 'Hoje';
  if (dia === diaDe(new Date(agora.getTime() - 24 * 60 * 60 * 1000))) return 'Ontem';
  const [ano, mes, d] = dia.split('-');
  return `${d}/${mes}/${ano}`;
}

/** As mensagens com o separador do dia antes da primeira de cada dia. */
export function comSeparadoresDeDia(mensagens: MensagemJson[], agora: Date): ({ tipo: 'dia'; rotulo: string } | { tipo: 'mensagem'; mensagem: MensagemJson })[] {
  const saida: ({ tipo: 'dia'; rotulo: string } | { tipo: 'mensagem'; mensagem: MensagemJson })[] = [];
  let ultimo = '';
  for (const m of mensagens) {
    const rotulo = rotuloDoDia(m.criadaEm, agora);
    if (rotulo !== ultimo) saida.push({ tipo: 'dia', rotulo });
    ultimo = rotulo;
    saida.push({ tipo: 'mensagem', mensagem: m });
  }
  return saida;
}

const ROTULO_LADO: Record<PerfilConversa, string> = { OPERADOR: 'Operador', GESTOR: 'Gestor' };

/** O outro lado da conversa visto por quem está na tela. */
export function outroLado(meuLado: PerfilConversa | null): PerfilConversa {
  return meuLado === 'GESTOR' ? 'OPERADOR' : 'GESTOR';
}

/** A mensagem do meu lado já foi vista pelo outro (o visto é por lado). */
export function foiVista(m: MensagemJson, vistoPeloOutroLadoAte: string | null): boolean {
  return vistoPeloOutroLadoAte !== null && new Date(vistoPeloOutroLadoAte).getTime() >= new Date(m.criadaEm).getTime();
}

/**
 * A linha de baixo da bolha. Do meu lado: "09:24 · enviada" ou "09:40 · visto pelo Gestor" (com o nome de quem escreveu
 * quando foi um colega). Do outro lado (e para o Fiscal, que só lê): "Gestor · Maria · 09:31".
 */
export function rodapeDaMensagem(m: MensagemJson, meuLado: PerfilConversa | null, vistoPeloOutroLadoAte: string | null): string {
  const hora = horaCurta(m.criadaEm);
  if (meuLado && m.doMeuLado) {
    const visto = foiVista(m, vistoPeloOutroLadoAte) ? `visto pelo ${ROTULO_LADO[outroLado(meuLado)]}` : 'enviada';
    return `${m.minha || !m.autorNome ? 'Você' : m.autorNome} · ${hora} · ${visto}`;
  }
  return [ROTULO_LADO[m.autorPerfil], m.autorNome, hora].filter(Boolean).join(' · ');
}

/** Junta a resposta do polling (só as novas) ao que a tela já tem, sem repetir mensagem. */
export function mesclarConversa(anterior: ConversaJson | null, nova: ConversaJson, completa: boolean): ConversaJson {
  if (!anterior || completa) return nova;
  const ids = new Set(anterior.mensagens.map((m) => m.id));
  return { ...nova, temMaisAntigas: anterior.temMaisAntigas, mensagens: [...anterior.mensagens, ...nova.mensagens.filter((m) => !ids.has(m.id))] };
}

/** Os links das fotos valem 10 minutos: a tela recarrega tudo antes de vencerem e enquanto uma foto ainda processa. */
export const RECARREGAR_TUDO_MS = 8 * 60 * 1000;

export function precisaRecarregarTudo(c: ConversaJson | null, ultimaCompleta: number, agora: number): boolean {
  if (!c) return true;
  if (agora - ultimaCompleta >= RECARREGAR_TUDO_MS) return true;
  return c.mensagens.some((m) => m.foto !== null && m.foto.url === null && (m.foto.situacao === 'RECEBIDA' || m.foto.situacao === 'PROCESSANDO'));
}

/** Há mensagem do outro lado mais nova que o visto que esta tela já marcou. */
export function temNovaDoOutroLado(c: ConversaJson, vistoMarcadoAte: string | null): boolean {
  if (!c.meuLado || !c.podeEscrever) return false;
  const limite = vistoMarcadoAte ? new Date(vistoMarcadoAte).getTime() : -Infinity;
  return c.mensagens.some((m) => !m.doMeuLado && new Date(m.criadaEm).getTime() > limite);
}

/** A última mensagem que a tela mostra (o `depois` do próximo polling e o "visto na tela" do resolver). */
export function ultimaMensagemEm(c: ConversaJson | null): string | null {
  return c && c.mensagens.length > 0 ? c.mensagens[c.mensagens.length - 1].criadaEm : (c?.ultimaMensagemEm ?? null);
}

/** Na lista da caixa: a hora (hoje), "ontem" ou a data curta. */
export function quandoNaLista(iso: string, agora: Date): string {
  const dia = rotuloDoDia(iso, agora);
  if (dia === 'Hoje') return horaCurta(iso);
  if (dia === 'Ontem') return 'ontem';
  return dia.slice(0, 5);
}
