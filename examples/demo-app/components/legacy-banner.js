// Orphaned legacy component kept as an example of dead UI code.
export function renderLegacyBanner(message) {
  const banner = document.createElement("div");
  banner.className = "legacy-banner";
  banner.textContent = message;
  return banner;
}
