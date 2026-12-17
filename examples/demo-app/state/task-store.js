import { createTask, patchTask } from "../api/client.js";

const tasks = [
  { id: "t1", title: "Wire up 2.5D layer planes", done: true, synced: true },
  { id: "t2", title: "Trace high fan-out sync button", done: false, synced: false },
];

export function getTasks() {
  return tasks.slice();
}

export async function addTask(title) {
  const item = { id: `t${Date.now()}`, title, done: false, synced: false };
  tasks.push(item);
  await createTask(item);
  return item;
}

export async function toggleTask(id) {
  const item = tasks.find((t) => t.id === id);
  if (!item) return null;
  item.done = !item.done;
  await patchTask(item.id, { done: item.done });
  return item;
}

export function removeTask(id) {
  const index = tasks.findIndex((t) => t.id === id);
  if (index >= 0) tasks.splice(index, 1);
}

export function markAllSynced() {
  for (const item of tasks) item.synced = true;
}
