import { hasUnsubscribeLink } from './design';
import { htmlToText } from './text';

export type SpamSeverity = 'info' | 'warn' | 'fail';
export type SpamCheck = { id: string; severity: SpamSeverity; points: number; message: string; fix: string };
export type SpamReport = {
  /** 0 (clean) to 100 (very likely to be filtered). */
  score: number;
  rating: 'good' | 'warn' | 'bad';
  checks: SpamCheck[];
  /** What the score is and is not, shown next to it. */
  disclaimer: string;
};

const SPAM_PHRASES = ['free', 'winner', 'you have won', '100% free', 'act now', 'urgent', 'cash bonus', 'guarantee', 'guaranteed', 'click here', 'no obligation', 'risk-free', 'risk free', 'earn money', 'make money', 'double your', 'limited time', 'buy now', 'order now', 'congratulations', 'lowest price', 'dear friend', 'no cost', 'this is not spam', 'miracle', 'credit card', 'viagra', 'lottery'];
const SHORTENERS = /^https?:\/\/(bit\.ly|tinyurl\.com|goo\.gl|t\.co|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly)\//i;

const words = (s: string): string[] => s.match(/[\p{L}\p{N}']+/gu) ?? [];
const upperRatio = (s: string): number => {
  const letters = [...s].filter((c) => c.toLowerCase() !== c.toUpperCase());
  return letters.length ? letters.filter((c) => c === c.toUpperCase()).length / letters.length : 0;
};

/**
 * A rule-of-thumb content check, in the spirit of SpamAssassin's content rules but far smaller. It looks at wording, structure and
 * links, which are the parts the author controls. It cannot see sender reputation, SPF/DKIM/DMARC or list quality, which usually
 * matter more; a clean score is not a promise of inbox placement.
 */
export function checkSpam(input: { subject: string; html: string; text?: string; preheader?: string }): SpamReport {
  const checks: SpamCheck[] = [];
  const add = (id: string, severity: SpamSeverity, points: number, message: string, fix: string) => checks.push({ id, severity, points, message, fix });
  const { subject, html } = input;
  const plain = input.text?.trim() || htmlToText(html);
  const lowerSubject = subject.toLowerCase();
  const lowerAll = `${subject} ${plain}`.toLowerCase();

  if (!subject.trim()) add('subject_empty', 'fail', 25, 'The subject line is empty.', 'Write a short subject that says what is inside.');
  else {
    if (subject.length > 70) add('subject_long', 'warn', 5, `The subject is ${subject.length} characters; phones cut it off around 40 to 60.`, 'Shorten it and put the key words first.');
    if (words(subject).length >= 3 && upperRatio(subject) > 0.6) add('subject_caps', 'fail', 15, 'The subject is mostly capital letters.', 'Use normal sentence case.');
    if (/[!?]{2,}/.test(subject) || (subject.match(/!/g) ?? []).length > 1) add('subject_punct', 'warn', 8, 'The subject has repeated exclamation or question marks.', 'Keep to at most one.');
    if (/^(re|fwd?):/i.test(subject.trim())) add('subject_fake_reply', 'fail', 15, 'The subject starts with "Re:" or "Fwd:" but this is not a reply.', 'Remove the prefix; it looks like a trick.');
    if (/[$€£₦]{2,}|\$\d|₦\d/.test(subject)) add('subject_money', 'warn', 6, 'The subject leads with money symbols.', 'Describe the offer in words.');
  }

  const hits = SPAM_PHRASES.filter((p) => new RegExp(`(^|[^\\p{L}])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu').test(lowerAll));
  const inSubject = hits.filter((p) => lowerSubject.includes(p));
  if (inSubject.length) add('phrases_subject', 'warn', Math.min(20, 8 * inSubject.length), `The subject uses words filters watch for: ${inSubject.slice(0, 4).join(', ')}.`, 'Reword in plainer language.');
  const inBody = hits.filter((p) => !lowerSubject.includes(p));
  if (inBody.length >= 3) add('phrases_body', 'warn', Math.min(15, 3 * inBody.length), `The body uses several sales-spam phrases: ${inBody.slice(0, 5).join(', ')}.`, 'Cut or reword the pushiest ones.');

  const textWords = words(plain).length;
  const imgs = (html.match(/<img\b/gi) ?? []).length;
  if (imgs > 0 && textWords < 25) add('image_heavy', 'fail', 20, 'The email is almost all images with very little text.', 'Add at least a few sentences of real text; many filters distrust image-only mail.');
  else if (imgs >= 6 && textWords / imgs < 20) add('image_ratio', 'warn', 8, 'There are many images for the amount of text.', 'Add more text or use fewer images.');
  const noAlt = (html.match(/<img\b[^>]*>/gi) ?? []).filter((t) => !/\balt="[^"]+"/i.test(t)).length;
  if (noAlt) add('alt_missing', 'warn', Math.min(8, 2 * noAlt), `${noAlt} image${noAlt === 1 ? ' has' : 's have'} no alt text, so nothing shows when images are blocked.`, 'Describe each image in its Alt text field.');

  if (!hasUnsubscribeLink(html)) add('no_unsubscribe', 'info', 0, 'There is no unsubscribe link in the body. One is added at the bottom automatically when you send.', 'Add the Footer block to control where it sits and how it looks.');
  if (!/<(address)|\b\d{1,5}\s+\w+.*(street|st\.|road|rd\.|avenue|ave|close|crescent|way|lane)\b/i.test(html) && !/footer/i.test(html) && !hasUnsubscribeLink(html)) add('no_address', 'info', 0, 'No company name or address was found.', 'Add your business name and postal address in the footer (most countries require it for marketing email).');

  const links = [...html.matchAll(/<a\b[^>]*?\shref=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({ href: m[2]!, text: m[3]!.replace(/<[^>]+>/g, '').trim() }));
  const web = links.filter((l) => /^https?:/i.test(l.href));
  if (web.some((l) => SHORTENERS.test(l.href))) add('shortener', 'fail', 12, 'A link uses a public URL shortener (bit.ly and similar).', 'Link to your own domain; Kasuwa already tracks clicks for you.');
  if (web.some((l) => /^http:\/\//i.test(l.href))) add('insecure', 'warn', 4, 'A link uses http instead of https.', 'Use the https version of the link.');
  if (web.some((l) => /^https?:\/\/\d{1,3}(\.\d{1,3}){3}/.test(l.href))) add('ip_link', 'fail', 15, 'A link points to a raw IP address.', 'Use a proper domain name.');
  const mismatch = web.filter((l) => /^https?:\/\//i.test(l.text) && hostOf(l.text) !== null && hostOf(l.text) !== hostOf(l.href));
  if (mismatch.length) add('link_mismatch', 'fail', 15, 'A link shows one web address but goes to another.', 'Make the visible text match the destination, or use a plain label such as "Read more".');
  if (web.length > 15) add('many_links', 'warn', 6, `There are ${web.length} links.`, 'Keep to the links that matter.');
  if (links.some((l) => /^click here$/i.test(l.text))) add('click_here', 'warn', 3, 'A link is labelled "click here".', 'Say what the link does, for example "View the price list".');

  if (/<(script|iframe|object|embed|form)\b/i.test(html)) add('active_content', 'fail', 20, 'The HTML contains scripts, forms or embeds, which mail clients block and filters punish.', 'Remove them; link to a web page instead.');
  const hidden = (html.match(/display\s*:\s*none/gi) ?? []).length - (html.includes('data-preheader') ? 1 : 0);
  if (hidden > 0) add('hidden_text', 'warn', 8, 'The HTML hides content with display:none.', 'Remove hidden text; filters read it as a trick.');
  const size = new TextEncoder().encode(html).length;
  if (size > 102_000) add('gmail_clip', 'warn', 8, `The HTML is ${(size / 1024).toFixed(0)} KB. Gmail cuts messages over about 102 KB and hides the unsubscribe link behind "View entire message".`, 'Trim the content or move images to hosted files.');
  if (!input.preheader?.trim() && !html.includes('data-preheader')) add('no_preheader', 'info', 0, 'No preheader text, so mail apps show the first words of the body next to the subject.', 'Add a one-line preheader that adds to the subject.');
  if (textWords > 0 && upperRatio(plain) > 0.5 && textWords > 20) add('body_caps', 'warn', 6, 'Much of the body is in capital letters.', 'Use sentence case; use bold for emphasis.');

  const score = Math.min(100, checks.reduce((n, c) => n + c.points, 0));
  return {
    score,
    rating: score >= 40 ? 'bad' : score >= 15 ? 'warn' : 'good',
    checks: checks.sort((a, b) => b.points - a.points),
    disclaimer: 'Content rules only. Inbox placement also depends on your sending domain setup (SPF, DKIM, DMARC), sender reputation and list quality, which this check cannot see.',
  };
}

function hostOf(u: string): string | null {
  try {
    return new URL(u.includes('{{') ? 'https://x.invalid' : u).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}
