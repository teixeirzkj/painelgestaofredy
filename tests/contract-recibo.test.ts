/** Contrato no formato Recibo + Contrato: valor por extenso, quadro de pagamentos do cliente, edição por venda e PDF. */
import { beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { prisma } from "@/server/db";
import { createSale, updateSale } from "@/server/services/sales";
import { saveAccount } from "@/server/services/finance";
import { saveFlight } from "@/server/services/flights";
import { createTrip } from "@/server/services/trips";
import {
  enableReciboContrato, ensureCurrentPreview,
  getContract,
  issueContract,
  refreshContract,
  resetContractOverrides,
  saveContractOverrides,
  saveTemplate,
  createSuggestedTemplates,
  generateTripContract,
} from "@/server/services/contracts";
import { contractPdf } from "@/server/services/contract-pdf";
import { inteiroPorExtenso, percentualPorExtenso, valorPorExtenso } from "@/lib/extenso";
import { buildClientPayments, numberClauses, parseContractDoc, paymentItemOf, type ContractDoc } from "@/lib/contract-doc";
import { DEFAULT_CLAUSES } from "@/lib/contract-defaults";
import { createLegacyTemplates, exampleSale, makeCompany } from "./helpers";

describe("valor por extenso", () => {
  it.each([
    [0, "zero real"],
    [1, "um centavo"],
    [50, "cinquenta centavos"],
    [100, "um real"],
    [101, "um real e um centavo"],
    [1050, "dez reais e cinquenta centavos"],
    [10000, "cem reais"],
    [10100, "cento e um reais"],
    [100000, "mil reais"],
    [104000, "mil e quarenta reais"],
    [130000, "mil e trezentos reais"],
    [214000, "dois mil cento e quarenta reais"],
    [2214000, "vinte e dois mil cento e quarenta reais"],
    [2214075, "vinte e dois mil cento e quarenta reais e setenta e cinco centavos"],
    [652540, "seis mil quinhentos e vinte e cinco reais e quarenta centavos"],
    [24684, "duzentos e quarenta e seis reais e oitenta e quatro centavos"],
    [1536776, "quinze mil trezentos e sessenta e sete reais e setenta e seis centavos"],
    [100000000, "um milhão de reais"],
    [200000000, "dois milhões de reais"],
    [150000000, "um milhão e quinhentos mil reais"],
    [123456789, "um milhão duzentos e trinta e quatro mil quinhentos e sessenta e sete reais e oitenta e nove centavos"],
    [1900000, "dezenove mil reais"],
    [99999999, "novecentos e noventa e nove mil novecentos e noventa e nove reais e noventa e nove centavos"],
  ])("%i centavos → %s", (cents, text) => {
    expect(valorPorExtenso(cents)).toBe(text);
  });
  it("inteiros e percentuais", () => {
    expect(inteiroPorExtenso(1000)).toBe("mil");
    expect(inteiroPorExtenso(1001)).toBe("mil e um");
    expect(inteiroPorExtenso(14)).toBe("quatorze");
    expect(percentualPorExtenso(5)).toBe("5% (cinco por cento)");
    expect(percentualPorExtenso(2.5)).toBe("2,5% (dois vírgula cinco por cento)");
    expect(percentualPorExtenso(10)).toBe("10% (dez por cento)");
  });
});

describe("quadro de formas de pagamento do recibo", () => {
  // produto com TODOS os dados internos preenchidos: nada disso pode sair no quadro
  const internal = {
    costCents: 777001,
    supplierCommissionCents: 77702,
    overCents: 77703,
    supplierPaidCents: 777004,
    cardFeeCents: 77705,
    supplierCardAccount: { name: "Cartão Itaú da Agência 9999" },
    supplierCardInstallments: 7,
    supplierPayMethod: "PIX",
    supplierDueDate: "2027-03-09",
  };
  const pacote = {
    ...internal,
    productType: "PACOTE",
    description: "Londres e Amsterdam",
    supplier: { name: "FRT Operadora" },
    commercialModel: "INTERMEDIACAO",
    supplierPayment: "CARTAO_AGENCIA", // como a AGÊNCIA paga: nunca aparece
    priceCents: 1536776,
    ravCents: 0,
    duCents: 0,
    clientDirectCents: 526000, // "os dois": parte paga pelo cliente direto ao fornecedor
    clientPaymentsJson: JSON.stringify([{ method: "CARTAO_CREDITO", amountCents: 0, installments: 10 }]),
  };
  const aereo = {
    ...internal,
    productType: "AEREO",
    description: "GRU-FCO",
    supplier: { name: "ITA Airways" },
    commercialModel: "COMISSAO",
    supplierPayment: "CLIENTE_DIRETO",
    priceCents: 652540,
    ravCents: 0,
    duCents: 0,
    clientDirectCents: 0,
    clientPaymentsJson: JSON.stringify([
      { method: "CARTAO_CREDITO", amountCents: 500000, installments: 10 },
      { method: "PIX", amountCents: 152540, installments: 1 },
    ]),
  };
  const plan = JSON.stringify([
    { dueDate: "2026-12-20", amountCents: 505388, method: "PIX" },
    { dueDate: "2027-01-20", amountCents: 505388, method: "BOLETO" },
  ]);

  it("uma linha por forma do cliente: à agência e direto ao fornecedor", () => {
    const lines = buildClientPayments([{ code: "V-1", paymentPlanJson: plan, items: [pacote, aereo].map(paymentItemOf) }], "Azul Viagens");
    expect(lines.map((l) => [l.payee, l.label, l.amountCents])).toEqual([
      ["AGENCIA", "Azul Viagens: PIX", 505388],
      ["AGENCIA", "Azul Viagens: Boleto", 505388],
      ["FORNECEDOR", "FRT Operadora: Cartão de crédito em 10 parcelas", 526000],
      ["FORNECEDOR", "ITA Airways: Cartão de crédito em 10 parcelas", 500000],
      ["FORNECEDOR", "ITA Airways: PIX", 152540],
    ]);
    // o total do quadro fecha com o que o cliente pagou
    expect(lines.reduce((a, l) => a + l.amountCents, 0)).toBe(505388 * 2 + 526000 + 652540);
  });

  it("nunca mostra como a agência pagou o fornecedor (custo, cartão da agência, valor pago, comissão, over)", () => {
    const lines = buildClientPayments([{ code: "V-1", paymentPlanJson: plan, items: [pacote, aereo].map(paymentItemOf) }], "Azul Viagens");
    const all = JSON.stringify(lines);
    for (const v of ["7.770,01", "777.70", "777,02", "777,03", "7.770,04", "777,05", "7770", "Itaú", "9999", "7x", "7 parcelas", "Faturad", "cartão da agência", "CARTAO_AGENCIA", "agência paga", "2027-03-09", "09/03/2027"])
      expect(all).not.toContain(v);
  });

  it("parcelas da agência agrupadas por forma, com os vencimentos", () => {
    const p4 = JSON.stringify(["2026-11-15", "2026-12-15", "2027-01-15", "2027-02-15"].map((dueDate) => ({ dueDate, amountCents: 200000, method: "PIX" })));
    const [l] = buildClientPayments([{ code: "V-1", paymentPlanJson: p4, items: [] }], "Azul");
    expect(l.label).toBe("Azul: PIX em 4 parcelas");
    expect(l.amountCents).toBe(800000);
    expect(l.detail).toContain("15/11/2026");
    expect(l.detail).toContain("15/02/2027");
  });

  it("sem forma informada: linha 'pago diretamente ao fornecedor' com o valor do produto", () => {
    const [l] = buildClientPayments([{ code: "V-1", paymentPlanJson: "[]", items: [paymentItemOf({ ...aereo, clientPaymentsJson: "[]" })] }], "Azul");
    expect(l).toMatchObject({ payee: "FORNECEDOR", label: "ITA Airways: pago diretamente ao fornecedor", amountCents: 652540 });
  });
});

describe("numeração das cláusulas", () => {
  it("título e subitens seguem a posição (reordenar não bagunça a numeração)", () => {
    const [a, b] = numberClauses([DEFAULT_CLAUSES[4], { title: "3. Documentação", text: "3.1 Primeiro\n\n3.2 Segundo" }]);
    expect(a.title).toBe("1. Cancelamentos, alterações e transferências");
    expect(a.text.startsWith("1.1 ")).toBe(true);
    expect(a.text).toContain("\n\n1.3 Para todo");
    expect(b).toEqual({ title: "2. Documentação", text: "2.1 Primeiro\n\n2.2 Segundo" });
  });
});

describe("recibo + contrato de uma venda", () => {
  let env: Awaited<ReturnType<typeof makeCompany>>;
  let seguradora: { id: string };
  let cia: { id: string };
  let card: string;

  beforeAll(async () => {
    env = await makeCompany("Azul Recibo");
    await prisma.company.update({
      where: { id: env.company.id },
      data: { tradeName: "Azul Viagens Guarapuava", document: "55502543000107", address: "Rua XV, 100 - Centro - Guarapuava/PR", contactPhone: "(42) 3000-0000", contactEmail: "contato@azul.test", website: "www.azul.test", responsibleName: "Fulana Responsável" },
    });
    await prisma.client.update({ where: { id: env.client.id }, data: { district: "Centro", zipCode: "85010190", rg: "12.345.678-9", email: "maria@cliente.test", whatsapp: "42999990000" } });
    seguradora = await prisma.supplier.create({ data: { companyId: env.company.id, name: "Vital Card", category: "SEGURADORA" } });
    cia = await prisma.supplier.create({ data: { companyId: env.company.id, name: "ITA Airways", category: "CIA_AEREA" } });
    card = await saveAccount(env.fin, null, { name: "Cartão Itaú da Agência 4321", type: "CARTAO_CREDITO", closingDay: 5, dueDay: 13 });
    await createSuggestedTemplates(env.admin); // agência nova: o padrão é o Recibo + Contrato
    const t = await prisma.contractTemplate.findFirstOrThrow({ where: { companyId: env.company.id } });
    await saveTemplate(env.admin, t.id, {
      name: t.name,
      productType: t.productType,
      format: "RECIBO_CONTRATO",
      clauseList: JSON.parse(t.clausesJson),
      settings: { ...JSON.parse(t.settingsJson), foroCidade: "Guarapuava/PR" },
      active: true,
    });
  });

  /** Venda de demonstração: aéreo (cliente paga a cia direto, cartão 10x) + seguro + pacote (cartão da agência), duas formas à agência. */
  function demoSale() {
    return exampleSale(env.client.id, env.supplier.id, {
      destination: "Londres e Amsterdam",
      tripStart: "2027-04-23",
      tripEnd: "2027-05-03",
      locator: "RHI92D",
      passengers: [{ name: "Maria Cliente", document: "52998224725" }],
      commission: { mode: "VALOR", amountCents: 0 },
      items: [
        { productType: "AEREO", description: "GRU-FCO-LCY / AMS-FCO-GRU", supplierId: cia.id, commercialModel: "COMISSAO", priceCents: 652540, costCents: 0, supplierCommissionCents: 39152, locator: "RHI92D", supplierDueDate: "2027-01-10", clientPayments: [{ method: "CARTAO_CREDITO", amountCents: 0, installments: 10 }] },
        { productType: "SEGURO", description: "Max Plus Europa 30.000 EM DOBRO", supplierId: seguradora.id, commercialModel: "INTERMEDIACAO", priceCents: 24684, costCents: 18000, supplierCommissionCents: 0, locator: "1771476", supplierDueDate: "2026-12-30" },
        {
          productType: "PACOTE",
          description: "- Hospedagem 8 noites com café da manhã\n- Guia acompanhante\n- Traslados",
          supplierId: env.supplier.id,
          commercialModel: "INTERMEDIACAO",
          priceCents: 1536776,
          costCents: 1300000,
          supplierCommissionCents: 0,
          supplierPayment: "CARTAO_AGENCIA",
          supplierCardAccountId: card,
          supplierCardInstallments: 7,
          supplierPaidCents: 1290000,
          supplierDueDate: "2026-12-20",
        },
      ],
      payments: [
        { key: "p1", dueDate: "2026-12-20", amountCents: 761460, method: "PIX" },
        { key: "p2", dueDate: "2027-01-20", amountCents: 800000, method: "CARTAO_CREDITO" },
      ],
    });
  }

  it("monta o recibo com produtos, voos e as duas formas do cliente; nada de dado interno", async () => {
    const s = await createSale(env.admin, demoSale());
    await saveFlight(env.admin, s.id, null, { airline: "AZ", flightNumber: "675", origin: "GRU", destination: "FCO", departureAt: "2027-04-23T14:20", arrivalAt: "2027-04-24T07:00" });
    const c0 = await prisma.contract.findFirstOrThrow({ where: { saleId: s.id } });
    await refreshContract(env.admin, c0.id);
    const c = await prisma.contract.findUniqueOrThrow({ where: { id: c0.id } });
    const doc = parseContractDoc(c.documentJson)!;
    expect(doc).toBeTruthy();
    expect(JSON.parse(c.missingFieldsJson)).toEqual([]);
    expect(doc.agency).toMatchObject({ tradeName: "Azul Viagens Guarapuava", legalName: "Azul Recibo", document: "55.502.543/0001-07", website: "www.azul.test" });
    expect(doc.payer).toMatchObject({ name: "Maria Cliente", document: "529.982.247-25", rg: "12.345.678-9", zipCode: "85010-190", district: "Centro" });
    expect(doc.products.map((p) => p.type)).toEqual(["AEREO", "SEGURO", "PACOTE"]);
    expect(doc.products[0].flights).toEqual([{ flight: "AZ 675", origin: "GRU", destination: "FCO", departure: "sex 23/04/2027 14:20", arrival: "sáb 24/04/2027 07:00" }]);
    expect(doc.products[1]).toMatchObject({ supplier: "Vital Card", locator: "1771476", startDate: "23/04/2027", endDate: "03/05/2027" });
    expect(doc.totals).toEqual({ productsCents: 2214000, discountCents: 0, feesCents: 0, totalCents: 2214000 });
    expect(doc.declaration).toContain("R$\u00a022.140,00 (VINTE E DOIS MIL CENTO E QUARENTA REAIS)");
    expect(doc.declaration).toContain("A Azul Recibo declara");
    expect(doc.payments.map((p) => p.label)).toEqual(["Azul Viagens Guarapuava: PIX", "Azul Viagens Guarapuava: Cartão de crédito", "ITA Airways: Cartão de crédito em 10 parcelas"]);
    expect(doc.payments.reduce((a, p) => a + p.amountCents, 0)).toBe(2214000);
    // cláusulas do modelo com a agência no lugar e as variáveis preenchidas
    expect(doc.clauses).toHaveLength(12);
    expect(doc.clauses[4].text).toContain("5% (cinco por cento)");
    expect(doc.clauses[11].text).toContain("foro da comarca de Guarapuava/PR");
    expect(doc.placeDate).toMatch(/^Guarapuava\/PR, \d{1,2} de \w+ de \d{4}$/);
    const everything = `${c.documentJson}\n${c.content}`;
    for (const v of ["Bella", "IZABEL", "Itaú", "4321", "12.900,00", "13.000,00", "391,52", "CARTAO_AGENCIA", "Faturado"]) expect(everything).not.toContain(v);
  });

  it("ajuste só desta venda: muda a prévia, não muda o modelo; voltar ao modelo desfaz", async () => {
    const s = await createSale(env.admin, demoSale());
    const c = await prisma.contract.findFirstOrThrow({ where: { saleId: s.id } });
    const tpl = await prisma.contractTemplate.findFirstOrThrow({ where: { companyId: env.company.id } });
    const clauses = [...DEFAULT_CLAUSES.slice(0, 2), { title: "Cortesia", text: "A agência oferece um jantar de boas-vindas para {{cliente.nome}}." }];
    await saveContractOverrides(env.admin, c.id, { clauses, observacoes: "Assento 12A já marcado." });
    let after = await prisma.contract.findUniqueOrThrow({ where: { id: c.id } });
    let doc = parseContractDoc(after.documentJson)!;
    expect(doc.customized).toBe(true);
    expect(doc.clauses.map((x) => x.title)).toEqual(["1. Pagante e passageiros", "2. Dos serviços contratados", "3. Cortesia"]);
    expect(doc.clauses[2].text).toBe("A agência oferece um jantar de boas-vindas para Maria Cliente.");
    expect(doc.observations).toBe("Assento 12A já marcado.");
    expect(after.content).toContain("Assento 12A já marcado.");
    // o modelo da agência não mudou
    const tpl2 = await prisma.contractTemplate.findUniqueOrThrow({ where: { id: tpl.id } });
    expect(tpl2.version).toBe(tpl.version);
    expect(tpl2.clausesJson).toBe(tpl.clausesJson);
    // o ajuste sobrevive a "Atualizar prévia" (dados da venda mudaram)
    await refreshContract(env.admin, c.id);
    doc = parseContractDoc((await prisma.contract.findUniqueOrThrow({ where: { id: c.id } })).documentJson)!;
    expect(doc.clauses).toHaveLength(3);
    // voltar ao modelo
    await resetContractOverrides(env.admin, c.id);
    after = await prisma.contract.findUniqueOrThrow({ where: { id: c.id } });
    doc = parseContractDoc(after.documentJson)!;
    expect(after.overridesJson).toBeNull();
    expect(doc.customized).toBe(false);
    expect(doc.clauses).toHaveLength(12);
    expect(doc.observations).toBe("");
  });

  it("ajuste depois de emitido volta para preparação; enviado não pode ser ajustado", async () => {
    const s = await createSale(env.admin, demoSale());
    const c = await prisma.contract.findFirstOrThrow({ where: { saleId: s.id } });
    await issueContract(env.admin, c.id);
    await saveContractOverrides(env.admin, c.id, { observacoes: "Obs." });
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("EM_PREPARACAO");
    await issueContract(env.admin, c.id);
    await prisma.contract.update({ where: { id: c.id }, data: { status: "ENVIADO" } });
    await expect(saveContractOverrides(env.admin, c.id, { observacoes: "Outra" })).rejects.toThrow(/antes do envio/);
    await expect(resetContractOverrides(env.admin, c.id)).rejects.toThrow(/antes do envio/);
    // vendedor de outra venda não vê o contrato
    await expect(saveContractOverrides(env.seller2, c.id, { observacoes: "x" })).rejects.toThrow();
  });

  it("emite, gera o PDF (recibo + contrato) e a venda alterada depois marca como desatualizado sem mudar o emitido", async () => {
    const s = await createSale(env.admin, demoSale());
    const c = await prisma.contract.findFirstOrThrow({ where: { saleId: s.id } });
    await issueContract(env.admin, c.id);
    const issued = await prisma.contract.findUniqueOrThrow({ where: { id: c.id } });
    const pdf = await contractPdf(env.admin, c.id);
    expect(Buffer.from(pdf.bytes).subarray(0, 5).toString()).toBe("%PDF-");
    const loaded = await PDFDocument.load(pdf.bytes);
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(4); // recibo (1-2) + contrato (vários)
    expect(loaded.getTitle()).toContain("Recibo e Contrato");
    // venda alterada depois de emitido
    await updateSale(env.admin, s.id, { ...demoSale(), destination: "Londres, Amsterdam e Bruxelas" });
    const after = await prisma.contract.findUniqueOrThrow({ where: { id: c.id } });
    expect(after.outdated).toBe(true);
    expect(after.documentJson).toBe(issued.documentJson);
    expect(after.content).toBe(issued.content);
  });

  it("contrato da viagem também sai no formato novo, com os produtos e pagamentos de todas as vendas", async () => {
    const trip = await createTrip(env.admin, { clientId: env.client.id, title: "Europa", destination: "Europa" });
    const s1 = await createSale(env.admin, { ...demoSale(), tripId: trip.id });
    const s2 = await createSale(env.admin, { ...exampleSale(env.client.id, env.supplier.id), tripId: trip.id, saleDate: "2026-11-05" });
    const { id } = await generateTripContract(env.admin, trip.id);
    const c = await getContract(env.admin, id);
    const doc = parseContractDoc(c.documentJson)!;
    const codes = (await prisma.sale.findMany({ where: { id: { in: [s1.id, s2.id] } }, orderBy: { saleDate: "asc" } })).map((x) => x.code);
    expect(doc.number).toContain(trip.code ?? "");
    expect(new Set(doc.products.map((p) => p.saleCode))).toEqual(new Set(codes));
    expect(doc.payments.some((p) => p.detail.startsWith(`Venda ${codes[0]}`))).toBe(true);
    expect(doc.totals.totalCents).toBe(2214000 + 800000);
  });
});

describe("agência que já tinha modelos em texto", () => {
  it("ativar o Recibo + Contrato refaz só as prévias; contrato emitido continua igual", async () => {
    const env = await makeCompany("Agência antiga");
    await createLegacyTemplates(env.company.id);
    const s1 = await createSale(env.admin, exampleSale(env.client.id, env.supplier.id));
    const s2 = await createSale(env.admin, exampleSale(env.client.id, env.supplier.id));
    const c1 = await prisma.contract.findFirstOrThrow({ where: { saleId: s1.id } });
    const c2 = await prisma.contract.findFirstOrThrow({ where: { saleId: s2.id } });
    expect(c1.documentJson).toBeNull();
    await issueContract(env.admin, c1.id);
    const issued = await prisma.contract.findUniqueOrThrow({ where: { id: c1.id } });
    // a agência não pode ajustar o texto por venda no modelo antigo
    await expect(saveContractOverrides(env.admin, c2.id, { observacoes: "x" })).rejects.toThrow(/modelo antigo/);
    const r = await enableReciboContrato(env.admin, { foroCidade: "Curitiba/PR" });
    expect(r.pending).toBe(1); // só a prévia não emitida; ela muda de formato ao abrir
    await ensureCurrentPreview(env.admin, c2.id);
    await ensureCurrentPreview(env.admin, c1.id); // emitido: não muda
    const a1 = await prisma.contract.findUniqueOrThrow({ where: { id: c1.id } });
    const a2 = await prisma.contract.findUniqueOrThrow({ where: { id: c2.id } });
    expect(a1.content).toBe(issued.content);
    expect(a1.documentJson).toBeNull();
    expect(parseContractDoc(a2.documentJson)?.clauses.at(-1)?.text).toContain("Curitiba/PR");
    await expect(enableReciboContrato(env.admin)).rejects.toThrow(/já tem o modelo/);
    // e o PDF do contrato antigo continua sendo o de texto
    const pdf = await contractPdf(env.admin, c1.id);
    const code = (await prisma.sale.findUniqueOrThrow({ where: { id: s1.id } })).code;
    expect((await PDFDocument.load(pdf.bytes)).getTitle()).toBe(`Contrato ${code}`);
  });

  it("documento: texto corrido tem recibo e contrato, sem o nome da Bella Sul", () => {
    const d = { clauses: numberClauses(DEFAULT_CLAUSES) } as Pick<ContractDoc, "clauses">;
    const all = JSON.stringify(d);
    expect(all).not.toMatch(/bella|izabel|manchur/i);
  });
});
