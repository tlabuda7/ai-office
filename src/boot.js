// First file the page loads. It starts the scene (src/main.js), unless the page is shown inside a
// frame on another site: there, a hidden copy of this page could be used to trick taps onto its
// buttons (a large download, "Forget our chats"). The page's <meta> policy cannot forbid framing and
// the host sends no header for it, so it is refused here, before anything else is loaded.

let framed = true;
try { framed = window.top !== window.self; } catch (err) { /* no access to the top window: framed */ }

if (framed) {
  const fail = document.getElementById('fail');
  if (fail) { fail.textContent = 'Open this page in its own tab to use it.'; fail.style.display = 'flex'; }
  for (const id of ['settings-btn', 'overlay']) { const el = document.getElementById(id); if (el) el.hidden = true; }
} else {
  import('./main.js').catch(err => {
    console.error(err);
    const fail = document.getElementById('fail');
    if (fail) fail.style.display = 'flex';
  });
}
