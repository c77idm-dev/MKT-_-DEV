import { formatarDiaMes } from '@/lib/formatar';
import type { SituacaoCatalogo } from './dominio';

/** Catálogo do ML (extra): os textos fixos da tela de importação (os e2e usam estes). Puro: serve ao servidor e à tela. */
const n = (v: number) => v.toLocaleString('pt-BR');
const plural = (v: number, um: string, varios: string) => `${n(v)} ${v === 1 ? um : varios}`;

export function textoDoResultado(l: { criados: number; completados: number; semSku: number; erros: number; ausentes: number }): string {
  const partes = [plural(l.criados, 'novo', 'novos'), plural(l.completados, 'atualizado', 'atualizados'), `${n(l.semSku)} sem SKU`, plural(l.erros, 'erro', 'erros')];
  if (l.ausentes > 0) partes.push(plural(l.ausentes, 'sumiu', 'sumiram'));
  return partes.join(' · ');
}

export function textoDosLigados(vinculos: number): string {
  return vinculos === 1 ? '1 anúncio ligado à empresa' : `${n(vinculos)} anúncios ligados à empresa`;
}

export function textoSemEanRepetido(v: number): string {
  return v === 1 ? '1 produto sem EAN por código repetido' : `${n(v)} produtos sem EAN por código repetido`;
}

export function textoDaSituacao(l: { situacao: SituacaoCatalogo | null; parada: boolean; total: number | null; lidos: number; mensagem: string | null; terminadaEm: Date | null }): string {
  if (l.parada) return `Erro: ${l.mensagem ?? 'A importação parou. Toque em Importar de novo.'}`;
  switch (l.situacao) {
    case null:
      return 'Ainda não importado';
    case 'NA_FILA':
      return 'Na fila';
    case 'RODANDO':
      return l.total === null ? 'Importando: buscando os anúncios' : `Importando: ${n(l.lidos)} de ${plural(l.total, 'anúncio', 'anúncios')}`;
    case 'CONCLUIDA': {
      if (!l.terminadaEm) return 'Concluída';
      const hora = l.terminadaEm.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false });
      return `Concluída em ${formatarDiaMes(l.terminadaEm)} às ${hora}`;
    }
    case 'ERRO':
      return `Erro: ${l.mensagem ?? 'a importação falhou.'}`;
  }
}
