// Everything a money change can alter on screen: folios, the reservation, the front desk lists, the
// check-out sheet, Deposits held and the audit trails (lib/refresh.ts).
export { useMoneyRefresh as useRefresh } from '@/lib/refresh'

export const reasonOk = (reason: string) => reason.trim().length >= 3
