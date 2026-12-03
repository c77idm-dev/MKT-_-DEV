/** (extra, E33) "1-15 de 120 registros"; sem nenhum, "0 registros". */
export function textoDaFaixa(pagina: number, porPagina: number, total: number): string {
  if (total === 0) return '0 registros';
  const inicio = (pagina - 1) * porPagina + 1;
  const fim = Math.min(total, pagina * porPagina);
  return `${inicio}-${fim} de ${total} ${total === 1 ? 'registro' : 'registros'}`;
}

/** Números de página a mostrar: a primeira, a última e uma janela em volta da atual; `null` marca um salto ("…"). */
export function paginasVisiveis(pagina: number, totalPaginas: number, janela = 2): (number | null)[] {
  const mostrar = new Set<number>([1, totalPaginas]);
  for (let p = pagina - janela; p <= pagina + janela; p++) if (p >= 1 && p <= totalPaginas) mostrar.add(p);
  const ordenadas = [...mostrar].sort((a, b) => a - b);
  const saida: (number | null)[] = [];
  ordenadas.forEach((p, i) => {
    if (i > 0 && p - ordenadas[i - 1] > 1) saida.push(null);
    saida.push(p);
  });
  return saida;
}
