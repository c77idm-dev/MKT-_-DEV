import type { Perfil } from '@/modules/auth/perfis';
import { ErroDevolucao } from '@/modules/devolucoes/erros';

/**
 * (extra, E34, Frente C) Chat interno Operador e Gestor, ligado à devolução (contrato §5 e R7). Regras puras.
 */

export const SITUACOES_CONVERSA = ['AGUARDANDO_GESTOR', 'RESPONDIDA', 'RESOLVIDA'] as const;
export type SituacaoConversa = (typeof SITUACOES_CONVERSA)[number];

/** Quem conversa (o Fiscal só lê). */
export type PerfilConversa = 'OPERADOR' | 'GESTOR';

export const ABAS_CAIXA = ['ABERTAS', 'RESPONDIDAS', 'TODAS'] as const;
export type AbaCaixa = (typeof ABAS_CAIXA)[number];
export const ROTULO_ABA_CAIXA: Record<AbaCaixa, string> = { ABERTAS: 'Abertas', RESPONDIDAS: 'Respondidas', TODAS: 'Todas' };

export const LIMITE_TEXTO_MENSAGEM = 2000;
/** Contrato §5.1: 20 mensagens por usuário por minuto (conta no banco, sob trava consultiva). */
export const LIMITE_MENSAGENS_POR_MINUTO = 20;
/** R7: o polling devolve no máximo 100 mensagens por vez. */
export const LIMITE_MENSAGENS_POR_CONSULTA = 100;
/** §5.1: consulta periódica a cada 15 s, só com a conversa aberta e a aba visível. */
export const INTERVALO_CONSULTA_MS = 15_000;
/** §5.2: o envio espera a linha da devolução no máximo 5 s (o job do ML pode segurá-la). */
export const ESPERA_ENVIO_MS = 5_000;
/** R7 (cota de bytes): quanto cada pessoa pode mandar em fotos do chat em 24 horas. */
export const COTA_BYTES_CHAT_POR_DIA = 100 * 1024 * 1024;
/** R7: a foto do chat que não entrou em mensagem nenhuma some depois deste prazo. */
export const PRAZO_FOTO_ORFA_HORAS = 24;
export const LINHAS_POR_PAGINA_CAIXA = 20;
/** Consultas do polling por pessoa por minuto antes do 429 (4 por minuto no uso normal). */
export const LIMITE_CONSULTAS_POR_MINUTO = 60;

export const MENSAGEM_NAO_CONSEGUI_ENVIAR = 'Não consegui enviar agora. Tente de novo.';
export const MENSAGEM_MUITAS_MENSAGENS = `Muitas mensagens em pouco tempo (máximo de ${LIMITE_MENSAGENS_POR_MINUTO} por minuto). Espere um pouco e envie de novo.`;

/** Erro de regra do chat, com a mensagem da tela e o código HTTP para a rota. */
export class ErroChat extends ErroDevolucao {
  readonly status: number;

  constructor(mensagem: string, status = 400) {
    super(mensagem);
    this.name = 'ErroChat';
    this.status = status;
  }
}

export function perfilDaConversa(perfil: Perfil): PerfilConversa | null {
  return perfil === 'OPERADOR' || perfil === 'GESTOR' ? perfil : null;
}

/** §5.1: a mensagem do Operador espera o Gestor; a do Gestor responde (e as duas reabrem a resolvida). */
export function situacaoAposMensagem(perfil: PerfilConversa): SituacaoConversa {
  return perfil === 'OPERADOR' ? 'AGUARDANDO_GESTOR' : 'RESPONDIDA';
}

export function reabreAConversa(anterior: SituacaoConversa | null): boolean {
  return anterior === 'RESOLVIDA';
}

/** §5.1 e pergunta 13: Abertas = o Operador falou por último; Respondidas = o Gestor falou por último ou foi resolvida. */
export function situacoesDaAba(aba: AbaCaixa): SituacaoConversa[] {
  if (aba === 'ABERTAS') return ['AGUARDANDO_GESTOR'];
  if (aba === 'RESPONDIDAS') return ['RESPONDIDA', 'RESOLVIDA'];
  return [...SITUACOES_CONVERSA];
}

export function ehAbaCaixa(texto: string | null | undefined): texto is AbaCaixa {
  return (ABAS_CAIXA as readonly string[]).includes(texto ?? '');
}

// Controles C0 (menos \n), DEL, C1, marcas e isolamentos de direção (bidi) e caracteres invisíveis de largura zero.
const INVISIVEIS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F؜​-‏‪-‮⁠-⁩﻿]/g;

/**
 * R7: o texto chega sem caracteres de controle nem de direção (que disfarçam o que está escrito), com as quebras de linha
 * normalizadas e sem os espaços das pontas. Vazio vira null.
 */
export function limparTexto(texto: string | null | undefined): string | null {
  if (texto == null) return null;
  const limpo = texto.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(INVISIVEIS, '').trim();
  return limpo === '' ? null : limpo;
}

/** Mensagem de erro para a tela, ou null se a mensagem vale. Recebe o texto JÁ limpo. */
export function validarMensagem(m: { texto: string | null; evidenciaId: string | null }): string | null {
  if (m.texto === null && !m.evidenciaId) return 'Escreva a mensagem ou anexe uma foto.';
  if (m.texto !== null && [...m.texto].length > LIMITE_TEXTO_MENSAGEM) {
    return `A mensagem passou de ${LIMITE_TEXTO_MENSAGEM} caracteres. Divida em mais de uma.`;
  }
  return null;
}

export type ParteDoTexto = { tipo: 'texto'; valor: string } | { tipo: 'link'; valor: string; href: string };

const URL_NO_TEXTO = /\bhttps?:\/\/[^\s<>"']+/gi;
const PONTUACAO_FINAL = /[.,;:!?)\]}]+$/;

/** R7: só endereços http(s) viram link; o resto é texto (que o React escapa). */
export function partesDoTexto(texto: string): ParteDoTexto[] {
  const partes: ParteDoTexto[] = [];
  let ultimo = 0;
  for (const achado of texto.matchAll(URL_NO_TEXTO)) {
    const inicio = achado.index ?? 0;
    const url = achado[0].replace(PONTUACAO_FINAL, '');
    if (!URL.canParse(url)) continue;
    if (inicio > ultimo) partes.push({ tipo: 'texto', valor: texto.slice(ultimo, inicio) });
    partes.push({ tipo: 'link', valor: url, href: url });
    ultimo = inicio + url.length;
  }
  if (ultimo < texto.length) partes.push({ tipo: 'texto', valor: texto.slice(ultimo) });
  return partes.length > 0 ? partes : [{ tipo: 'texto', valor: texto }];
}

const TAMANHO_TRECHO = 90;

/** O trecho da última mensagem na caixa do Gestor. */
export function trechoDaMensagem(texto: string | null, temFoto: boolean): string {
  if (!texto) return temFoto ? 'Foto' : '';
  const linha = texto.replace(/\s+/g, ' ').trim();
  return linha.length > TAMANHO_TRECHO ? `${linha.slice(0, TAMANHO_TRECHO - 1)}…` : linha;
}

const ISO_COM_FUSO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const MAIS_ANTIGA_ACEITA = Date.UTC(2020, 0, 1);
const FOLGA_FUTURO_MS = 24 * 60 * 60 * 1000;

/** R7: o `depois` do polling é validado (ISO com fuso, entre 2020 e amanhã). null = sem filtro. */
export function lerDepois(valor: string | null | undefined, agora: Date): Date | null | 'invalido' {
  if (valor == null || valor === '') return null;
  if (valor.length > 40 || !ISO_COM_FUSO.test(valor)) return 'invalido';
  const data = new Date(valor);
  const ms = data.getTime();
  if (Number.isNaN(ms) || ms < MAIS_ANTIGA_ACEITA || ms > agora.getTime() + FOLGA_FUTURO_MS) return 'invalido';
  // Mês 13 ou dia 40 o Date "conserta"; a volta em texto tem que bater com a data pedida.
  const [dataPedida] = valor.split('T');
  const [ano, mes, dia] = dataPedida.split('-').map(Number);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || ano < 2020) return 'invalido';
  return data;
}

const CODIGO_CONVERSA = /^(DEV|RF)-\d{6,12}$/;

/**
 * O código da rota da conversa: DEV-… (devolução) ou, desde a E35, RF-… (retirada do Full). Fora do formato, null (a rota
 * responde o mesmo 404).
 */
export function normalizarCodigoConversa(codigo: string): string | null {
  const limpo = codigo.trim().toUpperCase();
  return CODIGO_CONVERSA.test(limpo) ? limpo : null;
}

/** (extra, E35) De quem é a conversa, pelo código já normalizado. */
export function tipoDoCodigoConversa(codigo: string): 'devolucao' | 'retirada' {
  return codigo.startsWith('RF-') ? 'retirada' : 'devolucao';
}
