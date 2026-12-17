import { mountNavBar } from "./components/nav-bar.js";
import { mountTaskForm } from "./components/task-form.js";
import { mountTaskList } from "./components/task-list.js";
import { mountSyncToolbar } from "./components/sync-toolbar.js";
import { appendNote, getNotes } from "./state/note-store.js";

const VIEWS = ["tasks", "notes", "settings"];

export function navigateToView(route) {
  const target = VIEWS.includes(route) ? route : "tasks";
  for (const name of VIEWS) {
    const el = document.getElementById(`view-${name}`);
    if (el) el.classList.toggle("is-hidden", name !== target);
  }
  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.route === target);
  });
}

function mountNotesPanel() {
  const btn = document.getElementById("add-note-btn");
  const summary = document.getElementById("note-summary");
  if (!btn || !summary) return;
  btn.addEventListener("click", () => {
    appendNote(`Quick note #${getNotes().length + 1}`);
    summary.textContent = `${getNotes().length} notes saved locally.`;
  });
}

mountNavBar(navigateToView);
const renderList = mountTaskList();
mountTaskForm(renderList);
mountSyncToolbar(renderList);
mountNotesPanel();
