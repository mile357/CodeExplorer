import { getTasks, markAllSynced } from "../state/task-store.js";
import { getNotes, markNotesExported } from "../state/note-store.js";
import { recordAuditEvent } from "../state/audit-log.js";
import { exportBundle, syncWorkspace } from "../api/client.js";

export function mountSyncToolbar(onTasksChanged) {
  const button = document.getElementById("sync-export-btn");
  const status = document.getElementById("sync-status");
  if (!button) return;

  button.addEventListener("click", async () => {
    const payload = { tasks: getTasks(), notes: getNotes() };
    await syncWorkspace(payload);
    await exportBundle(payload);
    markAllSynced();
    markNotesExported();
    recordAuditEvent("sync_and_export", payload.tasks.length);
    if (status) status.textContent = "Synced & exported all records.";
    onTasksChanged();
  });
}
