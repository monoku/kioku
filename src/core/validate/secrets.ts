/**
 * What is never saved, in any brain, in any kind (§1.5 layer 1, §5.1 rule 8). One list; each entry says what it
 * matches. A finding names the pattern and the line and never repeats the match.
 */
interface Pattern {
  name: string;
  re: RegExp;
  /** A second look at a match, for forms a regular expression alone over-matches (card and account numbers). */
  verify?: (match: string) => boolean;
}

const luhn = (digits: string): boolean => {
  let sum = 0;
  [...digits].reverse().forEach((c, i) => {
    let d = Number(c);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  });
  return sum % 10 === 0;
};

/** ISO 13616: move the first four characters to the end, letters become 10..35, the number mod 97 is 1. */
const ibanValid = (iban: string): boolean => {
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const digit of v) rem = (rem * 10 + Number(digit)) % 97;
  }
  return rem === 1;
};

const PATTERNS: Pattern[] = [
  // Tokens and keys of the common hosts and clouds.
  { name: "a private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/ },
  { name: "an AWS access key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "a GitHub token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/ },
  { name: "a GitLab token", re: /\bglpat-[A-Za-z0-9_-]{20,}/ },
  { name: "a Slack token", re: /\b(?:xox[abprs]|xapp)-[A-Za-z0-9-]{10,}/ },
  { name: "a Slack webhook", re: /\bhooks\.slack\.com\/services\/T[A-Za-z0-9]+\/B[A-Za-z0-9]+\/[A-Za-z0-9]{16,}/ },
  { name: "a Discord webhook", re: /\bdiscord(?:app)?\.com\/api\/webhooks\/\d{6,}\/[A-Za-z0-9_-]{20,}/ },
  { name: "a Stripe key", re: /\b(?:[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{24,})/ },
  { name: "a Google OAuth client secret", re: /\bGOCSPX-[A-Za-z0-9_-]{20,}/ },
  { name: "a Vault token", re: /\bhvs\.[A-Za-z0-9_-]{24,}/ },
  { name: "a Notion token", re: /\b(?:ntn_[A-Za-z0-9]{40,}|secret_[A-Za-z0-9]{43})\b/ },
  { name: "a Linear key", re: /\blin_api_[A-Za-z0-9]{32,}/ },
  { name: "a Telegram bot token", re: /(?<![\w:])\d{8,10}:AA[A-Za-z0-9_-]{33}(?![\w-])/ },
  { name: "a Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "an npm token", re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { name: "a SendGrid key", re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/ },
  { name: "a Twilio key", re: /\b(?:AC|SK)[0-9a-f]{32}\b/ },
  { name: "a Mailgun key", re: /\bkey-[0-9a-f]{32}\b/ },
  { name: "a Hugging Face token", re: /\bhf_[A-Za-z0-9]{34,}\b/ },
  { name: "a DigitalOcean token", re: /\bdop_v1_[a-f0-9]{64}\b/ },
  { name: "a Shopify token", re: /\bshp(?:at|ca|pa|ss)_[a-f0-9]{32}\b/ },
  { name: "a PyPI token", re: /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}/ },
  { name: "an Azure storage account key", re: /\bAccountKey=[A-Za-z0-9+/]{40,}={0,2}/ },
  { name: "an API key (sk-)", re: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { name: "a JSON web token", re: /\beyJ[A-Za-z0-9_-]{8,1000}\.eyJ[A-Za-z0-9_-]{8}/ },
  // Credentials written as text.
  { name: "a bearer token", re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/i },
  { name: "a basic authorization header", re: /\bAuthorization["']?\s*[:=]\s*["']?Basic\s+[A-Za-z0-9+/]{12,}={0,2}/i },
  // The scheme is bounded, so a long line of dots and letters is read once; the user may be empty, as Redis writes it.
  {
    name: "a connection string with credentials",
    re: /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]{0,200}:[^\s@/]{1,500}@[^\s/]/i,
  },
  { name: "a password in an address", re: /[?&;](?:password|passwd|pwd)=[^&;\s"'`]{4,}/i },
  {
    name: "a password on a command line",
    re: /\b(?:curl\b[^|;\n]{0,200}\s(?:-u|--user)\s+["']?[^\s:"'$]+:[^\s"'$]{3,}|sshpass\s+-p\s*\S{3,})/,
  },
  // The label may close a variable name, DB_PASSWORD or OPENAI_API_KEY, or go on as one does, SECRET_KEY_BASE: `\b`
  // does not fall inside one, after `_`. Between it and the value, what Markdown and a sentence put there: quotes,
  // backticks, emphasis, "is".
  {
    name: "a password or token assignment",
    re: /(?<![A-Za-z0-9])(?:password|passwd|passphrase|secret|token|api[ _-]?key|access[_-]?key|private[_-]?key|credentials?)(?:[_-](?:key|base|id|value))*\b["'`*]{0,3}(?:\s*[:=]\s*|\s+is\s+)["'`*]{0,3}[A-Za-z0-9_\-+/=.]{20,}/i,
  },
  // A password is short, and any character: one with a letter and a digit, of eight or more, after its label.
  {
    name: "a password assignment",
    re: /(?<![A-Za-z0-9])(?:password|passwd|passphrase|(?<=[A-Za-z0-9][_-])pass)\b["'`*]{0,3}\s*[:=]\s*["'`*]{0,3}(?=[^\s"'`*]{0,60}\d)(?=[^\s"'`*]{0,60}[A-Za-z])[^\s"'`*]{8,}/i,
  },
  // Government identifiers, as the team meets them: a label followed by the number.
  { name: "a US social security number", re: /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/ },
  {
    name: "a national identity number",
    re: /\b(?:c[eé]dula(?: de ciudadan[ií]a)?|C\.?C\.?|NIT|DNI|NIE|passport|pasaporte|SSN|CURP|RFC)\b[\s.:#nNoO°]{0,6}\d[\d.\s-]{5,14}\d\b/,
  },
  // Financial account numbers.
  {
    name: "a payment card number",
    re: /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/,
    verify: (m) => luhn(m.replace(/\D/g, "")),
  },
  {
    name: "an IBAN",
    re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/,
    verify: (m) => ibanValid(m.replace(/ /g, "")),
  },
  {
    name: "a bank account number",
    re: /\b(?:account|acct|cuenta)\b(?: (?:number|no|num|n[uú]mero|bancaria))?[\s.:#]{0,4}\d[\d -]{7,20}\d\b/i,
  },
];

/**
 * The most of one line the patterns are run over at once: each is bounded within it, so a page is read in time that
 * grows with its size, whatever one long line holds. A longer line is read in pieces that overlap, so nothing a
 * pattern can match falls between two.
 */
const LINE_READ = 20_000;
const OVERLAP = 2_000;

/** The first credential-looking thing on each line: its 1-based line and what it looks like. */
export function findSecrets(text: string): { line: number; what: string }[] {
  const found: { line: number; what: string }[] = [];
  text.split("\n").forEach((line, i) => {
    for (let at = 0; at === 0 || at < line.length; at += LINE_READ - OVERLAP) {
      const piece = line.length <= LINE_READ ? line : line.slice(at, at + LINE_READ);
      const hit = PATTERNS.find((p) => {
        const m = p.re.exec(piece);
        return m !== null && (p.verify === undefined || p.verify(m[0]));
      });
      if (hit !== undefined) {
        found.push({ line: i + 1, what: hit.name });
        return;
      }
      if (line.length <= LINE_READ) return;
    }
  });
  return found;
}

/** The names of the patterns, for documentation and tests. */
export const SECRET_PATTERN_NAMES: readonly string[] = PATTERNS.map((p) => p.name);
