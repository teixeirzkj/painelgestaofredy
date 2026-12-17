/**
 * Números por extenso em português do Brasil (recibo do contrato).
 *
 * Regras seguidas:
 * - 100 = "cem"; 101 a 199 = "cento e ...";
 * - 1.000 = "mil" (nunca "um mil");
 * - o "e" entre classes só entra antes da última classe quando ela é menor que 100 ou é centena redonda
 *   ("dois mil e quarenta", "dois mil e trezentos", mas "dois mil cento e quarenta");
 * - milhão/bilhão redondos levam "de reais" ("um milhão de reais", "um milhão e quinhentos mil reais");
 * - centavos depois de " e " ("dez reais e cinquenta centavos"); só centavos: "cinquenta centavos".
 */

const UNIDADES = [
  "zero",
  "um",
  "dois",
  "três",
  "quatro",
  "cinco",
  "seis",
  "sete",
  "oito",
  "nove",
  "dez",
  "onze",
  "doze",
  "treze",
  "quatorze",
  "quinze",
  "dezesseis",
  "dezessete",
  "dezoito",
  "dezenove",
];
const DEZENAS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const CENTENAS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
/** Classes acima da unidade: [singular, plural]. */
const CLASSES: [string, string][] = [
  ["", ""],
  ["mil", "mil"],
  ["milhão", "milhões"],
  ["bilhão", "bilhões"],
  ["trilhão", "trilhões"],
];

/** 0 a 999 por extenso ("" para zero). */
function ate999(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "cem";
  const c = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (c) parts.push(CENTENAS[c]);
  if (r) {
    if (r < 20) parts.push(UNIDADES[r]);
    else {
      const d = Math.floor(r / 10);
      const u = r % 10;
      parts.push(u ? `${DEZENAS[d]} e ${UNIDADES[u]}` : DEZENAS[d]);
    }
  }
  return parts.join(" e ");
}

/** Inteiro não negativo por extenso ("zero", "mil", "dois mil cento e quarenta", "um milhão e duzentos mil"). */
export function inteiroPorExtenso(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "zero";
  if (n >= 1e15) throw new Error("Número grande demais para escrever por extenso.");
  // classes de 3 dígitos, da menor para a maior
  const grupos: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 1000)) grupos.push(x % 1000);
  const partes: { texto: string; valor: number }[] = [];
  for (let i = grupos.length - 1; i >= 0; i--) {
    const g = grupos[i];
    if (!g) continue;
    const [sing, plur] = CLASSES[i];
    let texto: string;
    if (i === 0) texto = ate999(g);
    else if (i === 1) texto = g === 1 ? "mil" : `${ate999(g)} mil`;
    else texto = `${ate999(g)} ${g === 1 ? sing : plur}`;
    partes.push({ texto, valor: g });
  }
  let out = partes[0].texto;
  for (let k = 1; k < partes.length; k++) {
    const p = partes[k];
    const ultima = k === partes.length - 1;
    const comE = ultima && (p.valor < 100 || p.valor % 100 === 0);
    out += comE ? ` e ${p.texto}` : ` ${p.texto}`;
  }
  return out;
}

/** Valor em centavos por extenso: "vinte e dois mil cento e quarenta reais e cinquenta centavos". */
export function valorPorExtenso(cents: number): string {
  if (!Number.isFinite(cents)) throw new Error("Valor inválido.");
  const negativo = cents < 0;
  const total = Math.round(Math.abs(cents));
  const reais = Math.floor(total / 100);
  const centavos = total % 100;
  const partes: string[] = [];
  if (reais > 0) {
    // milhão/bilhão/trilhão redondo: "de reais"
    const de = reais >= 1_000_000 && reais % 1_000_000 === 0 ? " de" : "";
    partes.push(`${inteiroPorExtenso(reais)}${de} ${reais === 1 ? "real" : "reais"}`);
  }
  if (centavos > 0) partes.push(`${ate999(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`);
  const texto = partes.length ? partes.join(" e ") : "zero real";
  return negativo ? `menos ${texto}` : texto;
}

/** Percentual com o número por extenso: 5 → "5% (cinco por cento)"; 2.5 → "2,5% (dois vírgula cinco por cento)". */
export function percentualPorExtenso(p: number): string {
  if (!Number.isFinite(p) || p < 0) throw new Error("Percentual inválido.");
  const fixed = String(Math.round(p * 100) / 100);
  const [int, dec] = fixed.split(".");
  const num = dec ? `${int},${dec}` : int;
  let palavras = inteiroPorExtenso(Number(int));
  if (dec) palavras += ` vírgula ${dec.startsWith("0") ? `zero ${inteiroPorExtenso(Number(dec))}` : inteiroPorExtenso(Number(dec))}`;
  return `${num}% (${palavras} por cento)`;
}
