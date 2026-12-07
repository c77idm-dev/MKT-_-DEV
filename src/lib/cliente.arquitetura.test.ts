import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * (extra, integração da E35) Teste de arquitetura: um componente do navegador ('use client') não importa valor de um módulo
 * do servidor (que importa o banco, o schema ou o drizzle). O import puxa o banco, o schema e o zod para o pacote do
 * navegador; o zod testa `Function("")` e a CSP de produção (sem 'unsafe-eval') registra uma violação (seguranca.spec).
 * Tipos podem: `import type` some no build.
 */
const RAIZ = resolve(__dirname, '../..');
const SRC = join(RAIZ, 'src');
const DO_SERVIDOR = /^(drizzle-orm(\/.*)?|postgres|server-only|@\/db(\/(client|schema|index))?)$/;

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return arquivos(caminho);
    return /\.tsx?$/.test(nome) && !/\.test\.tsx?$/.test(nome) ? [caminho] : [];
  });
}

/** Os módulos importados com valor (fora `import type` e `import { type A }` só de tipos). */
function importsDeValor(fonte: string): string[] {
  const achados: string[] = [];
  for (const m of fonte.matchAll(/(?:^|\n)\s*(import|export)\s+([^;]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
    const clausula = m[2].trim();
    if (clausula.startsWith('type ')) continue;
    const chaves = clausula.match(/^\{([\s\S]*)\}$/);
    if (chaves && chaves[1].split(',').map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith('type '))) continue;
    achados.push(m[3]);
  }
  for (const m of fonte.matchAll(/(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g)) achados.push(m[1]);
  return achados;
}

function resolverModulo(de: string, alvo: string): string | null {
  const base = alvo.startsWith('@/') ? join(SRC, alvo.slice(2)) : alvo.startsWith('.') ? resolve(dirname(de), alvo) : null;
  if (!base) return null;
  for (const c of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) if (existsSync(c)) return c;
  return null;
}

function componentesQueImportamServidor(): string[] {
  const achados: string[] = [];
  for (const arquivo of arquivos(SRC)) {
    const fonte = readFileSync(arquivo, 'utf8');
    if (!/^\s*['"]use client['"]/.test(fonte)) continue;
    for (const alvo of importsDeValor(fonte)) {
      if (DO_SERVIDOR.test(alvo)) {
        achados.push(`${relative(RAIZ, arquivo).replaceAll('\\', '/')} -> ${alvo}`);
        continue;
      }
      const modulo = resolverModulo(arquivo, alvo);
      if (!modulo) continue;
      const doModulo = readFileSync(modulo, 'utf8');
      if (/^\s*['"]use (client|server)['"]/.test(doModulo)) continue; // outro componente do navegador ou ação do servidor
      const servidor = importsDeValor(doModulo).filter((i) => DO_SERVIDOR.test(i));
      if (servidor.length > 0) achados.push(`${relative(RAIZ, arquivo).replaceAll('\\', '/')} -> ${alvo} (${servidor.join(', ')})`);
    }
  }
  return achados;
}

describe('componentes do navegador: arquitetura', () => {
  it('nenhum componente "use client" importa valor de módulo que importa o banco, o schema ou o drizzle', () => {
    const achados = componentesQueImportamServidor();
    expect(achados, `Leve o valor para um módulo sem banco (ou importe só o tipo):\n${achados.join('\n')}`).toEqual([]);
  });

  it('o detector separa import de tipo e de valor (guarda contra um teste que nunca falha)', () => {
    expect(importsDeValor("import type { A } from '@/x';\nimport { type B, type C } from '@/y';")).toEqual([]);
    expect(importsDeValor("import { f, type B } from '@/modules/bancada/fila';")).toEqual(['@/modules/bancada/fila']);
    expect(importsDeValor("import {\n  a,\n  b,\n} from 'drizzle-orm';")).toEqual(['drizzle-orm']);
  });
});
