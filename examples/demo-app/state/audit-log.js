const entries = [];

export function recordAuditEvent(action, itemCount) {
  const record = { action, itemCount, at: new Date().toISOString() };
  entries.push(record);
  return record;
}

export function getAuditLog() {
  return entries.slice();
}
