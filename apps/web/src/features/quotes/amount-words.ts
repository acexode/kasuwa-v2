const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', ' thousand', ' million', ' billion', ' trillion'];

function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const tail = r < 20 ? ONES[r]! : `${TENS[Math.floor(r / 10)]}${r % 10 ? `-${ONES[r % 10]}` : ''}`;
  return [h ? `${ONES[h]} hundred` : '', h && r ? 'and' : '', tail].filter(Boolean).join(' ');
}

/** English words for a whole number, for the "amount in words" line of a quote or invoice. */
export function numberWords(n: bigint): string {
  if (n === 0n) return 'zero';
  const parts: string[] = [];
  let rest = n;
  for (let i = 0; rest > 0n; i++) {
    const chunk = Number(rest % 1000n);
    if (chunk) parts.unshift(`${below1000(chunk)}${SCALES[i] ?? ''}`);
    rest /= 1000n;
  }
  return parts.join(', ');
}

/** "Nineteen million, ... naira and fifty kobo only" from minor units. Currency words are English, as on the paper document. */
export function amountInWords(minor: string, major = 'naira', minorName = 'kobo'): string {
  const v = BigInt(minor);
  const whole = v / 100n;
  const frac = Number(v % 100n);
  const words = numberWords(whole);
  const text = `${words} ${major}${frac ? ` and ${numberWords(BigInt(frac))} ${minorName}` : ''} only`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
