export function authorizationEndedYesterdayOrEarlier(
  endDate: string | null | undefined,
  todayYmd: string
): boolean {
  const end = (endDate ?? "").trim().slice(0, 10);
  const today = todayYmd.trim().slice(0, 10);
  return Boolean(end && today && end < today);
}