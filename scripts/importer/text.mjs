// Turns an article's HTML into a flat list of headings, bullets and paragraphs. No dependencies.
import { extractIconRefs } from "../artwork-match.mjs";
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", times: "×", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", eacute: "é", hellip: "…" };
export function decode(s) {
  return String(s).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
const clean = s => decode(String(s).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

export function htmlToLines(html) {
  let h = String(html || "");
  const main = h.match(/<(main|article)\b[\s\S]*<\/\1>/i);
  if (main) h = main[0];
  h = h.replace(/<(script|style|nav|footer|header|aside|form|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  const out = [];
  const re = /<(h[1-4]|li|p|tr|figcaption)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(h))) {
    const tag = m[1].toLowerCase();
    let inner = m[2];
    if (tag === "tr") inner = inner.replace(/<\/t[dh]>/gi, " | ");
    if (tag === "li" || tag === "p") inner = inner.replace(/<(ul|ol)\b[\s\S]*?<\/\1>/gi, " ");
    // Leek Duck's "Tier 2 – Rank 25" headings hold their bonuses in plain blocks the list/paragraph scan skips: read what sits between this heading and the next.
    if (tag[0] === "h" && h.slice(m.index + m[0].length).search(/<h[1-6]\b/i) > 0 && /^(?:tier\s*\d+\W*)?\(?rank\s*\d+/i.test(clean(inner))) {
      const rest = h.slice(m.index + m[0].length), stop = rest.search(/<h[1-6]\b/i);
      const seg = stop < 0 ? rest.slice(0, 1500) : rest.slice(0, stop);
      const label = clean(inner);
      out.push({ t: "h", level: +tag[1], text: label });
      seg.split(/<\/(?:div|li|p|span|figcaption|td)>|<br\s*\/?>/i).map(clean).filter(x => x.length >= 6 && x.length <= 200).forEach(x => out.push({ t: "li", text: x }));
      continue;
    }
    const text = clean(inner).replace(/\s*\|[\s|]*$/, "").replace(/^\|\s*/, "");
    if (!text || text.length < 2) continue;
    if (tag[0] === "h") out.push({ t: "h", level: +tag[1], text });
    else {
      const line = { t: tag === "li" ? "li" : "p", text };
      // Costume identity is often only in the icon file name / alt text ("Pikachu wearing a sun crown"): keep it with the line.
      // Coded icons without a "wearing" alt ("Sun Crown Pikachu") are kept too; extractEncounters only uses them when the
      // exact form code is a known costume (see costumeCodes).
      const icons = tag === "li" ? extractIconRefs(m[2]).filter(r => r.label || r.code) : [];
      if (icons.length) line.icons = icons;
      out.push(line);
    }
  }
  return out;
}
export function pageTitle(html) {
  // og:title in either attribute order and either quote style; an apostrophe inside "..." is part of the title.
  const tag = (String(html).match(/<meta\b[^>]*\bproperty\s*=\s*(?:"og:title"|'og:title')[^>]*>/i) || [])[0];
  const content = tag && /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  const og = content ? (content[1] ?? content[2]) : "";
  const t = og || (String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
  // Site-name suffixes, including the official " — Pokémon GO" (em dash).
  return stripSiteSuffix(clean(t));
}
// Only a site name at the very end of the title: "Pokémon GO Tour - Pokémon GO Fest news" keeps its words.
export function stripSiteSuffix(title) {
  return String(title || "").replace(/\s*[|–—-]\s*(?:Leek Duck|Pokémon GO Hub|Pokemon GO Hub|Pokémon GO)\s*$/i, "");
}
