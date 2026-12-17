/**
 * "Os dois" (pagamento misto) na tela da venda: dois campos, "Pago à agência" e "Pago direto ao fornecedor".
 * O campo que a pessoa digita manda; o outro se preenche sozinho (cobrado − digitado) até ela digitar nele também.
 * Com os dois digitados, a soma pode não fechar com o cobrado do cliente: a tela mostra a diferença e só o
 * salvamento é bloqueado, porque o pago à agência vira as parcelas do cliente e o pago direto define o saldo com o fornecedor.
 */
export type MixedSplit = {
  /** cobrado do cliente pelo produto (valor vendido + RAV + DU) */
  chargeCents: number;
  clientDirectCents: number;
  agencyPartCents?: number | null;
  agencyTyped?: boolean;
  directTyped?: boolean;
};

/** Valor de "Pago à agência": o digitado, ou o cobrado − o pago direto. */
export function mixedAgencyPart(m: MixedSplit) {
  return m.agencyTyped && m.agencyPartCents != null ? m.agencyPartCents : Math.max(0, m.chargeCents - m.clientDirectCents);
}

/** Quanto falta (+) ou sobra (−) para "pago à agência + pago direto" fechar com o cobrado. */
export function mixedGap(m: MixedSplit) {
  return m.chargeCents - mixedAgencyPart(m) - m.clientDirectCents;
}

/** Digitou "Pago à agência": se o pago direto ainda não foi digitado, ele acompanha (cobrado − agência). */
export function typeAgencyPart(m: MixedSplit, value: number): Partial<MixedSplit> {
  return m.directTyped ? { agencyTyped: true, agencyPartCents: value } : { agencyTyped: true, agencyPartCents: value, clientDirectCents: Math.max(0, m.chargeCents - value) };
}

/** Digitou "Pago direto ao fornecedor": se o pago à agência ainda não foi digitado, ele acompanha. */
export function typeClientDirect(m: MixedSplit, value: number): Partial<MixedSplit> {
  return m.agencyTyped ? { directTyped: true, clientDirectCents: value } : { directTyped: true, clientDirectCents: value, agencyPartCents: null };
}
