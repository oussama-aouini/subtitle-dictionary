const SOURCES = ["ar", "zh", "nl", "en", "fr", "de", "it", "ja", "ko", "pl", "pt", "ru", "es", "sv", "tr"];
const NATIVES = [...SOURCES, "bg", "bn", "ca", "cs", "da", "el", "fa", "fi", "he", "hi", "hr", "hu", "id", "no", "ro", "sk", "sr", "th", "uk", "ur", "vi"];

const $ = (id) => document.getElementById(id);
const names = new Intl.DisplayNames(["en"], { type: "language" });
const options = (codes) => codes.map((c) => new Option(names.of(c), c)).sort((a, b) => a.text.localeCompare(b.text));

const browserLanguage = navigator.language.split("-")[0];
const defaults = { enabled: true, pause: true, source: "auto", native: browserLanguage };

(async () => {
  const s = await chrome.storage.sync.get(defaults);
  $("native").append(...options([...new Set([...NATIVES, s.native])]));
  $("source").append(new Option("Detect automatically", "auto"), ...options(SOURCES));
  for (const id of ["enabled", "pause"]) {
    $(id).checked = s[id];
    $(id).onchange = () => chrome.storage.sync.set({ [id]: $(id).checked });
  }
  for (const id of ["native", "source"]) {
    $(id).value = s[id];
    $(id).onchange = () => (chrome.storage.sync.set({ [id]: $(id).value }), offerOffline());
  }
  offerOffline();
})();

const pair = () => ({ sourceLanguage: $("source").value, targetLanguage: $("native").value });

// Chrome can translate on the device once a language pack has been downloaded,
// and it only allows that download after a click.
async function offerOffline() {
  $("offline").hidden = true;
  const { sourceLanguage, targetLanguage } = pair();
  if (!("Translator" in self) || sourceLanguage === "auto" || sourceLanguage === targetLanguage) return;
  const state = await Translator.availability(pair()).catch(() => "unavailable");
  if (state === "unavailable") return;
  $("offline").hidden = false;
  $("download").hidden = state === "available";
  $("status").textContent = state === "available" ? "Offline translation is installed for these languages." : "Translates whole lines on this computer, with no daily limit.";
}

$("download").onclick = async () => {
  $("download").disabled = true;
  $("status").textContent = "Downloading. Keep this window open.";
  try {
    const t = await Translator.create({
      ...pair(),
      monitor: (m) => m.addEventListener("downloadprogress", (e) => ($("status").textContent = `Downloading: ${Math.round(e.loaded * 100)}%. Keep this window open.`)),
    });
    t.destroy();
    await offerOffline();
  } catch {
    $("status").textContent = "The download didn’t finish. Check your connection and try again.";
  }
  $("download").disabled = false;
};

chrome.storage.local.get(null).then((all) => {
  const count = Object.keys(all).filter((k) => k.startsWith("word:")).length;
  if (count) $("words").textContent = `Saved words (${count})`;
});
$("words").onclick = () => chrome.tabs.create({ url: "words.html" });
