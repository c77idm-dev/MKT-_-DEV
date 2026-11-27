/**
 * Apagadas (extra, emenda E29). Sem imports com "@/": vale na tela do cliente e nos testes de unidade.
 * Spec §9 (com a E29): o que está apagado há mais de 90 dias sai de vez, com as fotos e os vídeos (`expurgarApagadas`).
 */
export const PRAZO_APAGADAS_DIAS = 90;

const DIA_MS = 24 * 60 * 60 * 1000;

/** Quantos dias faltam para a tarefa diária apagar de vez (arredonda para cima; nunca menos de 0). */
export function diasParaSumir(apagadaEm: Date, agora: Date): number {
  const restante = apagadaEm.getTime() + PRAZO_APAGADAS_DIAS * DIA_MS - agora.getTime();
  return Math.max(0, Math.ceil(restante / DIA_MS));
}

export function textoSomeEm(dias: number): string {
  if (dias <= 0) return 'Some de vez hoje';
  return `Some de vez em ${dias} ${dias === 1 ? 'dia' : 'dias'}`;
}

/**
 * (revisão da E29) Com o prazo vencido a tarefa diária apaga os arquivos e as linhas: restaurar no meio disso traria
 * fotos e vídeos quebrados. Por isso não se restaura mais (`restaurarDevolucao`, `restaurarRetirada` e a lista).
 */
export function prazoVencido(apagadaEm: Date, agora: Date): boolean {
  return diasParaSumir(apagadaEm, agora) === 0;
}
export const MENSAGEM_PRAZO_VENCIDO = `O prazo de ${PRAZO_APAGADAS_DIAS} dias em Apagadas acabou: ela está sendo apagada de vez e não volta.`;

/**
 * (revisão da E29) A lista traz as mais recentes de cada tipo, até o limite: acima dele, a tela diz quantas há (as
 * outras continuam em Apagadas, e a tarefa dos 90 dias as apaga de vez na ordem).
 */
export function textoDoLimite(totais: { devolucoes: number; retiradas: number }, limite: number): string | null {
  const partes = [
    ...(totais.devolucoes > limite ? [`as ${limite} devoluções apagadas mais recentes de ${totais.devolucoes}`] : []),
    ...(totais.retiradas > limite ? [`as ${limite} retiradas apagadas mais recentes de ${totais.retiradas}`] : []),
  ];
  if (partes.length === 0) return null;
  return `Mostrando ${partes.join(' e ')}. As outras continuam em Apagadas até a tarefa dos ${PRAZO_APAGADAS_DIAS} dias (extra).`;
}

/** A confirmação depois de apagar (devolução ou retirada). */
export function mensagemApagada(codigo: string): string {
  return `${codigo} apagada. Ela fica em Apagadas por ${PRAZO_APAGADAS_DIAS} dias.`;
}
