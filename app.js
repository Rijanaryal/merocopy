"use strict";

const subjects = ["Mathematics", "IIT", "C Programming", "Digital Logic", "Physics"];
const categories = ["Question 1", "Question 2", "Important", "Very Important", "Frequently Asked", "General", "Short Notes"];
const databaseName = "studynest-browser-notes";
const databaseVersion = 1;
const noteStore = "notes";
const accessCode = "0489";
const state = {
  notes: [],
  subject: subjects[0],
  category: "All",
  query: "",
  activeId: null,
  editorOpen: false,
  expandedAnswer: false,
  mobileNav: false,
  theme: "dark",
  unlocked: false,
  storageError: ""
};
let databasePromise;
let toastTimer;

function openDatabase() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("This browser does not support local IndexedDB storage."));
  }
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = window.indexedDB.open(databaseName, databaseVersion);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(noteStore)) {
        database.createObjectStore(noteStore, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error || new Error("Could not open browser storage."));
    request.onblocked = () => reject(new Error("Close other StudyNest tabs to finish updating local storage."));
  });
  databasePromise.catch(() => { databasePromise = null; });
  return databasePromise;
}

async function runStoreRequest(mode, makeRequest) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(noteStore, mode);
    let result;
    let requestError;
    const request = makeRequest(transaction.objectStore(noteStore));
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => { requestError = request.error; };
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(requestError || transaction.error || new Error("Browser storage request failed."));
    transaction.onabort = () => reject(requestError || transaction.error || new Error("Browser storage transaction was cancelled."));
  });
}

function getAllNotes() {
  return runStoreRequest("readonly", store => store.getAll());
}

function saveNote(note) {
  return runStoreRequest("readwrite", store => store.put(note));
}

function saveNotes(notes) {
  return runStoreRequest("readwrite", store => {
    const requests = notes.map(note => store.put(note));
    return requests.length ? requests[requests.length - 1] : store.count();
  });
}

function removeNote(id) {
  return runStoreRequest("readwrite", store => store.delete(id));
}

function createId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `note-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeNote(value, preserveId = false) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (!subjects.includes(value.subject) || !categories.includes(value.category)) return null;
  if (typeof value.topic !== "string" || value.topic.length > 300) return null;
  if (typeof value.question !== "string" || !value.question.trim() || value.question.length > 10000) return null;
  if (typeof value.answer !== "string" || !value.answer.trim() || value.answer.length > 200000) return null;
  const id = preserveId && typeof value.id === "string" && value.id.trim() && value.id.length <= 128 ? value.id : createId();
  const updated = typeof value.updated_at === "string" && !Number.isNaN(Date.parse(value.updated_at))
    ? new Date(value.updated_at).toISOString()
    : new Date().toISOString();
  return {
    id,
    subject: value.subject,
    topic: value.topic,
    question: value.question,
    answer: value.answer,
    category: value.category,
    updated_at: updated
  };
}

async function importOlderBrowserNotes() {
  let saved;
  try {
    saved = localStorage.getItem("studynest-notes");
  } catch {
    throw new Error("Could not read notes saved by the earlier version. They were left untouched.");
  }
  if (!saved) return 0;

  let parsed;
  try {
    parsed = JSON.parse(saved);
  } catch {
    throw new Error("Older saved notes have invalid JSON and were left untouched.");
  }
  if (!Array.isArray(parsed) || parsed.length > 500) {
    throw new Error("Older saved notes have an invalid format and were left untouched.");
  }

  const normalized = parsed.map(note => normalizeNote(note, true));
  if (normalized.some(note => !note)) {
    throw new Error("Some older saved notes are invalid. The original browser copy was left untouched.");
  }
  const currentIds = new Set((await getAllNotes()).map(note => note.id));
  const seenIds = new Set();
  const notesToSave = normalized.filter(note => {
    if (currentIds.has(note.id) || seenIds.has(note.id)) return false;
    seenIds.add(note.id);
    return true;
  });
  await saveNotes(notesToSave);
  try {
    localStorage.removeItem("studynest-notes");
  } catch {
    throw new Error("Notes were imported, but the older browser copy could not be removed.");
  }
  return notesToSave.length;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function renderAnswer(value) {
  const delimiters = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+\$|\\\([\s\S]+?\\\))/g;
  let result = "";
  let cursor = 0;
  for (const match of value.matchAll(delimiters)) {
    const index = match.index;
    result += escapeHtml(value.slice(cursor, index));
    result += `<code class="math-source">${escapeHtml(match[0])}</code>`;
    cursor = index + match[0].length;
  }
  return result + escapeHtml(value.slice(cursor));
}

function getSubjectNotes(subject) {
  return state.notes.filter(note => note.subject === subject);
}

function getVisibleNotes() {
  const query = state.query.trim().toLocaleLowerCase();
  return getSubjectNotes(state.subject)
    .filter(note => {
      const inCategory = state.category === "All"
        || (state.category === "Priority" ? note.category === "Important" || note.category === "Very Important" : note.category === state.category);
      const text = `${note.topic} ${note.question} ${note.answer}`.toLocaleLowerCase();
      return inCategory && (!query || text.includes(query));
    })
    .sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at));
}

function renderSubjectNavigation() {
  document.querySelector("#subject-nav").innerHTML = subjects.map((subject, index) => {
    const count = getSubjectNotes(subject).length;
    const selected = state.subject === subject && state.category !== "Priority";
    return `<button class="subject-link${selected ? " current" : ""}" data-subject="${escapeHtml(subject)}"><span class="subject-dot dot-${index}"></span><span>${escapeHtml(subject)}</span><small>${count}</small></button>`;
  }).join("");
  document.querySelector("#important-nav").innerHTML = subjects.map((subject, index) => {
    const count = getSubjectNotes(subject).filter(note => note.category === "Important" || note.category === "Very Important").length;
    const selected = state.subject === subject && state.category === "Priority";
    return `<button class="subject-link important-subject-link${selected ? " current" : ""}" data-subject="${escapeHtml(subject)}" data-priority="true"><span class="subject-dot dot-${index}"></span><span>${escapeHtml(subject)}</span><small>${count}</small></button>`;
  }).join("");
}

function renderNoteCard(note) {
  const categoryClass = note.category === "Very Important" ? " very" : note.category === "Important" ? " important" : "";
  const formattedDate = new Date(note.updated_at).toLocaleDateString();
  return `<article class="note-card" data-action="read-note" data-id="${escapeHtml(note.id)}" tabindex="0">
    <div class="note-top"><span class="category-pill${categoryClass}">${escapeHtml(note.category)}</span><button class="more-btn" data-action="edit-note" data-id="${escapeHtml(note.id)}" title="Edit note" aria-label="Edit note">•••</button></div>
    <div class="note-topic">${escapeHtml(note.topic || "General topic")}</div>
    <h3>${escapeHtml(note.question)}</h3>
    <p>${escapeHtml(note.answer)}</p>
    <div class="note-footer"><span><span aria-hidden="true">▣</span> Open note</span><span>${escapeHtml(formattedDate)}</span></div>
  </article>`;
}

function renderNotes() {
  const subjectNotes = getSubjectNotes(state.subject);
  const visibleNotes = getVisibleNotes();
  const priorityCount = state.notes.filter(note => note.category === "Important" || note.category === "Very Important").length;
  document.querySelector("#nav-count").textContent = String(state.notes.length);
  document.querySelector("#total-count").textContent = String(state.notes.length);
  document.querySelector("#subject-count").textContent = String(subjects.length);
  document.querySelector("#priority-count").textContent = String(priorityCount);
  document.querySelector("#current-subject").textContent = state.subject;
  document.querySelector("#subject-heading").textContent = state.subject;
  document.querySelector("#category-filter").value = state.category;
  document.querySelector("#search-input").value = state.query;
  const clearSearch = document.querySelector('[data-action="clear-search"]');
  clearSearch.hidden = !state.query;
  document.querySelector("#notes-meta").textContent = `${visibleNotes.length} ${visibleNotes.length === 1 ? "note" : "notes"} in ${state.subject}`;
  document.querySelector("#notes-grid").innerHTML = visibleNotes.map(renderNoteCard).join("");
  const empty = document.querySelector("#empty-state");
  empty.hidden = visibleNotes.length > 0;
  const isFiltered = Boolean(state.query) || state.category !== "All";
  document.querySelector("#empty-title").textContent = isFiltered ? "No matching notes" : `Your ${state.subject} notebook is ready`;
  document.querySelector("#empty-copy").textContent = isFiltered
    ? "Try another search or change the category filter."
    : "Start by adding a question and its answer. Your revision library grows from here.";
  empty.querySelector('[data-action="new-note"]').hidden = isFiltered;
  if (subjectNotes.length === 0 && !isFiltered) {
    document.querySelector("#empty-copy").textContent = "Start by adding a question and its answer. Your revision library grows from here.";
  }
}

function renderModal() {
  const root = document.querySelector("#modal-root");
  if (state.editorOpen) {
    const editingNote = state.activeId ? state.notes.find(note => note.id === state.activeId) : null;
    const draft = editingNote || { subject: state.subject, topic: "", question: "", answer: "", category: "Important" };
    root.innerHTML = `<div class="modal-backdrop" data-action="close-backdrop">
      <section class="modal editor-modal" role="dialog" aria-modal="true" aria-labelledby="editor-title">
        <div class="modal-head"><div><div class="eyebrow">${editingNote ? "UPDATE YOUR KNOWLEDGE" : "ADD TO YOUR LIBRARY"}</div><h2 id="editor-title">${editingNote ? "Edit note" : "Create a note"}</h2></div><button class="icon-btn" data-action="close-modal" aria-label="Close">×</button></div>
        <form id="note-form"><div class="form-grid">
          <label>Subject<select name="subject">${subjects.map(subject => `<option${subject === draft.subject ? " selected" : ""}>${escapeHtml(subject)}</option>`).join("")}</select></label>
          <label>Category<select name="category">${categories.map(category => `<option${category === draft.category ? " selected" : ""}>${escapeHtml(category)}</option>`).join("")}</select></label>
          <label class="full">Topic / chapter<input name="topic" maxlength="300" value="${escapeHtml(draft.topic)}" placeholder="e.g. Matrices, Boolean algebra, Loops..."></label>
          <label class="full">Question <span class="required">*</span><textarea name="question" rows="3" maxlength="10000" required placeholder="Write the question exactly as you want to revise it...">${escapeHtml(draft.question)}</textarea></label>
          <label class="full">Answer / notes <span class="required">*</span><textarea name="answer" rows="8" maxlength="200000" required placeholder="Paste your answer here. You can include definitions, steps, examples and key points...">${escapeHtml(draft.answer)}</textarea></label>
        </div><div class="modal-actions"><button class="secondary-btn" type="button" data-action="close-modal">Cancel</button><button class="primary-btn" type="submit">Save note</button></div></form>
      </section>
    </div>`;
    return;
  }

  const note = state.activeId ? state.notes.find(item => item.id === state.activeId) : null;
  if (!note) {
    root.innerHTML = "";
    return;
  }
  root.innerHTML = `<div class="modal-backdrop${state.expandedAnswer ? " answer-expanded-backdrop" : ""}" data-action="close-backdrop">
    <section class="modal read-modal${state.expandedAnswer ? " read-modal-expanded" : ""}" role="dialog" aria-modal="true" aria-labelledby="reader-title">
      <div class="modal-head"><div><span class="category-pill">${escapeHtml(note.category)}</span><div class="note-topic read-topic">${escapeHtml(note.subject)} / ${escapeHtml(note.topic || "General")}</div><h2 id="reader-title">${escapeHtml(note.question)}</h2></div>
        <div class="read-controls"><button class="icon-btn" data-action="expand-answer" title="${state.expandedAnswer ? "Exit full screen" : "Show answer full screen"}" aria-label="${state.expandedAnswer ? "Exit full screen" : "Show answer full screen"}">${state.expandedAnswer ? "↙" : "↗"}</button><button class="icon-btn" data-action="close-modal" aria-label="Close answer">×</button></div>
      </div>
      <div class="answer-content">${renderAnswer(note.answer)}</div>
      <div class="modal-actions"><button class="danger-btn" data-action="delete-note" data-id="${escapeHtml(note.id)}">Delete</button><div class="action-spacer"></div><button class="secondary-btn" data-action="close-modal">Close</button><button class="primary-btn" data-action="edit-note" data-id="${escapeHtml(note.id)}">Edit note</button></div>
    </section>
  </div>`;
}

function render() {
  document.querySelector("#app").classList.toggle("light", state.theme === "light");
  document.querySelector("#app").classList.toggle("dark", state.theme !== "light");
  document.querySelector("#app").inert = !state.unlocked;
  document.querySelector("#theme-icon").textContent = state.theme === "dark" ? "☼" : "☾";
  document.querySelector("#sidebar").classList.toggle("show", state.mobileNav);
  document.querySelector(".scrim").hidden = !state.mobileNav;
  document.querySelector("#storage-title").textContent = state.storageError ? "Storage unavailable" : "Local notes";
  document.querySelector("#storage-status").textContent = state.storageError ? "Browser storage needs attention" : "Private to this device";
  renderSubjectNavigation();
  renderNotes();
  renderModal();
  renderAccess();
}

function renderAccess() {
  const root = document.querySelector("#access-root");
  const app = document.querySelector("#app");
  app.inert = !state.unlocked;
  if (state.unlocked) {
    root.innerHTML = "";
    return;
  }
  root.innerHTML = `<div class="access-backdrop">
    <section class="access-card" role="dialog" aria-modal="true" aria-labelledby="access-title">
      <div class="brand-icon access-mark" aria-hidden="true">✦</div>
      <div class="eyebrow">YOUR LOCAL STUDY SPACE</div>
      <h1 id="access-title">Enter your code</h1>
      <p>Type your 4-digit code to open notes saved in this browser.</p>
      <form id="access-form">
        <label for="access-code">Access code</label>
        <input id="access-code" name="code" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required>
        <p class="access-error" id="access-error" role="alert" hidden></p>
        <button class="primary-btn" type="submit">Open my notes</button>
      </form>
      <p class="access-warning">This is only a simple screen lock. The code is in this page's JavaScript; it does not encrypt notes or sync them to other devices.</p>
    </section>
  </div>`;
  const input = document.querySelector("#access-code");
  input.focus();
}

function unlockWithCode(event) {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const input = form.elements.namedItem("code");
  if (!(input instanceof HTMLInputElement)) return;
  if (input.value !== accessCode) {
    const error = document.querySelector("#access-error");
    error.textContent = "That code is not correct. Try again.";
    error.hidden = false;
    input.select();
    return;
  }
  state.unlocked = true;
  try {
    sessionStorage.setItem("studynest-unlocked", "yes");
  } catch {
    showToast("Notes are open for this tab, but this browser could not remember the unlocked state.");
  }
  render();
  showToast("Your notes are open on this browser.");
}

function showToast(message) {
  const root = document.querySelector("#toast-root");
  root.innerHTML = `<div class="toast" role="status">${escapeHtml(message)}<button data-action="dismiss-toast" aria-label="Dismiss">×</button></div>`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { root.innerHTML = ""; }, 4200);
}

function setTheme(theme) {
  state.theme = theme;
  try {
    localStorage.setItem("studynest-theme", theme);
  } catch {
    showToast("Theme changed, but this browser could not save the preference.");
  }
  render();
}

function openEditor(note = null) {
  state.activeId = note ? note.id : null;
  state.editorOpen = true;
  state.expandedAnswer = false;
  renderModal();
  const firstField = document.querySelector("#note-form [name='subject']");
  if (firstField) firstField.focus();
}

async function handleSave(event) {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const formData = new FormData(form);
  const normalized = normalizeNote({
    id: state.activeId || createId(),
    subject: formData.get("subject"),
    topic: formData.get("topic"),
    question: formData.get("question"),
    answer: formData.get("answer"),
    category: formData.get("category"),
    updated_at: new Date().toISOString()
  }, true);
  if (!normalized) {
    showToast("Check the note fields and try again. Both question and answer are required.");
    return;
  }
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  submit.textContent = "Saving...";
  try {
    await saveNote(normalized);
    state.notes = await getAllNotes();
    state.subject = normalized.subject;
    state.category = "All";
    state.query = "";
    state.activeId = null;
    state.editorOpen = false;
    render();
    showToast("Note saved in this browser.");
  } catch (error) {
    submit.disabled = false;
    submit.textContent = "Save note";
    showToast(error instanceof Error ? error.message : "Could not save this note.");
  }
}

async function handleDelete(id) {
  if (!window.confirm("Delete this note permanently from this browser?")) return;
  try {
    await removeNote(id);
    state.notes = await getAllNotes();
    state.activeId = null;
    state.expandedAnswer = false;
    render();
    showToast("Note deleted.");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not delete this note.");
  }
}

function exportNotes() {
  const file = new Blob([JSON.stringify(state.notes, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `studynest-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("Notes backup downloaded.");
}

async function importNotesFile(event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    if (file.size > 50 * 1024 * 1024) throw new Error("The backup file is too large to import.");
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed) || parsed.length > 500) throw new Error("Choose a valid StudyNest backup with no more than 500 notes.");
    const normalized = parsed.map(note => normalizeNote(note, true));
    if (normalized.some(note => !note)) throw new Error("The backup contains invalid notes. Nothing was imported.");
    const existingIds = new Set(state.notes.map(note => note.id));
    const seenIds = new Set();
    const toImport = normalized.filter(note => {
      if (existingIds.has(note.id) || seenIds.has(note.id)) return false;
      seenIds.add(note.id);
      return true;
    });
    await saveNotes(toImport);
    state.notes = await getAllNotes();
    render();
    showToast(`${toImport.length} ${toImport.length === 1 ? "note" : "notes"} imported.`);
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not import this backup.");
  } finally {
    input.value = "";
  }
}

document.addEventListener("click", async event => {
  if (!(event.target instanceof Element)) return;
  const actionElement = event.target.closest("[data-action]");
  if (actionElement) {
    const { action, id } = actionElement.dataset;
    switch (action) {
      case "new-note":
        openEditor();
        return;
      case "edit-note": {
        const note = state.notes.find(item => item.id === id);
        if (note) openEditor(note);
        return;
      }
      case "read-note":
        state.activeId = id;
        state.expandedAnswer = false;
        renderModal();
        return;
      case "delete-note":
        await handleDelete(id);
        return;
      case "close-modal":
        if (state.editorOpen) state.editorOpen = false;
        else state.activeId = null;
        state.expandedAnswer = false;
        renderModal();
        return;
      case "close-backdrop":
        if (event.target === actionElement) {
          state.editorOpen = false;
          state.activeId = null;
          state.expandedAnswer = false;
          renderModal();
        }
        return;
      case "expand-answer":
        state.expandedAnswer = !state.expandedAnswer;
        renderModal();
        return;
      case "toggle-theme":
        setTheme(state.theme === "dark" ? "light" : "dark");
        return;
      case "open-menu":
        state.mobileNav = true;
        render();
        return;
      case "close-menu":
        state.mobileNav = false;
        render();
        return;
      case "clear-search":
        state.query = "";
        document.querySelector("#search-input").value = "";
        renderNotes();
        return;
      case "dismiss-toast":
        document.querySelector("#toast-root").innerHTML = "";
        window.clearTimeout(toastTimer);
        return;
      case "export-notes":
        exportNotes();
        return;
      case "choose-import":
        document.querySelector("#backup-file").click();
        return;
      case "lock-notes":
        state.unlocked = false;
        state.editorOpen = false;
        state.activeId = null;
        state.expandedAnswer = false;
        try {
          sessionStorage.removeItem("studynest-unlocked");
        } catch {
          showToast("Could not clear this tab's unlocked state.");
        }
        renderAccess();
        return;
    }
  }

  const subjectButton = event.target.closest("[data-subject]");
  if (subjectButton) {
    state.subject = subjectButton.dataset.subject;
    state.category = subjectButton.dataset.priority === "true" ? "Priority" : "All";
    state.mobileNav = false;
    render();
  }
});

document.addEventListener("input", event => {
  if (event.target && event.target.id === "search-input") {
    state.query = event.target.value;
    renderNotes();
  }
});

document.addEventListener("change", event => {
  if (event.target && event.target.id === "category-filter") {
    state.category = event.target.value;
    renderNotes();
  }
});

document.addEventListener("submit", event => {
  if (event.target && event.target.id === "note-form") void handleSave(event);
  if (event.target && event.target.id === "access-form") unlockWithCode(event);
});

document.addEventListener("change", event => {
  if (event.target && event.target.id === "backup-file") void importNotesFile(event);
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    if (state.editorOpen || state.activeId) {
      state.editorOpen = false;
      state.activeId = null;
      state.expandedAnswer = false;
      renderModal();
    } else if (state.mobileNav) {
      state.mobileNav = false;
      render();
    }
  }
  if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLElement && event.target.matches(".note-card")) {
    event.preventDefault();
    state.activeId = event.target.dataset.id;
    renderModal();
  }
});

async function start() {
  try {
    state.unlocked = sessionStorage.getItem("studynest-unlocked") === "yes";
  } catch {
    state.unlocked = false;
  }
  renderAccess();

  try {
    const savedTheme = localStorage.getItem("studynest-theme");
    if (savedTheme === "light" || savedTheme === "dark") state.theme = savedTheme;
  } catch {
    showToast("Theme preference could not be loaded.");
  }

  try {
    state.notes = await getAllNotes();
  } catch (error) {
    state.storageError = error instanceof Error ? error.message : "Browser storage could not be opened.";
    render();
    showToast(state.storageError);
    return;
  }
  try {
    const imported = await importOlderBrowserNotes();
    if (imported) showToast(`${imported} older ${imported === 1 ? "note was" : "notes were"} imported.`);
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Could not import older browser notes.");
  }
  try {
    state.notes = await getAllNotes();
  } catch (error) {
    state.storageError = error instanceof Error ? error.message : "Browser storage could not be opened.";
  }
  render();
  if (state.storageError) showToast(state.storageError);
}

void start();
