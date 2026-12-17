/**
 * PDF do documento "Recibo + Contrato" (pdf-lib, A4).
 * - Recibo: cabeçalho da agência e título "RECIBO - VENDA Nº" em toda página; um quadro por produto;
 *   formas de pagamento do cliente; totais; local e data; assinaturas.
 * - Contrato: quadro VENDA Nº / CONTRATADA / CONTRATANTE em toda página; cláusulas; local e data; assinaturas.
 * - Paginação separada ("Recibo - Página X de Y" / "Contrato - Página X de Y") e rodapé cruzado.
 * - Linha de tabela nunca é cortada entre páginas: se não cabe, vai inteira para a próxima (com o cabeçalho da tabela).
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { formatBRL } from "@/lib/money";
import { agencyHeaderLines, contractFooter, productTitle, receiptFooter, type ContractDoc, type DocProduct } from "@/lib/contract-doc";

const W = 595.28;
const H = 841.89;
const M = 34; // margem
const CW = W - 2 * M; // largura útil
const FOOT = 46; // reservado para o rodapé
const INK = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.4, 0.43, 0.5);
const LINE = rgb(0.62, 0.65, 0.7);
const FILL = rgb(0.9, 0.91, 0.93);
const PAD = 3;

/** As fontes padrão do PDF só têm o alfabeto latino: troca o que não couber. */
export function latin(text: string) {
  return text
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2022\u25CF\u25AA]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u2192/g, "->")
    .replace(/[\u00A0\u2007\u202F]/g, " ")
    .replace(/\t/g, "    ")
    .replace(/\r/g, "")
    .replace(/[^\n\x20-\x7E\u00A1-\u00FF]/g, "?");
}

export function wrapText(line: string, font: PDFFont, size: number, max: number) {
  if (!line.trim()) return [""];
  const out: string[] = [];
  let cur = "";
  for (const word of line.split(/(\s+)/)) {
    const next = cur + word;
    if (font.widthOfTextAtSize(next, size) <= max) {
      cur = next;
      continue;
    }
    if (cur.trim()) out.push(cur.trimEnd());
    cur = word.trimStart();
    while (font.widthOfTextAtSize(cur, size) > max) {
      let i = cur.length - 1;
      while (i > 1 && font.widthOfTextAtSize(cur.slice(0, i), size) > max) i--;
      out.push(cur.slice(0, i));
      cur = cur.slice(i);
    }
  }
  if (cur.trim()) out.push(cur.trimEnd());
  return out.length ? out : [""];
}

type Part = { text: string; bold?: boolean; size?: number; color?: ReturnType<typeof rgb> };
type Cell = { parts: Part[] | string; w: number; align?: "left" | "right" | "center"; bold?: boolean; fill?: boolean; size?: number };
type Section = "recibo" | "contrato";

const money = (c: number) => formatBRL(c);

class Writer {
  pages: { page: PDFPage; section: Section }[] = [];
  page!: PDFPage;
  y = 0;
  section: Section = "recibo";
  constructor(
    readonly pdf: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    readonly doc: ContractDoc,
    readonly logo: PDFImage | null,
  ) {}

  newPage() {
    this.page = this.pdf.addPage([W, H]);
    this.pages.push({ page: this.page, section: this.section });
    this.y = H - M;
    if (this.section === "recibo") this.receiptHeader();
    else this.contractHeader();
  }

  /** Garante altura h na página atual; senão abre outra. Devolve true se abriu página nova. */
  ensure(h: number) {
    if (this.y - h < M + FOOT) {
      this.newPage();
      return true;
    }
    return false;
  }

  text(t: string, x: number, y: number, size: number, f: PDFFont = this.font, color = INK) {
    const s = latin(t);
    if (s) this.page.drawText(s, { x, y, size, font: f, color });
  }

  /** Parágrafo com quebra de linha; quebra de página entre linhas. */
  paragraph(t: string, opts: { size?: number; bold?: boolean; indent?: number; gap?: number; color?: ReturnType<typeof rgb> } = {}) {
    const size = opts.size ?? 9;
    const f = opts.bold ? this.bold : this.font;
    const lead = size * 1.32;
    const x = M + (opts.indent ?? 0);
    for (const raw of latin(t).split("\n")) {
      for (const l of wrapText(raw, f, size, CW - (opts.indent ?? 0))) {
        this.ensure(lead);
        this.y -= lead;
        if (l) this.text(l, x, this.y + 2, size, f, opts.color ?? INK);
      }
    }
    this.y -= opts.gap ?? 0;
  }

  private cellLines(c: Cell, width: number) {
    const parts: Part[] = typeof c.parts === "string" ? [{ text: c.parts, bold: c.bold, size: c.size }] : c.parts;
    const lines: { text: string; font: PDFFont; size: number; color: ReturnType<typeof rgb> }[] = [];
    for (const p of parts) {
      const size = p.size ?? c.size ?? 8;
      const f = (p.bold ?? c.bold) ? this.bold : this.font;
      for (const raw of latin(p.text ?? "").split("\n")) for (const l of wrapText(raw, f, size, width - 2 * PAD)) lines.push({ text: l, font: f, size, color: p.color ?? INK });
    }
    return lines;
  }

  rowHeight(cells: Cell[]) {
    let h = 0;
    for (const c of cells) {
      const lines = this.cellLines(c, c.w * CW);
      h = Math.max(h, lines.reduce((a, l) => a + l.size * 1.25, 0));
    }
    return h + 2 * PAD;
  }

  /** Linha de tabela (borda em cada célula). Nunca é cortada: se não cabe, vai inteira para a próxima página. */
  row(cells: Cell[], opts: { onNewPage?: () => void } = {}) {
    const h = this.rowHeight(cells);
    if (this.ensure(h)) opts.onNewPage?.();
    let x = M;
    const top = this.y;
    for (const c of cells) {
      const w = c.w * CW;
      if (c.fill) this.page.drawRectangle({ x, y: top - h, width: w, height: h, color: FILL });
      this.page.drawRectangle({ x, y: top - h, width: w, height: h, borderColor: LINE, borderWidth: 0.5 });
      let ly = top - PAD;
      for (const l of this.cellLines(c, w)) {
        ly -= l.size * 1.25;
        const tw = l.font.widthOfTextAtSize(l.text, l.size);
        const tx = c.align === "right" ? x + w - PAD - tw : c.align === "center" ? x + (w - tw) / 2 : x + PAD;
        if (l.text) this.page.drawText(l.text, { x: tx, y: ly + l.size * 0.25, size: l.size, font: l.font, color: l.color });
      }
      x += w;
    }
    this.y = top - h;
  }

  /** Tabela com cabeçalho repetido quando muda de página. */
  table(header: Cell[], rows: Cell[][]) {
    const drawHeader = () => this.row(header);
    // cabeçalho + primeira linha juntos (cabeçalho nunca fica sozinho no pé da página)
    this.ensure(this.rowHeight(header) + (rows[0] ? this.rowHeight(rows[0]) : 0));
    drawHeader();
    for (const r of rows) this.row(r, { onNewPage: drawHeader });
  }

  gap(h: number) {
    this.y -= h;
  }

  // ------------------------- cabeçalhos -------------------------

  receiptHeader() {
    const a = this.doc.agency;
    const lines = agencyHeaderLines(a);
    let x = M;
    const top = this.y;
    if (this.logo) {
      const s = Math.min(64 / this.logo.width, 52 / this.logo.height);
      const w = this.logo.width * s;
      const h = this.logo.height * s;
      this.page.drawImage(this.logo, { x: M, y: top - h, width: w, height: h });
      x = M + w + 12;
    }
    let y = top - 13;
    this.text(lines[0] ?? a.legalName, x, y, 13, this.bold);
    for (const l of lines.slice(1))
      for (const w of wrapText(latin(l), this.font, 7.5, W - M - x)) {
        y -= 10;
        this.text(w, x, y, 7.5, this.font, INK);
      }
    this.y = Math.min(y - 8, top - 58);
    const title = `RECIBO - VENDA Nº ${this.doc.number} - ${this.doc.saleDate}`;
    this.page.drawRectangle({ x: M, y: this.y - 16, width: CW, height: 16, color: FILL, borderColor: LINE, borderWidth: 0.5 });
    const tw = this.bold.widthOfTextAtSize(latin(title), 10);
    this.text(title, M + (CW - tw) / 2, this.y - 12, 10, this.bold);
    this.y -= 24;
  }

  contractHeader() {
    const d = this.doc;
    const lines: [string, string][] = [
      ["VENDA Nº: ", d.number],
      ["CONTRATADA: ", d.agency.legalName],
      ["CNPJ: ", d.agency.document || "-"],
      ["CONTRATANTE: ", d.payer.name],
      [`${d.payer.documentLabel || "CPF/CNPJ"}: `, d.payer.document || "-"],
    ];
    const h = lines.length * 12 + 10;
    this.page.drawRectangle({ x: M, y: this.y - h, width: CW, height: h, borderColor: LINE, borderWidth: 0.6 });
    let y = this.y - 14;
    for (const [k, v] of lines) {
      this.text(k, M + 8, y, 9, this.bold);
      this.text(v, M + 8 + this.bold.widthOfTextAtSize(latin(k), 9), y, 9, this.bold);
      y -= 12;
    }
    this.y -= h + 12;
  }
}

// ------------------------- blocos do recibo -------------------------

const c = (parts: Cell["parts"], w: number, extra: Partial<Cell> = {}): Cell => ({ parts, w, ...extra });
const hd = (t: string, w: number, extra: Partial<Cell> = {}): Cell => ({ parts: t, w, bold: true, fill: true, size: 7.5, ...extra });

function payerBlock(wr: Writer) {
  const p = wr.doc.payer;
  const L = (t: string) => hd(t, 0.13, { fill: true });
  wr.row([L("Pagante:"), c([{ text: p.name, bold: true }], 0.87)]);
  wr.row([L("Endereço:"), c(p.address || "-", 0.45), L("CEP:"), c(p.zipCode || "-", 0.29)]);
  wr.row([L("Bairro:"), c(p.district || "-", 0.32), L("Cidade/UF:"), c(`${p.city || "-"}${p.state ? ` / ${p.state}` : ""}`, 0.42)]);
  wr.row([L(`${p.documentLabel || "CPF/CNPJ"}:`), c(p.document || "-", 0.32), L("RG:"), c(p.rg || "-", 0.42)]);
  wr.row([L("E-mail:"), c(p.email || "-", 0.32), L("Telefones:"), c(p.phones || "-", 0.42)]);
}

function productBlock(wr: Writer, p: DocProduct) {
  const title = `${productTitle(p)}${p.saleCode ? ` (venda ${p.saleCode})` : ""}`;
  const air = p.type === "AEREO";
  const ins = p.type === "SEGURO";
  const period = [p.startDate, p.endDate].filter(Boolean).join(" a ");
  // quadro de identificação do produto
  const heads: [string, string][] = air
    ? [
        ["Cia aérea", p.supplier],
        ["Localizador", p.locator],
        ["Período", period],
      ]
    : ins
      ? [
          ["Fornecedor", p.supplier],
          ["Data início", p.startDate],
          ["Data fim", p.endDate],
          ["Documento", p.locator],
        ]
      : [
          ["Fornecedor", p.supplier],
          ["Data início", p.startDate],
          ["Data fim", p.endDate],
          ["Localizador", p.locator],
        ];
  const rest = 0.66 / heads.length;
  const header = [c([{ text: title, bold: true, size: 10 }], 0.34, { fill: true }), ...heads.map(([k]) => hd(k, rest, { align: "center" }))];
  const values = [c("", 0.34), ...heads.map(([, v]) => c(v || "-", rest, { align: "center" }))];
  wr.ensure(wr.rowHeight(header) + wr.rowHeight(values) + 30);
  wr.row(header);
  wr.row(values);
  if (air && p.flights.length)
    wr.table(
      [hd("Voo", 0.12), hd("Origem", 0.13, { align: "center" }), hd("Destino", 0.13, { align: "center" }), hd("Saída", 0.31, { align: "center" }), hd("Chegada", 0.31, { align: "center" })],
      p.flights.map((f) => [c(f.flight, 0.12), c(f.origin, 0.13, { align: "center" }), c(f.destination, 0.13, { align: "center" }), c(f.departure || "-", 0.31, { align: "center" }), c(f.arrival || "-", 0.31, { align: "center" })]),
    );
  if (p.description) {
    wr.gap(2);
    wr.paragraph(`${air ? "Descrição" : ins ? "Plano / serviços inclusos" : "Serviços inclusos"}:`, { size: 8, bold: true });
    wr.paragraph(p.description, { size: 8 });
    wr.gap(3);
  }
  wr.table(
    [hd("Passageiro", 0.6), hd("Documento", 0.4)],
    p.passengers.map((x) => [c(x.name, 0.6), c(x.document || "-", 0.4)]),
  );
  wr.table(
    [hd("Valor", 0.25, { align: "right" }), hd("Abatimentos", 0.25, { align: "right" }), hd("Taxas", 0.25, { align: "right" }), hd("Total", 0.25, { align: "right" })],
    [[c(money(p.valueCents), 0.25, { align: "right" }), c(money(p.discountCents), 0.25, { align: "right" }), c(money(p.feesCents), 0.25, { align: "right" }), c([{ text: money(p.totalCents), bold: true }], 0.25, { align: "right" })]],
  );
  wr.gap(10);
}

function paymentsBlock(wr: Writer) {
  const d = wr.doc;
  wr.table(
    [hd("Formas de pagamento", 0.78), hd("Valor", 0.22, { align: "right" })],
    d.payments.map((p) => [
      c(
        [
          { text: p.label, bold: true },
          ...(p.detail ? [{ text: p.detail, size: 7, color: MUTED }] : []),
        ],
        0.78,
      ),
      c(money(p.amountCents), 0.22, { align: "right" }),
    ]),
  );
  wr.gap(8);
  const t = d.totals;
  const lines: [string, string, boolean][] = [
    ["Produtos:", money(t.productsCents), false],
    ["Abatimentos:", money(t.discountCents), false],
    ["Taxas:", money(t.feesCents), false],
    ["Total:", money(t.totalCents), true],
  ];
  wr.ensure(lines.length * 13 + 4);
  for (const [k, v, b] of lines) {
    wr.gap(13);
    const f = b ? wr.bold : wr.font;
    const size = b ? 10 : 9;
    wr.text(v, M + CW - f.widthOfTextAtSize(latin(v), size), wr.y, size, f);
    wr.text(k, M + CW - 120 - wr.bold.widthOfTextAtSize(latin(k), size), wr.y, size, wr.bold);
  }
}

function signatures(wr: Writer, payerRole: string) {
  const d = wr.doc;
  wr.ensure(86);
  wr.gap(22);
  const pd = latin(d.placeDate);
  wr.text(pd, M + (CW - wr.font.widthOfTextAtSize(pd, 9)) / 2, wr.y, 9);
  wr.gap(40);
  const colW = CW / 2 - 20;
  const cols: [number, string, string][] = [
    [M, d.agency.signer || d.agency.legalName, "CONTRATADA"],
    [M + CW / 2 + 20, d.payer.name, payerRole],
  ];
  for (const [x, name, role] of cols) {
    wr.page.drawLine({ start: { x, y: wr.y }, end: { x: x + colW, y: wr.y }, thickness: 0.6, color: INK });
    const lines = wrapText(latin(name), wr.bold, 8, colW);
    let y = wr.y - 10;
    for (const l of lines) {
      wr.text(l, x + (colW - wr.bold.widthOfTextAtSize(l, 8)) / 2, y, 8, wr.bold);
      y -= 9;
    }
    wr.text(role, x + (colW - wr.font.widthOfTextAtSize(role, 7)) / 2, y, 7, wr.font, MUTED);
  }
  wr.gap(40);
}

function footers(wr: Writer) {
  const d = wr.doc;
  for (const section of ["recibo", "contrato"] as const) {
    const pages = wr.pages.filter((p) => p.section === section);
    pages.forEach(({ page }, i) => {
      const left = latin(section === "recibo" ? receiptFooter(d.number) : contractFooter(d.number));
      const right = latin(`${section === "recibo" ? "Recibo" : "Contrato"} - Página ${i + 1} de ${pages.length}`);
      page.drawLine({ start: { x: M, y: M + 20 }, end: { x: W - M, y: M + 20 }, thickness: 0.4, color: LINE });
      page.drawText(left, { x: M, y: M + 8, size: 7.5, font: wr.font, color: MUTED });
      page.drawText(right, { x: W - M - wr.bold.widthOfTextAtSize(right, 7.5), y: M + 8, size: 7.5, font: wr.bold, color: INK });
    });
  }
}

/** Gera o PDF do Recibo + Contrato. `logo`: bytes PNG/JPG da logo da agência (opcional). */
export async function contractDocPdf(d: ContractDoc, opts: { title: string; logo?: Buffer | null }) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(opts.title);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | null = null;
  if (opts.logo?.length) {
    try {
      if (opts.logo[0] === 0x89) logo = await pdf.embedPng(opts.logo);
      else if (opts.logo[0] === 0xff && opts.logo[1] === 0xd8) logo = await pdf.embedJpg(opts.logo);
    } catch {
      logo = null; // logo em formato não suportado (ex.: WEBP): segue sem
    }
  }
  const wr = new Writer(pdf, font, bold, d, logo);

  // ---------------- RECIBO ----------------
  wr.section = "recibo";
  wr.newPage();
  payerBlock(wr);
  wr.gap(8);
  wr.paragraph(d.declaration, { size: 8.5, gap: 10 });
  for (const p of d.products) productBlock(wr, p);
  paymentsBlock(wr);
  signatures(wr, "PAGANTE");

  // ---------------- CONTRATO ----------------
  wr.section = "contrato";
  wr.newPage();
  for (const cl of d.clauses) {
    wr.ensure(9.5 * 1.32 * 3); // título não fica sozinho no pé da página
    wr.paragraph(cl.title, { size: 9.5, bold: true, gap: 2 });
    for (const para of cl.text.split(/\n{2,}/)) wr.paragraph(para.trim(), { size: 9, gap: 4 });
    wr.gap(4);
  }
  if (d.observations.trim()) {
    wr.ensure(40);
    wr.paragraph("Observações", { size: 9.5, bold: true, gap: 2 });
    wr.paragraph(d.observations.trim(), { size: 9, gap: 4 });
  }
  signatures(wr, "CONTRATANTE");
  footers(wr);
  return pdf.save();
}
