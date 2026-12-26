// ZIMRA FDMS connection point. NOT CONNECTED: nothing is sent to ZIMRA.
// Replace the body with calls to the FDMS Fiscal Device Gateway API once
// ZIMRA has issued test-environment access. Called once, when a sale is paid.
export async function fiscalise(invoice) {
  return { status: 'NOT_SENT', note: 'Not a fiscal tax invoice' };
}
