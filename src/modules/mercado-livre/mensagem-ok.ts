const MENSAGEM_OK: Record<string, string> = {
  conectada: 'Conta do Mercado Livre conectada.',
  conectada_direta: 'Conta ligada direto no Mercado Livre. A primeira leitura já foi pedida.',
  desconectada: 'Conta do Mercado Livre desconectada.',
  voltou_bitbrain: 'A conta voltou a ser lida pelo Bitbrain.',
};

/** Texto do ?ok= da tela do ML. Só chaves próprias: "constructor" ou "__proto__" não podem virar prop de componente de cliente. */
export function mensagemOkConexao(chave: string): string | null {
  return Object.hasOwn(MENSAGEM_OK, chave) ? MENSAGEM_OK[chave] : null;
}

/** (extra) O Gestor entrou no ML com outra conta que não a pedida. */
export function mensagemContaErrada(nomeConta: string, vendedor: string): string {
  return `Você entrou no Mercado Livre com outra conta (vendedor ${vendedor}). Para ligar a ${nomeConta}, saia do Mercado Livre neste navegador, entre com a conta dela e tente de novo.`;
}
