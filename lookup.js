// Dictionary lookup and translation. Runs in the offscreen document.

const cache = new Map();
function cached(key, fn) {
  if (cache.has(key)) return cache.get(key);
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  const p = fn();
  cache.set(key, p);
  p.catch(() => cache.delete(key)); // never remember a network failure
  return p;
}

async function getJSON(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(9000), credentials: "omit" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return r.json();
}

const clean = (s) => (s || "").replace(/\s+/g, " ").replace(/\s+([,.;])/g, "$1").trim();
const uniq = (a) => [...new Set(a.filter(Boolean))];

// ---------------------------------------------------------------- Wiktionary

// Headings that don't match the name the browser gives the language.
const LANGUAGE_ALIASES = {
  zh: ["漢語", "汉语", "中文", "漢字", "官話", "chinese", "chinois", "chino", "chinesisch", "mandarin"],
  ar: ["عربية"],
};

function languageNames(edition, lang) {
  const names = [...(LANGUAGE_ALIASES[lang] || [])];
  try {
    names.push(new Intl.DisplayNames([edition], { type: "language" }).of(lang));
  } catch {}
  return uniq(names.map((n) => n?.toLowerCase()));
}

const KINDS = [
  ["trans", /translation|traduction|tradu[cç]|traduzion|übersetzung|vertaling|översättning|tłumacz|перевод|翻訳|訳語|翻译|翻譯|譯文|번역|ترجم|çeviri/i],
  ["skip", /antonym|antónim|antonim|antônim|contrari|gegenw|антоним|対義|反义|반의|أضداد|karşıt|zıt/i],
  ["syn", /synon|sinón|sinon|sinôn|синоним|類義|類語|同義|同义|近义|近義|유의어|비슷한|مرادف|eş anlam/i],
  ["example", /beispiele|przykłady/i],
  ["skip", /etym|etim|herkunft|этимолог|語源|语源|詞源|词源|어원|köken|pronun|pronon|aussprache|uitspraak|uttal|произнош|発音|发音|發音|발음|söyleniş|reference|referenc|références|quellen|riferimenti|källor|kaynak|библиограф|see also|voir aussi|véase|siehe|ver também|zie ook|deriv|dériv|abgeleit|afgeleid|производн|родствен|related|apparent|locuc|expres|wortbildung|proverb|further reading|anagram|usage notes|conjugat|declin|inflection|морфолог|семантические|фразеолог|gallery|hyphenation|sillabazione|関連|派生|참고|파생|합성|tureme|deyim|atasöz|変化|活用|nota|kolokac|składnia|wymowa|odmiana|frazeolog|pokrewn|hiperonim|hiponim|гиперон|гипон|согипоним|холоним|мероним|библиография/i],
];
const kindOf = (title) => KINDS.find(([, re]) => re.test(title))?.[0] || "def";

const headingOf = (el) =>
  /^H[1-6]$/.test(el.tagName) ? el : el.classList.contains("mw-heading") ? el.querySelector("h1,h2,h3,h4,h5,h6") : null;

const EXAMPLES = "ul, dl, .example, .h-usage-example, .h-quotation, .citation-whole, .example-block, .ejemplo";
const NYMS = ".nyms, .synonym, .antonym";

const ANNOTATION = /^[\p{L} ]{2,22}:/u; // "Uso: …", "Antónimo: …"

function linkedWords(el) {
  const out = [];
  for (const a of el.querySelectorAll("a")) {
    const t = clean(a.textContent);
    const parenthesised = a.closest("sup, small, i.cleaner, .sources, .emploi, .short-container, .ib-content, .qualifier-content");
    if (clean(el.textContent).includes(`(${t})`)) continue; // a usage label such as "(Familier)"
    if (t && t.length > (/\p{Script=Latin}/u.test(t) ? 1 : 0) && t.length < 40 && !/\.$|[:→\[\]()↑\d]/.test(t) && !parenthesised) out.push(t);
  }
  return out;
}

function exampleText(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll(".sources, .tiret, .cited-source, .e-translation, .e-transliteration, .tr, ul, sup, rt, rp").forEach((n) => n.remove());
  const main = c.querySelector(".e-example, .e-quotation, q, bdi") || c;
  return clean(main.textContent).replace(/^(\[[\d\-–, a-z]*\]|\(\d[\d.\-–, ]*\))\s*/, "").replace(/^[•◆▸:]\s*/, "").replace(/\s*\[[文現官][^\]]*\].*$/, "");
}

const goodExample = (t) => t.length > 6 && t.length < 260;

function readSense(li, defs) {
  const c = li.cloneNode(true);
  const synonyms = [];
  c.querySelectorAll(NYMS).forEach((n) => {
    if (n.classList.contains("synonym")) synonyms.push(...linkedWords(n));
    n.remove();
  });
  const subsenses = [...c.querySelectorAll(":scope > ol > li")];
  c.querySelectorAll(":scope > ol").forEach((n) => n.remove());

  const examples = [];
  for (const block of c.querySelectorAll(EXAMPLES)) {
    if (!c.contains(block)) continue; // already removed with its parent
    const items = block.matches("ul, dl") ? [...block.children] : [block];
    for (const it of items) {
      const text = exampleText(it);
      if (/^(sinónimos?|eş anlamlıları|synonyms?):/i.test(text)) synonyms.push(...linkedWords(it));
      else if (!ANNOTATION.test(text)) examples.push(text.replace(/^ejemplos?:\s*/i, ""));
    }
    block.remove();
  }
  c.querySelectorAll("sup, .maintenance-line, .HQToggle, table, figure, rt, rp").forEach((n) => n.remove());
  // ru: "definition ◆ example"
  const [text, ...inline] = clean(c.textContent).split("◆");
  for (const x of inline) if (!/отсутствует пример/i.test(x)) examples.push(clean(x));

  const def = clean(text).replace(/^(\[[\d\-–, a-z]*\]|\(\d[\d.]*\))\s*/, "");
  if (/\p{L}/u.test(def)) defs.push({ text: def, examples: examples.filter(goodExample).slice(0, 3), synonyms });
  subsenses.forEach((s) => readSense(s, defs));
}

/** Turns one Wiktionary page into data for language `lang`, or null when the page has none. */
function parsePage(html, edition, lang, native) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("style, script, .mw-editsection, .toc, #toc, .reference, ol.references, .mw-references-wrap, .noprint.NavHead").forEach((n) => n.remove());
  const root = doc.querySelector(".mw-parser-output") || doc.body;
  const blocks = [...root.children].flatMap((b) => (b.tagName === "SECTION" ? [...b.children] : [b]));

  const names = languageNames(edition, lang);
  const start = blocks.findIndex((b) => {
    const h = headingOf(b);
    return h && +h.tagName[1] <= 3 && names.some((n) => h.textContent.toLowerCase().includes(n));
  });
  if (start < 0) return null;
  const level = headingOf(blocks[start]).tagName;

  const page = { groups: [], synonyms: [], translations: [], ipa: "", looseExamples: [] };
  const labelled = edition === "de" || edition === "pl"; // these mark sections with "Bedeutungen:" style labels
  let kind = labelled ? "skip" : "def";
  let pos = "";
  const addDefs = (defs) => {
    if (!defs.length) return;
    const last = page.groups.at(-1);
    if (last && last.pos === pos) last.defs.push(...defs);
    else page.groups.push({ pos, defs });
  };

  for (const b of blocks.slice(start + 1)) {
    const h = headingOf(b);
    if (h) {
      if (h.tagName <= level) break;
      const title = clean(h.textContent);
      kind = kindOf(title);
      if (edition === "ru" && /значение/i.test(title)) kind = "def";
      else if (kind === "def") pos = title.replace(/\s*[\d①-⑨]+$/, "");
      if (labelled && kind === "def") kind = "skip";
      continue;
    }
    if (!page.ipa) {
      const ipa = b.matches(".IPA, .API, .ipa, .AFI") ? b : b.querySelector(".IPA, .API, .ipa, .AFI, .fonipa");
      const t = clean(ipa?.textContent);
      if (t && t.length < 50 && !names.includes(t) && !/^(IPA|API|AFI)$/.test(t)) page.ipa = t.replace(/^[\\/\[]|[\\/\]]$/g, "");
    }
    const label = edition === "de" && b.tagName === "P" ? b : edition === "pl" ? b.querySelector("dt") : null;
    const labelText = clean(label?.textContent);
    if (labelText.length < 50 && /:$/.test(labelText)) {
      kind = /^(bedeutungen|znaczenia)/i.test(labelText) ? "def" : kindOf(labelText) === "def" ? "skip" : kindOf(labelText);
      if (b.tagName === "P" || !b.querySelector("dd")) continue;
    }

    if (kind === "trans") {
      const codes = native === "zh" ? ["zh", "cmn", "zh-Hans", "zh-Hant"] : native === "no" ? ["no", "nb"] : [native];
      for (const n of b.querySelectorAll(codes.map((c) => `[lang="${c}"]`).join())) {
        const t = clean(n.textContent);
        if (t && t.length < 50) page.translations.push(t);
      }
    } else if (kind === "syn") {
      page.synonyms.push(...linkedWords(b));
    } else if (kind === "example") {
      page.looseExamples.push(...[...b.querySelectorAll("dd, li")].map(exampleText));
    } else if (kind === "def") {
      const defs = [];
      if (b.tagName === "OL") {
        // Italian pages repeat the word first and nest the definitions below it.
        const nested = edition === "it" ? b.querySelectorAll(":scope > li > ul > li") : [];
        for (const li of nested.length ? nested : b.children) readSense(li, defs);
      }
      else if (b.tagName === "DL" && (labelled || edition === "es")) {
        for (const dd of b.querySelectorAll(":scope > dd")) readSense(dd, defs);
      } else if (edition === "es" && b.tagName === "UL" && page.groups.length) {
        const text = clean(b.textContent);
        if (/^sinónimo/i.test(text)) page.synonyms.push(...linkedWords(b));
        else if (/^ejemplo/i.test(text)) page.looseExamples.push(text.replace(/^ejemplos?:\s*/i, ""));
      }
      addDefs(defs);
    }
  }
  for (const g of page.groups) for (const d of g.defs) page.synonyms.push(...d.synonyms);
  page.synonyms = uniq(page.synonyms);
  page.translations = uniq(page.translations);
  page.looseExamples = uniq(page.looseExamples).filter(goodExample);
  return page.groups.length ? page : null;
}

const pageHTML = (edition, title) =>
  cached(`w|${edition}|${title}`, async () => {
    const q = new URLSearchParams({ action: "parse", page: title, prop: "text", redirects: "1", format: "json", formatversion: "2", origin: "*" });
    const j = await getJSON(`https://${edition}.wiktionary.org/w/api.php?${q}`);
    return j?.parse?.text || null;
  });

async function wiktionary(edition, word, lang, native) {
  const html = await pageHTML(edition, word);
  if (!html) return null;
  const page = parsePage(html, edition, lang, native);
  if (!page) return null;
  // Japanese pages for a kanji spelling only point to the kana entry.
  const kana = edition === "ja" && page.groups[0].defs[0].text.match(/^「?([\p{Script=Hiragana}ー]+)」?の漢字/u)?.[1];
  if (kana && kana !== word) return (await wiktionary(edition, kana, lang, native)) || page;
  // English keeps the translations of common words on a separate page.
  if (native !== lang && edition === "en" && html.includes(`${encodeURIComponent(word)}/translations`)) {
    const sub = await pageHTML(edition, `${word}/translations`).catch(() => null);
    if (sub) {
      const doc = new DOMParser().parseFromString(sub, "text/html");
      const more = [...doc.querySelectorAll(`[lang="${native}"]`)].map((n) => clean(n.textContent)).filter((t) => t && t.length < 50);
      page.translations = uniq([...more, ...page.translations]);
    }
  }
  if (page.ipa === word) page.ipa = "";
  page.url = `https://${edition}.wiktionary.org/wiki/${encodeURIComponent(word)}`;
  return page;
}

// ------------------------------------------------------- freedictionaryapi.com
// Wiktionary data with English definitions. Tells us which base word an
// inflected form belongs to, and fills in where the native page falls short.

const freeDictionary = (word, lang) =>
  cached(`f|${lang}|${word}`, async () => {
    const j = await getJSON(`https://freedictionaryapi.com/api/v1/entries/${lang}/${encodeURIComponent(word)}`);
    return j?.entries?.length ? j : null;
  });

function baseWord(sense, word) {
  if (!sense?.tags?.includes("form of") || /verbal noun|obsolete|archaic/i.test(sense.definition)) return null;
  const m = sense.definition.match(/^.*\bof ([^:;,(“"]+)/);
  const base = clean(m?.[1]).replace(/\.$/, "");
  return base && base !== word ? { base, note: clean(m[0].slice(0, m[0].lastIndexOf(" of "))) } : null;
}

function fromFreeDictionary(fd) {
  const examples = (s) => uniq([...s.examples, ...s.quotes.map((q) => q.text)]).filter(goodExample).slice(0, 2);
  return {
    groups: fd.entries.map((e) => ({
      pos: e.partOfSpeech,
      defs: e.senses.map((s) => ({ text: s.definition, examples: examples(s) })),
    })),
    synonyms: uniq(fd.entries.flatMap((e) => [...e.synonyms, ...e.senses.flatMap((s) => s.synonyms)])),
    ipa: (fd.entries.flatMap((e) => e.pronunciations).find((p) => p.type === "ipa")?.text || "").replace(/^[/\[]|[/\]]$/g, ""),
    url: fd.source?.url,
  };
}

// --------------------------------------------------------------- Translation

const translators = new Map();
/** Chrome's on-device translator, only when its language pack is already installed. */
async function onDevice(text, from, to) {
  if (!("Translator" in self)) return null;
  try {
    const pair = { sourceLanguage: from, targetLanguage: to };
    if ((await Translator.availability(pair)) !== "available") return null;
    const key = `${from}|${to}`;
    if (!translators.has(key)) translators.set(key, await Translator.create(pair));
    return clean(await translators.get(key).translate(text));
  } catch {
    return null;
  }
}

const myMemory = (text, from, to) =>
  cached(`m|${from}|${to}|${text}`, async () => {
    const code = (l) => (l === "zh" ? "zh-CN" : l);
    const q = new URLSearchParams({ q: text.slice(0, 480), langpair: `${code(from)}|${code(to)}` });
    const j = await getJSON(`https://api.mymemory.translated.net/get?${q}`);
    if (j?.quotaFinished || Number(j?.responseStatus) !== 200) throw new Error("The free translation limit for today is used up");
    const t = new DOMParser().parseFromString(j.responseData.translatedText || "", "text/html").body.textContent;
    return clean(t);
  });

async function translate({ text, lang, native }) {
  if (lang === native) return { text: "" };
  return { text: (await onDevice(text, lang, native)) ?? (await myMemory(text, lang, native)) };
}

// -------------------------------------------------------------------- Lookup

async function lookup({ candidates, lang, native }) {
  const failures = [];
  const attempt = (p) => p.catch((e) => (failures.push(e), null));

  for (const word of candidates) {
    let [own, fd] = await Promise.all([
      attempt(wiktionary(lang, word, lang, native)),
      attempt(freeDictionary(word, lang)),
    ]);
    if (!own && !fd) continue;

    // "mangeait" → "manger": the base word has the real definition.
    const forms = (fd?.entries || []).map((e) => baseWord(e.senses[0], word));
    let lemma = word;
    let note = "";
    if (forms[0]) {
      const { base } = forms[0];
      const [ownBase, fdBase] = await Promise.all([
        attempt(wiktionary(lang, base, lang, native)),
        attempt(freeDictionary(base, lang)),
      ]);
      if (ownBase || fdBase) {
        [own, fd, lemma, note] = [ownBase, fdBase, base, forms[0].note];
      }
    }

    const extra = fd && fromFreeDictionary(fd);
    const main = own || extra;
    let translations = own?.translations || [];
    let machine = false;
    if (lang !== native && !translations.length) {
      // A foreign word is explained in the user's language on their own Wiktionary.
      const theirs = await attempt(wiktionary(native, lemma, lang, native));
      translations = theirs?.groups[0].defs.map((d) => d.text).slice(0, 3) || [];
      if (!translations.length && native === "en" && extra) translations = extra.groups.flatMap((g) => g.defs.map((d) => d.text)).slice(0, 3);
      if (!translations.length) {
        const t = await attempt(translate({ text: lemma, lang, native }));
        if (t?.text) [translations, machine] = [[t.text], true];
      }
    }

    const groups = main.groups.map((g) => ({ pos: g.pos, defs: g.defs.slice(0, 4).map(({ text, examples }) => ({ text, examples })) })).slice(0, 4);
    let examples = groups.flatMap((g) => g.defs.flatMap((d) => d.examples));
    if (!examples.length) examples = own?.looseExamples || [];
    if (!examples.length && extra) examples = extra.groups.flatMap((g) => g.defs.flatMap((d) => d.examples));

    return {
      word,
      lemma,
      note,
      ipa: own?.ipa || extra?.ipa || "",
      groups,
      definitionLang: own ? lang : "en",
      synonyms: (own?.synonyms.length ? own.synonyms : extra?.synonyms || []).filter((s) => s !== lemma).slice(0, 10),
      translations: translations.slice(0, 6),
      machine,
      examples: uniq(examples).slice(0, 4),
      alsoFormOf: uniq(forms.map((f) => f?.base)).filter((b) => b !== lemma).slice(0, 3),
      url: main.url,
    };
  }

  if (failures.length) throw failures[0];
  // Names and slang: no entry anywhere, so offer a machine translation.
  const t = lang === native ? null : await attempt(translate({ text: candidates.at(-1), lang, native }));
  return { word: candidates.at(-1), lemma: candidates.at(-1), missing: true, translations: t?.text ? [t.text] : [], machine: true, groups: [], synonyms: [], examples: [], alsoFormOf: [] };
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.to !== "offscreen") return;
  const job = msg.type === "lookup" ? lookup(msg) : translate(msg);
  job.then(reply, (e) => reply({ error: e?.name === "TimeoutError" ? "The dictionary took too long to answer" : String(e?.message || e) }));
  return true;
});
