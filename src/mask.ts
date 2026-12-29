// Secret masking shared by every output path.
const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_\-]{16,}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bwhsec_[A-Za-z0-9]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_\-]{30,}/g,
  /\bya29\.[0-9A-Za-z_\-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  /\bnfp_[A-Za-z0-9]{20,}/g,
  /\bsbp_[A-Za-z0-9]{20,}/g,
  /\bnpm_[A-Za-z0-9]{20,}/g,
  /\bglpat-[A-Za-z0-9_\-]{20,}/g,
];
// NAME=value / "name": "value" where the name says key/token/secret/password.
const NAMED_SECRET =
  /\b([A-Za-z0-9_]*(?:api[_-]?key|apikey|secret|token|passw(?:or)?d|pwd|auth|credential|private[_-]?key|access[_-]?key)[A-Za-z0-9_]*)(["']?\s*[:=]\s*["']?)([^\s"'&,;)}\]]{8,})/gi;
const BEARER = /\b(Bearer|Basic|token)\s+([A-Za-z0-9._~+\/=\-]{16,})/gi;
// Quoted values may be short or hold spaces: PASSWORD="hunter2", "secret": "correct horse battery".
const NAMED_QUOTED =
  /\b([A-Za-z0-9_]*(?:api[_-]?key|apikey|secret|token|passw(?:or)?d|pwd|credential|private[_-]?key|access[_-]?key)[A-Za-z0-9_]*)((?:\\?["'])?\s*[:=]\s*)(\\?["'])([^"'\\\n]{4,}?)\3/gi;
// scheme://user:password@host: the password is replaced whole (it may be short), the user kept.
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/[^\s\/:@]+):([^\s\/@]+)@/gi;
// curl -u user:password, --user=user:password: a short password matches nothing else.
const USER_FLAG = /(\s(?:-u\s+|--user[\s=]+)["']?[^\s:"'\/]+):(?!\/\/)([^\s"']+)/g;
// High-entropy blobs: 32+ chars mixing upper, lower and digits (not uuids, paths or hex SHAs).
const BLOB = /[A-Za-z0-9+\/_\-]{32,}/g;

function mask(s: string): string { return s.slice(0, 4) + "…[masked]"; }
export function maskSecrets(text: string): string {
  let t = text;
  for (const re of SECRET_PATTERNS) t = t.replace(re, (m) => mask(m));
  t = t.replace(NAMED_SECRET, (_m, name, sep, value) =>
    /^\$|^<|^\{|^process\.env|^os\.environ|^\.\.\.$/.test(value) ? `${name}${sep}${value}` : `${name}${sep}${mask(value)}`);
  t = t.replace(NAMED_QUOTED, (m, name, sep, q, value) =>
    value.includes("…[masked]") || /^\$|^<|^\{|^process\.env|^os\.environ/.test(value) ? m : `${name}${sep}${q}${mask(value)}${q}`);
  t = t.replace(URL_USERINFO, (m, pre, pw) => (/^\$/.test(pw) || pw.includes("…[masked]") ? m : `${pre}:…[masked]@`));
  t = t.replace(USER_FLAG, (m, pre, pw) => (/^\$/.test(pw) || pw.includes("…[masked]") ? m : `${pre}:…[masked]`));
  t = t.replace(BEARER, (_m, kind, value) => `${kind} ${mask(value)}`);
  t = t.replace(BLOB, (m) =>
    /[A-Z]/.test(m) && /[a-z]/.test(m) && /\d/.test(m) && !m.includes("/") ? mask(m) : m);
  return t;
}
