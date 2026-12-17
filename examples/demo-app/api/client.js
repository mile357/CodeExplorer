export async function createTask(task) {
  return Promise.resolve({ ok: true, endpoint: "POST /api/tasks", data: task });
}

export async function patchTask(id, patch) {
  return Promise.resolve({ ok: true, endpoint: `PATCH /api/tasks/${id}`, data: patch });
}

export async function syncWorkspace(payload) {
  return Promise.resolve({ ok: true, endpoint: "POST /api/sync", count: payload.tasks.length });
}

export async function exportBundle(payload) {
  return Promise.resolve({ ok: true, endpoint: "GET /api/export", bytes: JSON.stringify(payload).length });
}
