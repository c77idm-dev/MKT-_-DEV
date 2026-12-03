import type { TipoEvidencia } from './dominio';

/** Recusa do envio: `status` vira a resposta HTTP do tus; `definitivo` diz ao celular se adianta tentar de novo. */
export class ErroEnvio extends Error {
  readonly status: number;
  readonly definitivo: boolean;

  constructor(status: number, mensagem: string, definitivo = true) {
    super(mensagem);
    this.name = 'ErroEnvio';
    this.status = status;
    this.definitivo = definitivo;
  }
}

export type MetadadosEnvio = {
  idCliente: string;
  /** O dono da evidência: a devolução ou, na melhoria 3, a retirada do Full (`retiradaId`). Exatamente um dos dois. */
  devolucaoId: string | null;
  retiradaId?: string | null;
  /** Na retirada do Full, o item da retirada (foto opcional do item). */
  itemId: string | null;
  tipo: TipoEvidencia;
  tipoConteudo: string;
  nome: string;
};
