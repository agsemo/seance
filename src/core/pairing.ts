/** The form pairing codes are stored and compared in: no dash, letters upper case. */
export function normalisePairingCode(code: string): string {
  return code.replaceAll("-", "").toUpperCase();
}
