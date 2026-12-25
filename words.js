const $ = (id) => document.getElementById(id);
const names = new Intl.DisplayNames(["en"], { type: "language" });

const h = (tag, cls, ...kids) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  el.append(...kids.filter((k) => k != null && k !== ""));
  return el;
};
const inLang = (el, lang) => ((el.lang = lang), (el.dir = "auto"), el);

let words = []; // [storage key, entry], newest first
let shownLang = "";

async function load() {
  const all = await chrome.storage.local.get(null);
  words = Object.entries(all)
    .filter(([key]) => key.startsWith("word:"))
    .sort(([, a], [, b]) => b.savedAt - a.savedAt);

  const counts = {};
  for (const [, w] of words) counts[w.lang] = (counts[w.lang] || 0) + 1;
  if (!counts[shownLang]) shownLang = "";
  $("lang").replaceChildren(
    new Option(`All languages (${words.length})`, ""),
    ...Object.keys(counts)
      .map((c) => new Option(`${names.of(c)} (${counts[c]})`, c))
      .sort((a, b) => a.text.localeCompare(b.text)),
  );
  $("lang").value = shownLang;
  draw();
}

function draw() {
  const open = new Set([...document.querySelectorAll("details[open]")].map((d) => d.dataset.key));
  const query = $("search").value.trim().toLowerCase();
  const shown = words.filter(
    ([, w]) => (!shownLang || w.lang === shownLang) && [w.lemma, w.word, ...w.translations].some((t) => t.toLowerCase().includes(query)),
  );
  $("list").replaceChildren(...shown.map(([key, w]) => row(key, w, open.has(key))));
  $("empty").hidden = shown.length > 0;
  $("empty").textContent = words.length ? "No saved words match." : "No saved words yet. Click a word in a video’s subtitles, then choose Save on its card.";
}

function row(key, w, open) {
  const details = h(
    "details",
    "",
    h("summary", "", inLang(h("span", "word", w.lemma), w.lang), "  ", inLang(h("span", "trans", w.translations.slice(0, 3).join(", ")), w.native), "  ", h("span", "soft", names.of(w.lang))),
  );
  details.dataset.key = key;
  details.open = open;
  const body = h("div", "body");
  if (w.ipa) body.append(h("p", "soft", `/${w.ipa}/`));
  if (w.line) body.append(h("h2", "", "Where you saw it"), inLang(h("p", "", w.line), w.lang), h("p", "soft", w.title));
  for (const g of w.groups) {
    body.append(inLang(h("h2", "", g.pos || "Definition"), w.definitionLang), inLang(h("ol", "", ...g.defs.map((d) => h("li", "", d.text))), w.definitionLang));
  }
  if (w.synonyms.length) body.append(h("h2", "", "Synonyms"), inLang(h("p", "", w.synonyms.join(", ")), w.lang));
  if (w.examples.length) body.append(h("h2", "", "Examples"), ...w.examples.map((x) => inLang(h("p", "", x), w.lang)));
  const saved = h("p", "soft", `Saved ${new Date(w.savedAt).toLocaleDateString()}`);
  if (w.url) {
    const a = h("a", "", "Wiktionary");
    a.href = w.url;
    a.target = "_blank";
    a.rel = "noreferrer";
    saved.append(". Definition from ", a, ", CC BY-SA");
  }
  body.append(saved);
  details.append(body);

  const remove = h("button", "", "Remove");
  remove.ariaLabel = `Remove ${w.lemma}`;
  remove.onclick = async () => {
    await chrome.storage.local.remove(key);
    offerUndo(key, w);
  };
  return h("li", "", details, remove);
}

let undoTimer;
function offerUndo(key, w) {
  $("undo").firstElementChild.textContent = `Removed “${w.lemma}”`;
  $("undo").hidden = false;
  $("undo").lastElementChild.onclick = async () => {
    await chrome.storage.local.set({ [key]: w });
    $("undo").hidden = true;
  };
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => ($("undo").hidden = true), 8000);
}

$("lang").onchange = () => ((shownLang = $("lang").value), draw());
$("search").oninput = draw;
chrome.storage.onChanged.addListener((_changes, area) => area === "local" && load());
load();
