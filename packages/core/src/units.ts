// QOR amounts. The EVM side counts in wei (18 decimals), the native side in
// uqor (6 decimals). Small amounts are shown in mQOR (1 mQOR = 0.001 QOR).
import { UQOR_PER_QOR, WEI_PER_MQOR, WEI_PER_QOR, WEI_PER_UQOR } from "./config.ts";

export const mqor = (n: number | string): bigint => {
  const [i, f = ""] = String(n).split(".");
  return BigInt(i || "0") * WEI_PER_MQOR + BigInt((f + "000000000000000").slice(0, 15));
};

export const qor = (n: number | string): bigint => {
  const [i, f = ""] = String(n).split(".");
  return BigInt(i || "0") * WEI_PER_QOR + BigInt((f + "000000000000000000").slice(0, 18));
};

export const weiToUqor = (wei: bigint): bigint => wei / WEI_PER_UQOR;
export const uqorToWei = (u: bigint): bigint => u * WEI_PER_UQOR;
export const qorToUqor = (n: number | string): bigint => weiToUqor(qor(n));

function fixed(value: bigint, unit: bigint, digits: number): string {
  const neg = value < 0n;
  const v = neg ? -value : value;
  const whole = v / unit;
  const scale = 10n ** BigInt(digits);
  const frac = ((v % unit) * scale) / unit;
  const s = digits > 0 ? `${whole}.${frac.toString().padStart(digits, "0")}` : `${whole}`;
  return (neg ? "-" : "") + s;
}

/** "0.4" for 4e14 wei. */
export function formatMqor(wei: bigint, digits = 1): string {
  return fixed(wei, WEI_PER_MQOR, digits);
}

export function formatQor(wei: bigint, digits = 4): string {
  return fixed(wei, WEI_PER_QOR, digits);
}

export function formatUqorAsQor(uqor: bigint, digits = 3): string {
  return fixed(uqor, UQOR_PER_QOR, digits);
}

/** Human amount: mQOR below 1 QOR, QOR above. */
export function formatAmount(wei: bigint): string {
  return wei < WEI_PER_QOR ? `${formatMqor(wei, wei < 10n * WEI_PER_MQOR ? 2 : 1)} mQOR` : `${formatQor(wei, 3)} QOR`;
}

export const mqorFloat = (wei: bigint): number => Number(wei) / 1e15;
