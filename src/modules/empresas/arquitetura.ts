import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Varredura do teste de arquitetura do escopo por empresa (contrato §3.3 e R6): acha os arquivos de produção que leem
 * devolução, retirada ou as tabelas filhas sem importar o escopo nem o controle de acesso. Só leitura de arquivos.
 */
const PADROES_DE_LEITURA: RegExp[] = [
  /\.from\(\s*(devolucoes|retiradasFull)\b/,
  /\b(inner|left|right|full)Join\(\s*(devolucoes|retiradasFull)\b/,
  /\.query\.(devolucoes|retiradasFull)\b/,
  // SQL escrito à mão
  /\b(from|join)\s+"?(devolucoes|retiradas_full)"?(\s|$|,|\))/i,
  // Tabelas filhas lidas sem passar pela devolução
  /\.from\(\s*(evidencias|itensDevolucao|eventosHistorico|mensagensDevolucao|conversas)\b/,
  /\b(inner|left|right|full)Join\(\s*(evidencias|itensDevolucao|mensagensDevolucao|conversas)\b/,
];

const PADRAO_DE_ESCOPO =
  /devolucaoNoEscopo|retiradaNoEscopo|sqlDevolucaoNoEscopo|sqlRetiradaNoEscopo|exigirAcessoDevolucao|exigirAcessoRetirada|exigirAcessoEvidencia|empresas\/(escopo|acesso)['"]/;

function arquivos(pasta: string, saida: string[]): string[] {
  for (const nome of readdirSync(pasta)) {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) {
      if (nome === 'node_modules') continue;
      arquivos(caminho, saida);
    } else if (/\.(ts|tsx)$/.test(nome) && !/\.(test|spec)\.(ts|tsx)$/.test(nome) && !nome.endsWith('.d.ts')) {
      saida.push(caminho);
    }
  }
  return saida;
}

/** Remove comentários para o texto de documentação não gerar falso positivo. */
function semComentarios(texto: string): string {
  return texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Caminhos (relativos à raiz, com "/") que leem as tabelas protegidas sem escopo nem acesso. Exclui src/db e src/modules/empresas. */
export function arquivosSemEscopo(raiz: string = process.cwd()): string[] {
  const achados: string[] = [];
  for (const arquivo of arquivos(join(raiz, 'src'), [])) {
    const rel = relative(raiz, arquivo).split('\\').join('/');
    if (rel.startsWith('src/db/') || rel.startsWith('src/modules/empresas/')) continue;
    const texto = semComentarios(readFileSync(arquivo, 'utf8'));
    if (!PADROES_DE_LEITURA.some((p) => p.test(texto))) continue;
    if (PADRAO_DE_ESCOPO.test(texto)) continue;
    achados.push(rel);
  }
  return achados.sort();
}
