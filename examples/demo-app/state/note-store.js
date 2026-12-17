const notes = [
  { id: "n1", text: "Keep flows shallow and easy to trace.", exported: false },
];

export function getNotes() {
  return notes.slice();
}

export function appendNote(text) {
  const note = { id: `n${Date.now()}`, text, exported: false };
  notes.push(note);
  return note;
}

export function markNotesExported() {
  for (const note of notes) note.exported = true;
}
