/** @param {string[]} tokens */
export function laptopTokenError(tokens) {
  const specified = tokens.filter(Boolean);
  if (specified.some((token) => !/^[1-9]\d{0,8}$/.test(token))) {
    return "Enter a positive whole token number with up to 9 digits.";
  }
  const seen = new Set();
  for (const token of specified) {
    if (seen.has(token)) return `Token ${token} appears more than once on this receipt.`;
    seen.add(token);
  }
  return "";
}

/** @param {string[]} tokens @param {number} quantity @param {number} next @param {string[]} [reserved] */
export function planLaptopTokens(tokens, quantity, next, reserved = []) {
  const specified = new Set([...reserved, ...tokens.filter(Boolean)]);
  return Array.from({ length: quantity }, (_, index) => {
    if (tokens[index]) return tokens[index];
    while (specified.has(String(next))) next++;
    return String(next++);
  });
}
/** @param {string} value */
export function parseLaptopTokenRange(value) {
  if (!value.trim()) return [];
  const match=/^([1-9]\d{0,8})(?:\s*to\s*([1-9]\d{0,8}))?$/i.exec(value.trim());
  if (!match) return undefined;
  const first=Number(match[1]);
  const count=Number(match[2] ?? match[1])-first+1;
  if (count<1||count>100) return undefined;
  return Array.from({length:count},(_,index)=>String(first+index));
}
