import { PDFDocument, PDFString, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import { formatarDataHora } from '@/lib/formatar';
import { ROTULO_CANAL, ROTULO_DESTINO, ROTULO_MOTIVO } from '@/modules/devolucoes/dominio';
import { paraWinAnsi } from '@/modules/lotes/pdf';
import { textoCarimbo } from '@/modules/midia/carimbo';
import {
  DESCRICAO_EVIDENCIA,
  ROTULO_EVIDENCIA,
  ROTULO_SITUACAO_PROCESSAMENTO,
  type SituacaoProcessamento,
  type TipoEvidencia,
} from '@/modules/midia/dominio';
import {
  ehDossieV2,
  formatarDuracao,
  GRUPOS_FOTOS_PACOTE_V2,
  IMAGEM_REDUZIDA,
  LIMITE_BYTES_DOSSIE,
  leituraDoCodigo,
  MAX_FOTOS_DOSSIE,
  opcoesIniciais,
  ROTULO_LEITURA,
  type DadosDossie,
  type EvidenciaDossie,
  type OpcoesImagem,
  type UnidadeDossie,
} from './dominio';
import type { ImagemPdf } from './imagens';

/** Foto lida do armazenamento já reduzida, ou o motivo de não ter vindo (o PDF põe um aviso no lugar). */
export type ResultadoFoto = { ok: true; imagem: ImagemPdf } | { ok: false; motivo: string };
export type ResultadoQuadro = { imagem: ImagemPdf | null; duracaoSegundos: number | null; problema: string | null };

/**
 * De onde vêm as imagens (o armazenamento, em produção). Chamado uma imagem por vez, só para as evidências PRONTA.
 * `sinal`: o cancelamento do dossiê (o pedido foi embora ou passou do prazo); a leitura para e o erro sobe.
 */
export type MidiasDossie = {
  foto(e: EvidenciaDossie, opcoes: OpcoesImagem, sinal?: AbortSignal): Promise<ResultadoFoto>;
  quadroDoVideo(e: EvidenciaDossie, opcoes: OpcoesImagem, sinal?: AbortSignal): Promise<ResultadoQuadro>;
};

export type SecaoPdf = { titulo: string; pagina: number };
export type ResultadoPdf = { bytes: Uint8Array; tamanho: number; paginas: number; secoes: SecaoPdf[]; opcoes: OpcoesImagem; tentativas: number };

const SISTEMA = 'Gestão de Devoluções';
const A4: [number, number] = [595.28, 841.89];
const MARGEM = 40;
const LARGURA = A4[0] - 2 * MARGEM;
const TOPO = A4[1] - MARGEM;
/** O conteúdo para aqui; abaixo fica o rodapé. */
const BASE = 58;
const LARGURA_ROTULO = 160;
const PRETO = rgb(0.1, 0.1, 0.1);
const CINZA = rgb(0.33, 0.33, 0.33);
const LINHA = rgb(0.8, 0.8, 0.8);
const FUNDO_AVISO = rgb(0.95, 0.95, 0.95);
const VERDE = rgb(0.07, 0.35, 0.25);
const AZUL_LINK = rgb(0.04, 0.32, 0.72);
/** Só ASCII visível, sem parêntese nem barra invertida: a URI vai como string literal do PDF, sem escape. */
const URI_SEGURA = /^https?:\/\/[\x21-\x7e]+$/;
const linkAceito = (url: string) => URI_SEGURA.test(url) && !/[()\\]/.test(url);
const TEXTO_ASSISTIR = 'Assistir ao vídeo';

type Fontes = { normal: PDFFont; negrito: PDFFont };

/** Quebra em linhas que cabem na largura; "\n" separa parágrafos. Palavra maior que a linha é cortada. */
function quebrar(texto: string, fonte: PDFFont, tamanho: number, largura: number): string[] {
  const cabe = (t: string) => fonte.widthOfTextAtSize(t, tamanho) <= largura;
  const linhas: string[] = [];
  for (const paragrafo of paraWinAnsi(texto).split('\n')) {
    let atual = '';
    for (const palavra of paragrafo.split(/\s+/).filter(Boolean)) {
      const tentativa = atual ? `${atual} ${palavra}` : palavra;
      if (cabe(tentativa)) {
        atual = tentativa;
        continue;
      }
      if (atual) linhas.push(atual);
      let resto = palavra;
      while (!cabe(resto)) {
        let corte = resto.length - 1;
        while (corte > 1 && !cabe(resto.slice(0, corte))) corte -= 1;
        linhas.push(resto.slice(0, corte));
        resto = resto.slice(corte);
      }
      atual = resto;
    }
    linhas.push(atual);
  }
  return linhas;
}

/** Uma linha só: corta com "..." o que não cabe. */
function cortar(texto: string, fonte: PDFFont, tamanho: number, largura: number): string {
  const limpo = paraWinAnsi(texto).replace(/\s+/g, ' ');
  if (fonte.widthOfTextAtSize(limpo, tamanho) <= largura) return limpo;
  let fim = limpo.length;
  while (fim > 1 && fonte.widthOfTextAtSize(`${limpo.slice(0, fim)}...`, tamanho) > largura) fim -= 1;
  return `${limpo.slice(0, fim)}...`;
}

function avisoDaSituacao(situacao: SituacaoProcessamento): string {
  switch (situacao) {
    case 'RECEBIDA':
    case 'PROCESSANDO':
      return 'Ainda em processamento: o arquivo não ficou pronto a tempo deste PDF.';
    case 'FALHOU':
      return 'O processamento falhou: o arquivo não está disponível.';
    case 'APAGADA':
      return 'Arquivo apagado pelo prazo de guarda.';
    case 'PRONTA':
      return 'Arquivo não disponível.';
  }
}

/** `semFoto`: o aviso quando a foto não foi enviada (padrão: "<legenda> não enviada."). */
type Celula = { legenda: string; descricao: string | null; evidencia: EvidenciaDossie | null; semFoto?: string };

const ehPronta = (x: EvidenciaDossie) => x.situacao === 'PRONTA' && x.caminho !== null;
const doTipo = (d: DadosDossie, tipo: TipoEvidencia, itemId: string | null) => d.evidencias.find((x) => x.tipo === tipo && x.itemId === itemId) ?? null;
/** Fotos extras de uma unidade (as da avaria) ou do pacote (`itemId` null). */
const extrasDe = (d: DadosDossie, itemId: string | null) => d.evidencias.filter((x) => x.tipo === 'EXTRA' && x.itemId === itemId);

/** (extra, E34) A foto do pacote da devolução nova: a última do tipo (a refeita fica no lugar da antiga). */
const doPacoteV2 = (d: DadosDossie, tipo: TipoEvidencia) => d.evidencias.findLast((x) => x.tipo === tipo && x.itemId === null) ?? null;
/** (extra, E34) A foto do guardado (uma por devolução, tirada pelo Operador ao guardar no estoque). */
const doGuardado = (d: DadosDossie) => d.evidencias.findLast((x) => x.tipo === 'GUARDADO') ?? null;

/**
 * As fotos prontas do corpo do PDF, na ordem em que aparecem: o pacote (Fotos 1 e 2 e as extras), depois cada unidade.
 * (extra, E34) Na devolução nova: as 12 do pacote (Produto, Etiqueta, Código de barras), a do guardado e as extras do
 * pacote, depois as da avaria de cada unidade. A foto do chat nunca entra.
 */
function fotosDoCorpo(d: DadosDossie): EvidenciaDossie[] {
  if (ehDossieV2(d)) {
    const fotos = [...GRUPOS_FOTOS_PACOTE_V2.flatMap((g) => g.tipos.map((t) => doPacoteV2(d, t))), doGuardado(d), ...extrasDe(d, null)];
    for (const u of d.unidades) fotos.push(...extrasDe(d, u.id));
    return fotos.filter((x): x is EvidenciaDossie => x !== null && ehPronta(x));
  }
  const fotos = [doTipo(d, 'FOTO_1_ETIQUETA', null), doTipo(d, 'FOTO_2_EMBALAGEM', null), ...extrasDe(d, null)];
  for (const u of d.unidades) fotos.push(doTipo(d, 'FOTO_3_PRODUTO', u.id), doTipo(d, 'FOTO_4_CODIGO_SERIAL', u.id), ...extrasDe(d, u.id));
  return fotos.filter((x): x is EvidenciaDossie => x !== null && ehPronta(x));
}

/**
 * O que entra no corpo: as fotos dentro do teto, o cancelamento do dossiê e os links públicos das provas (E28: id da
 * evidência → URL; vazio quando o link público não é possível, e o PDF sai sem links).
 */
type Plano = { noPdf: Set<string>; fora: number; maxFotos: number; sinal?: AbortSignal; links: ReadonlyMap<string, string> };

/** Legenda (2 linhas) + caixa da foto + carimbo. */
const alturaDaLinha = (alturaCaixa: number) => 30 + alturaCaixa + 16;
const CAIXA_UNIDADE = 230;
const CAIXA_AVARIA = 200;
/** A foto sozinha na largura toda (Fotos 1 e 2; na E34, o código de barras e a do guardado). */
const CAIXA_INTEIRA = 270;

/** Escreve de cima para baixo, abrindo páginas novas quando o espaço acaba. */
class Escritor {
  readonly paginas: PDFPage[] = [];
  pagina!: PDFPage;
  y = TOPO;

  constructor(
    readonly doc: PDFDocument,
    readonly f: Fontes,
  ) {}

  novaPagina(): void {
    this.pagina = this.doc.addPage(A4);
    this.paginas.push(this.pagina);
    this.y = TOPO;
  }

  caber(altura: number): void {
    if (this.y - altura < BASE) this.novaPagina();
  }

  desenhar(texto: string, x: number, y: number, tamanho: number, fonte: PDFFont, cor: RGB = PRETO, pagina: PDFPage = this.pagina): void {
    pagina.drawText(paraWinAnsi(texto), { x, y, size: tamanho, font: fonte, color: cor });
  }

  escrever(texto: string, o: { tamanho?: number; fonte?: PDFFont; cor?: RGB; recuo?: number } = {}): void {
    const tamanho = o.tamanho ?? 10;
    const fonte = o.fonte ?? this.f.normal;
    const x = MARGEM + (o.recuo ?? 0);
    const entrelinha = tamanho * 1.4;
    for (const linha of quebrar(texto, fonte, tamanho, LARGURA - (o.recuo ?? 0))) {
      this.caber(entrelinha);
      this.desenhar(linha, x, this.y - tamanho, tamanho, fonte, o.cor);
      this.y -= entrelinha;
    }
  }

  titulo(texto: string): void {
    this.caber(44);
    this.desenhar(texto, MARGEM, this.y - 18, 18, this.f.negrito, VERDE);
    this.y -= 26;
    this.pagina.drawLine({ start: { x: MARGEM, y: this.y }, end: { x: MARGEM + LARGURA, y: this.y }, thickness: 1, color: LINHA });
    this.y -= 14;
  }

  /** `manterCom`: altura do que vem logo abaixo (a 1ª linha de fotos), para o subtítulo não ficar sozinho no pé da página. */
  subtitulo(texto: string, manterCom = 40): void {
    this.caber(28 + manterCom);
    this.y -= 6;
    this.desenhar(texto, MARGEM, this.y - 12, 12, this.f.negrito);
    this.y -= 22;
  }

  /** Rótulo à esquerda e valor à direita, linha a linha (um valor longo continua na página seguinte). */
  campo(rotulo: string, valor: string): void {
    const rotulos = quebrar(rotulo, this.f.negrito, 9, LARGURA_ROTULO - 10);
    const valores = quebrar(valor.trim() === '' ? '—' : valor, this.f.normal, 10, LARGURA - LARGURA_ROTULO);
    const n = Math.max(rotulos.length, valores.length);
    const entrelinha = 14;
    this.caber(Math.min(n, 3) * entrelinha);
    for (let i = 0; i < n; i++) {
      this.caber(entrelinha);
      if (rotulos[i]) this.desenhar(rotulos[i], MARGEM, this.y - 10, 9, this.f.negrito, CINZA);
      if (valores[i]) this.desenhar(valores[i], MARGEM + LARGURA_ROTULO, this.y - 10, 10, this.f.normal);
      this.y -= entrelinha;
    }
    this.y -= 3;
  }

  /** Caixa cinza com o texto dentro: avisos e destaques. */
  quadro(texto: string, o: { negrito?: boolean } = {}): void {
    const fonte = o.negrito ? this.f.negrito : this.f.normal;
    const linhas = quebrar(texto, fonte, 10.5, LARGURA - 24);
    const altura = linhas.length * 15 + 16;
    this.caber(altura + 6);
    this.pagina.drawRectangle({ x: MARGEM, y: this.y - altura, width: LARGURA, height: altura, color: FUNDO_AVISO, borderColor: LINHA, borderWidth: 0.75 });
    linhas.forEach((l, i) => this.desenhar(l, MARGEM + 12, this.y - 8 - 10.5 - i * 15, 10.5, fonte));
    this.y -= altura + 10;
  }

  /**
   * Área clicável (anotação Link com ação URI) que abre `url` no navegador (E28). Uma URI com caractere fora do ASCII
   * visível, parêntese ou barra invertida não entra: o PDF nunca sai quebrado por causa de um link.
   */
  link(x: number, y: number, largura: number, altura: number, url: string): void {
    if (!linkAceito(url)) return;
    const contexto = this.doc.context;
    const anotacao = contexto.register(
      contexto.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [x, y, x + largura, y + altura],
        Border: [0, 0, 0],
        A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
      }),
    );
    this.pagina.node.addAnnot(anotacao);
  }

  /** A imagem cabendo na caixa (sem distorcer), ou o aviso no lugar. A imagem entra no PDF já reduzida. */
  async caixa(x: number, topo: number, largura: number, altura: number, conteudo: { imagem: ImagemPdf } | { aviso: string }): Promise<void> {
    const temImagem = !('aviso' in conteudo);
    this.pagina.drawRectangle({
      x,
      y: topo - altura,
      width: largura,
      height: altura,
      borderColor: LINHA,
      borderWidth: 0.75,
      ...(temImagem ? {} : { color: FUNDO_AVISO }),
    });
    if (!('aviso' in conteudo)) {
      const imagem = await this.doc.embedJpg(conteudo.imagem.jpeg);
      const escala = Math.min((largura - 4) / imagem.width, (altura - 4) / imagem.height);
      const w = imagem.width * escala;
      const h = imagem.height * escala;
      this.pagina.drawImage(imagem, { x: x + (largura - w) / 2, y: topo - altura + (altura - h) / 2, width: w, height: h });
      return;
    }
    const linhas = quebrar(conteudo.aviso, this.f.normal, 9.5, largura - 24);
    const inicio = topo - altura / 2 + (linhas.length * 13) / 2 - 9.5;
    linhas.forEach((l, i) => {
      const w = this.f.normal.widthOfTextAtSize(l, 9.5);
      this.desenhar(l, x + (largura - w) / 2, inicio - i * 13, 9.5, this.f.normal, CINZA);
    });
  }
}

/** Monta o PDF uma vez, com as imagens no tamanho dado. */
async function montar(
  d: DadosDossie,
  midias: MidiasDossie,
  opcoes: OpcoesImagem,
  plano: Plano,
): Promise<Omit<ResultadoPdf, 'opcoes' | 'tentativas' | 'tamanho'>> {
  const { sinal } = plano;
  sinal?.throwIfAborted();
  const doc = await PDFDocument.create();
  doc.setTitle(`Dossiê de provas ${d.codigo}`);
  doc.setSubject('Provas da devolução: fotos e quadro do vídeo');
  // Sem autor (E28): nenhum nome de pessoa no PDF.
  doc.setCreator(SISTEMA);
  doc.setProducer(SISTEMA);
  doc.setLanguage('pt-BR');
  doc.setCreationDate(d.geradoEm);
  doc.setModificationDate(d.geradoEm);
  const f: Fontes = {
    normal: await doc.embedFont(StandardFonts.Helvetica),
    negrito: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  const e = new Escritor(doc, f);
  const secoes: SecaoPdf[] = [];
  const abrirSecao = (titulo: string) => {
    e.novaPagina();
    secoes.push({ titulo, pagina: e.paginas.length });
    e.titulo(titulo);
  };
  const ehML = d.canal === 'MERCADO_LIVRE';
  const v2 = ehDossieV2(d);
  const geradoEm = formatarDataHora(d.geradoEm);
  const video = d.evidencias.find((x) => x.tipo === 'VIDEO_PROVA') ?? null;
  const pronta = ehPronta;

  function carimboDe(x: EvidenciaDossie): string {
    return textoCarimbo({ quando: x.enviadoEm, codigo: d.codigo });
  }

  /** O link público da prova pronta (E28), quando ele entra no PDF (Escritor.link). */
  function linkDa(x: EvidenciaDossie | null): string | undefined {
    const url = x && pronta(x) ? plano.links.get(x.id) : undefined;
    return url && linkAceito(url) ? url : undefined;
  }

  async function conteudoDaCelula(c: Celula): Promise<{ imagem: ImagemPdf } | { aviso: string }> {
    if (!c.evidencia) return { aviso: c.semFoto ?? `${c.legenda} não enviada.` };
    if (!pronta(c.evidencia)) return { aviso: avisoDaSituacao(c.evidencia.situacao) };
    if (!plano.noPdf.has(c.evidencia.id)) {
      // Quem lê o PDF (o analista do ML) não tem login: com o link, a caixa abre a foto (E28).
      const onde = linkDa(c.evidencia) ? 'toque aqui para abrir' : 'veja no sistema';
      return { aviso: `Foto fora deste PDF (limite de ${plano.maxFotos} fotos): ${onde}.` };
    }
    sinal?.throwIfAborted();
    const r = await midias.foto(c.evidencia, opcoes, sinal);
    return r.ok ? { imagem: r.imagem } : { aviso: r.motivo };
  }

  /** Fotos em grade (1 ou 2 colunas). Uma foto por vez: lê, reduz e embute antes de pedir a próxima. */
  async function grade(celulas: Celula[], colunas: 1 | 2, alturaCaixa: number): Promise<void> {
    const vao = 12;
    const largura = (LARGURA - vao * (colunas - 1)) / colunas;
    const alturaLinha = alturaDaLinha(alturaCaixa);
    for (let i = 0; i < celulas.length; i += colunas) {
      e.caber(alturaLinha);
      const topo = e.y;
      for (let j = 0; j < colunas && i + j < celulas.length; j++) {
        const c = celulas[i + j];
        const x = MARGEM + j * (largura + vao);
        e.desenhar(cortar(c.legenda, f.negrito, 10.5, largura), x, topo - 10.5, 10.5, f.negrito);
        if (c.descricao) e.desenhar(cortar(c.descricao, f.normal, 8.5, largura), x, topo - 23, 8.5, f.normal, CINZA);
        await e.caixa(x, topo - 28, largura, alturaCaixa, await conteudoDaCelula(c));
        // A caixa inteira abre a foto guardada, em tamanho original (E28); também a que ficou fora do teto.
        const url = linkDa(c.evidencia);
        if (url) e.link(x, topo - 28 - alturaCaixa, largura, alturaCaixa, url);
        if (c.evidencia) {
          const legenda = pronta(c.evidencia)
            ? `Carimbo: ${carimboDe(c.evidencia)}`
            : `Enviada em ${formatarDataHora(c.evidencia.enviadoEm)} · ${ROTULO_SITUACAO_PROCESSAMENTO[c.evidencia.situacao]}`;
          e.desenhar(cortar(legenda, f.normal, 8, largura), x, topo - 28 - alturaCaixa - 11, 8, f.normal, CINZA);
        }
      }
      e.y -= alturaLinha + 8;
    }
  }

  // 1. Capa
  e.novaPagina();
  secoes.push({ titulo: 'Dossiê de provas', pagina: 1 });
  e.desenhar('Dossiê de provas', MARGEM, e.y - 26, 26, f.negrito, VERDE);
  e.y -= 38;
  e.desenhar(d.codigo, MARGEM, e.y - 20, 20, f.negrito);
  e.y -= 34;
  if (d.empresa) e.escrever(`Empresa: ${d.empresa}`, { tamanho: 11, fonte: f.negrito });
  e.escrever(`Gerado pelo sistema ${SISTEMA} em ${geradoEm}.`, { tamanho: 10, cor: CINZA });
  e.y -= 4;
  e.escrever(
    v2
      ? 'Provas da conferência desta devolução: as fotos do pacote (produto, etiqueta e código de barras), os dados de cada unidade e um quadro do Vídeo de Prova.'
      : 'Provas da conferência desta devolução: fotos do pacote e de cada unidade e um quadro do Vídeo de Prova.',
    { tamanho: 10 },
  );
  e.subtitulo('Dados da devolução');
  e.campo('Código da devolução', d.codigo);
  e.campo('Canal', d.canal ? ROTULO_CANAL[d.canal] : 'A identificar');
  e.campo(ehML ? 'Venda (pedido) no ML' : 'Número do pedido', d.pedidos.join(', '));
  if (ehML) {
    e.campo('Reclamação no ML', d.reclamacaoId ?? '—');
    if (d.devolucaoExternaId) e.campo('Devolução no ML', d.devolucaoExternaId);
    if (d.contaML) e.campo('Conta do ML', d.contaML);
  }
  e.campo('Código de rastreamento', d.rastreio ?? '—');
  e.campo('Transportadora', d.transportadora ?? '—');
  e.campo('Motivo do cliente', d.motivoCliente ?? '—');
  if (ehML) {
    const m = d.motivoReclamacaoML;
    e.campo('Motivo da reclamação no ML', m ? (m.texto ? `${m.texto} (${m.id})` : m.id) : '—');
  }
  e.campo('Chegada', d.recebidaEm ? formatarDataHora(d.recebidaEm) : 'Sem registro de chegada');
  e.campo('Início da conferência', d.conferenciaIniciadaEm ? formatarDataHora(d.conferenciaIniciadaEm) : '—');
  // (extra) Sem "Guardei" ainda (fluxo novo), o marco é o envio para análise.
  if (!d.conferidaEm && d.enviadaAnaliseEm) e.campo('Enviada para análise', formatarDataHora(d.enviadaAnaliseEm));
  else e.campo('Fim da conferência', d.conferidaEm ? formatarDataHora(d.conferidaEm) : '—');
  const ausentes = d.unidades.filter((u) => u.motivo === 'AUSENTE').length;
  e.campo('Unidades', `${d.unidades.length}${ausentes > 0 ? ` (${ausentes} não veio no pacote)` : ''}`);
  e.subtitulo('Conteúdo');
  const indice: { pagina: PDFPage; y: number; rotulo: string; secoes: string[] }[] = [];
  const reservar = (rotulo: string, nomes: string[]) => {
    e.caber(15);
    indice.push({ pagina: e.pagina, y: e.y - 10, rotulo, secoes: nomes });
    e.y -= 15;
  };
  reservar(v2 ? 'Pacote (produto, etiqueta e código de barras)' : 'Pacote (Fotos 1 e 2)', ['Pacote']);
  const titulosUnidades = d.unidades.map((u) => `Unidade ${u.unidade} de ${d.unidades.length}`);
  if (d.unidades.length > 0) reservar(d.unidades.length === 1 ? 'Unidade 1' : `Unidades 1 a ${d.unidades.length}`, titulosUnidades);
  reservar('Vídeo de Prova', ['Vídeo de Prova']);
  e.y -= 8;
  e.quadro('O Vídeo de Prova vai em arquivo separado: o Mercado Livre não aceita vídeo dentro do PDF.');
  if (plano.fora > 0) {
    const abremPeloLink = fotosDoCorpo(d)
      .filter((x) => !plano.noPdf.has(x.id))
      .every((x) => linkDa(x));
    const onde = abremPeloLink ? 'toque na caixa da foto para abrir' : 'veja no sistema';
    e.quadro(`${plano.fora === 1 ? '1 foto não entrou' : `${plano.fora} fotos não entraram`} neste PDF: ${onde}.`, { negrito: true });
  }

  // 2. Pacote
  abrirSecao('Pacote');
  if (v2) {
    await pacoteV2();
  } else {
    await grade(
      (['FOTO_1_ETIQUETA', 'FOTO_2_EMBALAGEM'] as const).map((tipo) => ({
        legenda: ROTULO_EVIDENCIA[tipo],
        descricao: DESCRICAO_EVIDENCIA[tipo],
        evidencia: doTipo(d, tipo, null),
      })),
      1,
      CAIXA_INTEIRA,
    );
  }
  // Fotos extras sem unidade (a recepção aceita; a tela atual só cria com unidade, mas a API e dados antigos têm).
  const extrasDoPacote = extrasDe(d, null);
  if (extrasDoPacote.length > 0) {
    e.subtitulo('Fotos extras do pacote', alturaDaLinha(CAIXA_AVARIA));
    await grade(
      extrasDoPacote.map((x, k) => ({ legenda: `Foto extra ${k + 1}`, descricao: null, evidencia: x })),
      2,
      CAIXA_AVARIA,
    );
  }

  // 3. Unidades
  for (const [i, u] of d.unidades.entries()) {
    abrirSecao(titulosUnidades[i]);
    await secaoDaUnidade(u);
  }

  /**
   * (extra, E34) As 12 fotos do pacote em grupos (Produto, Etiqueta, Código de barras), no mesmo bloco das Fotos 1 a 4,
   * e a foto do guardado quando houver. O Defeito é opcional: sem ele, o aviso diz isso.
   */
  async function pacoteV2(): Promise<void> {
    for (const g of GRUPOS_FOTOS_PACOTE_V2) {
      const sozinha = g.tipos.length === 1;
      const caixa = sozinha ? CAIXA_INTEIRA : CAIXA_UNIDADE;
      e.subtitulo(g.titulo, alturaDaLinha(caixa));
      await grade(
        g.tipos.map((tipo) => ({
          legenda: ROTULO_EVIDENCIA[tipo],
          descricao: DESCRICAO_EVIDENCIA[tipo],
          evidencia: doPacoteV2(d, tipo),
          semFoto: tipo === 'PROD_DEFEITO' ? 'Sem foto do defeito (opcional quando não há defeito).' : `${ROTULO_EVIDENCIA[tipo]}: foto não enviada.`,
        })),
        sozinha ? 1 : 2,
        caixa,
      );
    }
    const guardado = doGuardado(d);
    if (guardado) {
      e.subtitulo('Guardado', alturaDaLinha(CAIXA_INTEIRA));
      await grade([{ legenda: ROTULO_EVIDENCIA.GUARDADO, descricao: DESCRICAO_EVIDENCIA.GUARDADO, evidencia: guardado }], 1, CAIXA_INTEIRA);
    }
  }

  async function secaoDaUnidade(u: UnidadeDossie): Promise<void> {
    const ausente = u.motivo === 'AUSENTE' || u.status === 'AUSENTE';
    if (ausente) e.quadro('Não veio no pacote (ausente)', { negrito: true });
    e.campo('Produto esperado', `${u.sku} · ${u.descricao ?? 'SKU fora do cadastro de produtos'}`);
    e.campo('EAN esperado', u.eanEsperado ?? '—');
    if (!ausente) {
      const leitura = leituraDoCodigo(u);
      e.campo(
        u.codigoUsado === 'SKU' ? 'Lido pelo SKU' : u.codigoUsado === 'DESCONHECIDO' ? 'Código lido (não reconhecido)' : 'Código de barras lido',
        u.eanLido ? `${u.eanLido} · ${ROTULO_LEITURA[leitura]}` : `${ROTULO_LEITURA[leitura]} (produto confirmado sem leitura)`,
      );
      if (u.divergente && u.produtoRecebido) e.campo('Produto recebido', `${u.produtoRecebido.sku} · ${u.produtoRecebido.descricao}`);
      e.campo('Número de série (S/N)', u.serial ?? '—');
      e.campo('Lote', u.loteFabricacao ?? '—');
      e.campo('Validade', u.validade ?? '—');
    }
    e.campo(
      'Destino',
      u.destino ? `${ROTULO_DESTINO[u.destino]}${u.motivo && u.motivo !== 'AUSENTE' ? ` · ${ROTULO_MOTIVO[u.motivo]}` : ''}` : ausente ? 'Não veio no pacote (ausente)' : '—',
    );
    e.campo('Observação', u.observacao ?? '—');
    const f3 = doTipo(d, 'FOTO_3_PRODUTO', u.id);
    const f4 = doTipo(d, 'FOTO_4_CODIGO_SERIAL', u.id);
    // (extra, E34) A devolução nova não tem as Fotos 3 e 4 (as fotos são do pacote).
    if (!v2 && (!ausente || f3 || f4)) {
      e.subtitulo('Fotos da unidade', alturaDaLinha(CAIXA_UNIDADE));
      await grade(
        (['FOTO_3_PRODUTO', 'FOTO_4_CODIGO_SERIAL'] as const).map((tipo) => ({
          legenda: ROTULO_EVIDENCIA[tipo],
          descricao: DESCRICAO_EVIDENCIA[tipo],
          evidencia: tipo === 'FOTO_3_PRODUTO' ? f3 : f4,
        })),
        2,
        CAIXA_UNIDADE,
      );
    }
    const avarias = extrasDe(d, u.id);
    if (avarias.length > 0) {
      e.subtitulo('Fotos da avaria', alturaDaLinha(CAIXA_AVARIA));
      await grade(
        avarias.map((x, k) => ({ legenda: `Foto da avaria ${k + 1}`, descricao: null, evidencia: x })),
        2,
        CAIXA_AVARIA,
      );
    }
  }

  // 4. Vídeo de Prova
  abrirSecao('Vídeo de Prova');
  if (!video) {
    e.quadro('Esta devolução não tem Vídeo de Prova.');
  } else {
    let conteudo: { imagem: ImagemPdf } | { aviso: string } = { aviso: avisoDaSituacao(video.situacao) };
    let duracao: number | null = null;
    if (pronta(video)) {
      sinal?.throwIfAborted();
      const q = await midias.quadroDoVideo(video, opcoes, sinal);
      duracao = q.duracaoSegundos;
      conteudo = q.imagem ? { imagem: q.imagem } : { aviso: q.problema ?? 'Quadro do vídeo indisponível.' };
    }
    // O quadro e o "Assistir ao vídeo" abrem a página que toca o vídeo no navegador (E28), mesmo sem o quadro.
    const url = linkDa(video);
    e.escrever('Um quadro do vídeo:', { tamanho: 9, cor: CINZA });
    e.caber(url ? 330 : 300);
    await e.caixa(MARGEM, e.y, LARGURA, 290, conteudo);
    if (url) e.link(MARGEM, e.y - 290, LARGURA, 290, url);
    e.y -= 302;
    if (url) {
      const tamanho = 12;
      const largura = f.negrito.widthOfTextAtSize(paraWinAnsi(TEXTO_ASSISTIR), tamanho);
      const base = e.y - tamanho;
      e.desenhar(TEXTO_ASSISTIR, MARGEM, base, tamanho, f.negrito, AZUL_LINK);
      e.pagina.drawLine({ start: { x: MARGEM, y: base - 2 }, end: { x: MARGEM + largura, y: base - 2 }, thickness: 0.75, color: AZUL_LINK });
      // Área de toque um pouco maior que o texto (o dedo no celular).
      e.link(MARGEM - 4, base - 8, largura + 8, tamanho + 14, url);
      e.y -= tamanho + 16;
    }
    e.campo('Data da gravação', `${formatarDataHora(video.enviadoEm)} (hora em que o servidor recebeu)`);
    e.campo('Duração', duracao !== null ? formatarDuracao(duracao) : '—');
    e.campo('Situação', ROTULO_SITUACAO_PROCESSAMENTO[video.situacao]);
  }
  e.y -= 4;
  e.quadro('O vídeo vai em arquivo separado.\nO Mercado Livre não aceita vídeo dentro do PDF: anexe o arquivo do vídeo na resposta, junto com este dossiê.', {
    negrito: true,
  });

  // Índice da capa (agora que as páginas existem) e rodapé em todas.
  for (const item of indice) {
    const paginas = item.secoes.map((s) => secoes.find((x) => x.titulo === s)?.pagina).filter((p): p is number => p !== undefined);
    if (paginas.length === 0) continue;
    const ate = Math.max(...paginas);
    const de = Math.min(...paginas);
    const ref = de === ate ? `página ${de}` : `páginas ${de} a ${ate}`;
    e.desenhar(item.rotulo, MARGEM + 8, item.y, 10.5, f.normal, PRETO, item.pagina);
    e.desenhar(ref, MARGEM + LARGURA - f.normal.widthOfTextAtSize(paraWinAnsi(ref), 10.5), item.y, 10.5, f.normal, PRETO, item.pagina);
  }
  const total = e.paginas.length;
  const rodape = `${d.codigo} · Dossiê de provas · gerado em ${geradoEm}`;
  e.paginas.forEach((p, i) => {
    const numero = `Página ${i + 1} de ${total}`;
    const larguraNumero = f.normal.widthOfTextAtSize(numero, 7.5);
    p.drawLine({ start: { x: MARGEM, y: 40 }, end: { x: MARGEM + LARGURA, y: 40 }, thickness: 0.5, color: LINHA });
    e.desenhar(cortar(rodape, f.normal, 7.5, LARGURA - larguraNumero - 16), MARGEM, 28, 7.5, f.normal, CINZA, p);
    e.desenhar(numero, MARGEM + LARGURA - larguraNumero, 28, 7.5, f.normal, CINZA, p);
  });

  const bytes = await doc.save();
  return { bytes, paginas: total, secoes };
}

/**
 * O dossiê em PDF (extra; enxuto pela E28: sem histórico, sem integridade dos arquivos, sem a foto do anúncio e sem
 * nomes de pessoas). Cada foto da conferência e o quadro do vídeo viram link para o arquivo guardado (`links`, E28),
 * e o vídeo ganha o link visível "Assistir ao vídeo". Imagens a 1280 px e qualidade 70; se o PDF passar de 8 MB, refaz uma vez a 1024 px e 60 (o ML
 * recusa anexos grandes). Quando a estimativa (fotos × ~170 KB) já passa do limite, começa direto em 1024/60.
 * Até MAX_FOTOS_DOSSIE fotos no corpo; as de cima viram aviso. Mídia que falta ou não ficou pronta vira um aviso,
 * nunca um erro; o cancelamento (`sinal`: o pedido foi embora ou o dossiê passou do prazo) para entre uma foto e outra.
 */
export async function gerarPdfDossie(
  d: DadosDossie,
  midias: MidiasDossie,
  config: { limiteBytes?: number; maxFotos?: number; sinal?: AbortSignal; links?: ReadonlyMap<string, string> } = {},
): Promise<ResultadoPdf> {
  const limite = config.limiteBytes ?? LIMITE_BYTES_DOSSIE;
  const maxFotos = config.maxFotos ?? MAX_FOTOS_DOSSIE;
  const prontas = fotosDoCorpo(d);
  const noPdf = new Set(prontas.slice(0, maxFotos).map((x) => x.id));
  const plano: Plano = { noPdf, fora: prontas.length - noPdf.size, maxFotos, sinal: config.sinal, links: config.links ?? new Map() };
  const comQuadro = d.evidencias.some((x) => x.tipo === 'VIDEO_PROVA' && ehPronta(x));
  const inicial = opcoesIniciais(noPdf.size + (comQuadro ? 1 : 0), limite);

  let primeira: Awaited<ReturnType<typeof montar>> | null = await montar(d, midias, inicial, plano);
  const tamanho = primeira.bytes.length;
  if (tamanho <= limite || inicial === IMAGEM_REDUZIDA) return { ...primeira, tamanho, opcoes: inicial, tentativas: 1 };
  // Solta a 1ª montagem (acima de 8 MB) antes de montar a 2ª: o web tem 512 MB.
  primeira = null;
  const segunda = await montar(d, midias, IMAGEM_REDUZIDA, plano);
  return { ...segunda, tamanho: segunda.bytes.length, opcoes: IMAGEM_REDUZIDA, tentativas: 2 };
}
