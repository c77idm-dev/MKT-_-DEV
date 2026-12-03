import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * O migrator do drizzle só roda uma migração cujo `when` (folderMillis) seja maior que o da última aplicada: uma migração
 * com `when` menor que a anterior seria PULADA em silêncio (revisão E34, C1). Estes testes guardam a ordem.
 */
type Entrada = { idx: number; when: number; tag: string };
const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: Entrada[] };

describe('journal do drizzle', () => {
  it('idx sequencial e tags NNNN_ na mesma ordem', () => {
    journal.entries.forEach((e, i) => {
      expect(e.idx).toBe(i);
      expect(e.tag.startsWith(String(i).padStart(4, '0') + '_')).toBe(true);
    });
  });

  it('`when` estritamente crescente na ordem dos arquivos', () => {
    for (let i = 1; i < journal.entries.length; i++) {
      expect(journal.entries[i].when, `${journal.entries[i].tag} precisa ter when maior que ${journal.entries[i - 1].tag}`).toBeGreaterThan(
        journal.entries[i - 1].when,
      );
    }
  });

  it('um .sql e um snapshot por entrada, e nenhum .sql fora do journal', () => {
    const tags = journal.entries.map((e) => e.tag);
    for (const tag of tags) {
      expect(existsSync(`drizzle/${tag}.sql`), `falta drizzle/${tag}.sql`).toBe(true);
      expect(existsSync(`drizzle/meta/${tag.slice(0, 4)}_snapshot.json`), `falta o snapshot de ${tag}`).toBe(true);
    }
    const arquivos = readdirSync('drizzle')
      .filter((f) => f.endsWith('.sql'))
      .map((f) => f.replace(/\.sql$/, ''));
    expect(arquivos.sort()).toEqual([...tags].sort());
  });

  it('a migração de empresa obrigatória (NOT NULL) é a última e fica fora do journal até o E34.1', () => {
    expect(journal.entries.some((e) => e.tag.includes('empresa_obrigatoria'))).toBe(false);
    expect(existsSync('scripts/e34/0028_empresa_obrigatoria.sql')).toBe(true);
    expect(journal.entries.at(-1)!.idx).toBeLessThan(28);
  });
});
