import { getTasks, removeTask, toggleTask } from "../state/task-store.js";

export function mountTaskList() {
  const container = document.getElementById("task-list");

  function render() {
    if (!container) return;
    container.replaceChildren();
    for (const task of getTasks()) {
      const card = document.createElement("div");
      card.className = `task-card${task.done ? " is-done" : ""}`;

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "btn-secondary";
      toggleBtn.textContent = task.done ? "Undo" : "Done";
      toggleBtn.addEventListener("click", async () => {
        await toggleTask(task.id);
        render();
      });

      const title = document.createElement("span");
      title.textContent = task.title;

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "btn-secondary";
      deleteBtn.textContent = "Delete";
      deleteBtn.addEventListener("click", () => {
        removeTask(task.id);
        render();
      });

      card.append(title, toggleBtn, deleteBtn);
      container.appendChild(card);
    }
  }

  render();
  return render;
}
