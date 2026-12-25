// Routes requests from pages to the offscreen document, which has the DOM
// parser and on-device translator that a service worker lacks.
let creating;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: "offscreen.html",
      reasons: ["DOM_PARSER"],
      justification: "Parse dictionary pages into definitions, synonyms and examples.",
    })
    .finally(() => (creating = undefined));
  await creating;
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.to !== "background") return;
  ensureOffscreen()
    .then(() => chrome.runtime.sendMessage({ ...msg, to: "offscreen" }))
    .then(reply, (e) => reply({ error: String(e?.message || e) }));
  return true;
});
