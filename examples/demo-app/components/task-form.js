import { addTask } from "../state/task-store.js";

export function mountTaskForm(onTasksChanged) {
  const form = document.getElementById("task-form");
  const input = document.getElementById("task-input");
  if (!form || !input) return;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    await addTask(title);
    input.value = "";
    onTasksChanged();
  });
}
