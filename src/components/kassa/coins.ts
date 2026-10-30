import { floorPercent } from "@/modules/loyalty/math";

// Сколько монет можно списать в этом чеке: не больше баланса и не больше доли чека, которую задал владелец (K2a).
export function coinsLimit(total: bigint, balance: number, maxRedeemPercent: string): number {
  if (total <= BigInt(0) || balance <= 0) return 0;
  // Сумма чека на кассе — целые сумы; для расчёта доли хватает Number, пока чек меньше 9 000 000 000 000 000.
  return Math.min(balance, floorPercent(Number(total), maxRedeemPercent));
}
