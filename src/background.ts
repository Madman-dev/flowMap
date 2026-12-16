// Service worker: clicking the toolbar icon opens the side panel.
// It never sees captured data; the panel talks to the tab directly.

try {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
} catch {
  // sidePanel unavailable (older Chrome): nothing to do.
}
