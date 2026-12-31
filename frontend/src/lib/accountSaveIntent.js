let saveGuestStatements = false;

export function markGuestStatementsForAccountSave() {
  saveGuestStatements = true;
}

export function consumeGuestStatementsForAccountSave() {
  const pending = saveGuestStatements;
  saveGuestStatements = false;
  return pending;
}

export function clearGuestStatementsForAccountSave() {
  saveGuestStatements = false;
}
