/** @param {{name:string,method:string}|undefined} account */
export function isSwipeReceivingAccount(account) {
  return account?.method==="Card"&&account.name.trim().toLowerCase()==="swipe";
}

/** Amounts are in paise. Only the portion received through Swipe can cover an excess.
 * @param {number} amountDue
 * @param {number} received
 * @param {number} swipeReceived
 */
export function cardSwipeCharge(amountDue,received,swipeReceived) {
  const excess=received-amountDue;
  return excess>0&&excess<=swipeReceived?excess:0;
}
