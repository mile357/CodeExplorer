export function mountNavBar(onNavigate) {
  const nav = document.getElementById("nav-bar");
  if (!nav) return;

  nav.querySelectorAll(".nav-link").forEach((button) => {
    button.addEventListener("click", () => {
      const route = button.dataset.route || "tasks";
      onNavigate(route);
    });
  });
}
