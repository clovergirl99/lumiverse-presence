// src/frontend.ts
var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
var CSS = `
.pr-root{color:var(--lumiverse-text);font:inherit;min-width:0;padding:12px;display:flex;flex-direction:column;gap:12px}
.pr-root *{box-sizing:border-box}.pr-root h3{font-size:14px;margin:0}.pr-root p{font-size:12px;line-height:1.6;margin:0;color:var(--lumiverse-text-muted,var(--lumiverse-text))}
.pr-root [hidden]{display:none!important}.pr-root .pr-check{display:grid;grid-template-columns:16px minmax(0,1fr);align-items:start;gap:6px}.pr-check input{margin:2px 0 0}
.pr-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.pr-row>strong{flex:1;font-size:13px}.pr-section{border:1px solid var(--lumiverse-border);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:9px;background:var(--lumiverse-bg-elevated,var(--lumiverse-bg))}
.pr-root button,.pr-root select,.pr-root input[type=number]{font:inherit;font-size:12px;min-height:30px;border:1px solid var(--lumiverse-border);border-radius:5px;color:var(--lumiverse-text);background:var(--lumiverse-fill-subtle,var(--lumiverse-bg));padding:4px 8px}
.pr-root button{cursor:pointer}.pr-root button:disabled{opacity:.5;cursor:wait}.pr-root button:focus-visible,.pr-chips button:focus-visible{outline:2px solid var(--lumiverse-primary);outline-offset:2px}
.pr-root label{font-size:12px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}.pr-root input[type=number]{width:78px}
.pr-person{display:grid;grid-template-columns:28px minmax(0,1fr);gap:8px;align-items:center;padding:5px 0}.pr-person>img,.pr-avatar{width:28px;height:28px;border-radius:50%;object-fit:cover}.pr-avatar{display:grid;place-items:center;background:var(--lumiverse-fill-subtle);font-size:12px}
.pr-person strong{font-size:12px;overflow-wrap:anywhere}.pr-person .pr-row{gap:5px;margin-top:5px}.pr-person select{max-width:100%;min-width:0}
.pr-message{border-top:1px solid var(--lumiverse-border);padding:9px 0;display:flex;flex-direction:column;gap:5px}.pr-preview{white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-size:12px;overflow-wrap:anywhere}
.pr-root .pr-error{color:var(--lumiverse-error,#b34356);white-space:pre-wrap}.pr-root .pr-primary{background:var(--lumiverse-primary);color:var(--lumiverse-primary-text,#fff)}
.pr-chips{display:flex;align-items:center;gap:3px;flex-wrap:wrap;max-width:100%;padding:3px 0}
.pr-chips button{width:23px;height:23px;min-width:23px;min-height:23px;padding:0;border:1px solid var(--lumiverse-border);border-radius:50%;background:var(--lumiverse-fill-subtle,var(--lumiverse-bg));color:var(--lumiverse-text);display:grid;place-items:center;cursor:pointer;font:inherit;font-size:10px;overflow:hidden;box-sizing:border-box}
.pr-chips button[aria-pressed=false]{opacity:.38;filter:grayscale(1)}.pr-chips img{width:100%;height:100%;object-fit:cover}.pr-chips svg{width:14px;height:14px}.pr-chips [data-edit]{opacity:1}
.pr-chips:not([data-expanded=true]) button[aria-pressed=false]{display:none}
@media(max-width:600px){.pr-root{padding:9px;gap:9px}.pr-section{padding:8px}.pr-chips button{width:27px;height:27px;min-width:27px;min-height:27px}}
`;
function el(tag, cls = "", text = "") {
  const n = document.createElement(tag);
  n.className = cls;
  n.textContent = text;
  return n;
}
function btn(text, fn) {
  const b = el("button", "", text);
  b.type = "button";
  b.onclick = fn;
  return b;
}
function setup(ctx) {
  const removeStyle = ctx.dom.addStyle(CSS), tab = ctx.ui.registerDrawerTab({ id: "presence", title: "Presence", shortName: "Presence", description: "Who was there, and what each group member remembers", iconSvg: ICON });
  let view = null, chatId = "", disposed = false, seq = 0, requestCount = 0, busy = false, error = "", timer;
  let modal = null, modalMessage = "";
  const root = el("div", "pr-root");
  tab.root.append(root);
  const pending = new Map;
  const injections = new Map;
  function rpc(id, action, offset) {
    return new Promise((resolve, reject) => {
      const requestId = Date.now().toString(36) + "-" + ++requestCount;
      const timeout = setTimeout(() => {
        pending.delete(requestId);
        reject(Error("Presence did not respond. Check extension permissions, then refresh."));
      }, 30000);
      pending.set(requestId, { resolve, reject, timer: timeout });
      ctx.sendToBackend({ type: "presence", requestId, chatId: id, action, offset });
    });
  }
  const off = ctx.onBackendMessage((raw) => {
    if (raw?.type === "presence-error" && raw.chatId === chatId) {
      error = raw.error;
      render();
      return;
    }
    if (raw?.type !== "presence-result")
      return;
    const item = pending.get(raw.requestId);
    if (!item)
      return;
    clearTimeout(item.timer);
    pending.delete(raw.requestId);
    raw.error ? item.reject(Error(raw.error)) : item.resolve(raw.data);
  });
  function clearChips() {
    for (const wrapper of injections.values())
      ctx.dom.uninject(wrapper);
    injections.clear();
  }
  function current() {
    return ctx.getActiveChat()?.chatId || "";
  }
  async function refresh(offset) {
    const id = current(), token = ++seq;
    if (id !== chatId) {
      chatId = id;
      view = null;
      error = "";
      clearChips();
      modal?.dismiss();
      modal = null;
    }
    if (!id) {
      render();
      return;
    }
    try {
      const data = await rpc(id, undefined, offset);
      if (disposed || token !== seq || current() !== id)
        return;
      view = data;
      render();
      decorate(true);
      renderModal();
    } catch (e) {
      if (!disposed && token === seq) {
        error = String(e.message || e);
        render();
      }
    }
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 180);
  }
  async function act(action) {
    if (busy || !view || !chatId)
      return;
    const id = chatId;
    busy = true;
    error = "";
    render();
    renderModal();
    try {
      const data = await rpc(id, action, view.start + view.messages.length);
      if (disposed || current() !== id)
        return;
      view = data;
    } catch (e) {
      if (disposed || current() !== id)
        return;
      error = String(e.message || e);
      try {
        view = await rpc(id);
      } catch {}
    } finally {
      busy = false;
      if (!disposed && current() === id) {
        render();
        decorate(true);
        renderModal();
      }
    }
  }
  function choose(options, value, fn) {
    const select = el("select");
    for (const [id, label] of options) {
      const o = el("option", "", label);
      o.value = id;
      select.append(o);
    }
    select.value = value;
    select.disabled = busy;
    select.onchange = () => fn(select.value);
    return select;
  }
  function check(text, value, fn) {
    const label = el("label", "pr-check"), input = el("input");
    input.type = "checkbox";
    input.checked = value;
    input.disabled = busy;
    input.onchange = () => fn(input.checked);
    label.append(input, el("span", "", text));
    return label;
  }
  function avatar(c) {
    if (c.avatar) {
      const img = el("img");
      img.src = c.avatar;
      img.alt = "";
      img.loading = "lazy";
      return img;
    }
    return el("span", "pr-avatar", c.name.slice(0, 1));
  }
  function chips(tracker, expanded = false) {
    const row = el("div", "pr-chips");
    row.dataset.expanded = String(expanded);
    row.setAttribute("aria-label", "Characters present for message " + (tracker.index + 1));
    for (const c of view.characters) {
      const present = tracker.memory.present.includes(c.id), b = btn("", () => void act({ kind: "toggle", messageId: tracker.id, member: c.id }));
      b.setAttribute("aria-label", (present ? "Forget" : "Remember") + " message " + (tracker.index + 1) + " for " + c.name);
      b.title = c.name + (present ? " · present" : " · absent");
      b.setAttribute("aria-pressed", String(present));
      b.disabled = busy;
      b.append(avatar(c));
      row.append(b);
    }
    const edit = btn("", () => openMessage(tracker.id));
    edit.innerHTML = ICON;
    edit.dataset.edit = "true";
    edit.title = "Edit who remembers message " + (tracker.index + 1);
    edit.setAttribute("aria-label", edit.title);
    row.append(edit);
    return row;
  }
  function openMessage(id) {
    modal?.dismiss();
    modalMessage = id;
    modal = ctx.ui.showModal({ title: "Message presence" });
    modal.onDismiss(() => {
      modal = null;
      modalMessage = "";
    });
    renderModal();
  }
  function renderModal() {
    if (!modal || !view?.group)
      return;
    const m = view.trackers.find((m) => m.id === modalMessage);
    if (!m) {
      modal.dismiss();
      modal = null;
      return;
    }
    const body = el("div", "pr-root");
    body.append(el("h3", "", "Message " + (m.index + 1) + " · " + m.name), el("p", "", "Tap a character to change whether they remember this message."), chips(m, true));
    body.append(check("Lock out of every character’s memory", m.memory.locked, (v) => void act({ kind: v ? "lock" : "unlock", start: m.index, end: m.index })));
    if (error)
      body.append(el("p", "pr-error", error));
    modal.root.replaceChildren(body);
  }
  function render() {
    root.replaceChildren();
    if (!chatId) {
      root.append(el("p", "", "Open a group chat to use Presence."));
      return;
    }
    const heading = el("div", "pr-row");
    heading.append(el("h3", "", "Presence"), btn("Refresh", () => void refresh()));
    root.append(heading);
    if (error)
      root.append(el("p", "pr-error", error));
    if (!view) {
      root.append(el("p", "", "Loading group…"));
      return;
    }
    if (!view.group) {
      root.append(el("p", "", "Presence is inactive in individual chats. Open a group chat to track who is in the scene."));
      return;
    }
    const s = view.settings, section = el("section", "pr-section");
    section.append(check("Enable for this group", s.enabled, (v) => void act({ kind: "settings", enabled: v })), check("Let the replying character see the previous message", s.seeLast, (v) => void act({ kind: "settings", seeLast: v })), check("Count muted members as present in Auto mode", s.includeMuted, (v) => void act({ kind: "settings", includeMuted: v })));
    section.append(el("p", "", "Auto follows Lumiverse’s group mute buttons. Away characters stop witnessing new messages; memories already saved stay intact. Existing history starts remembered by the whole group."));
    root.append(section);
    const people = el("section", "pr-section");
    people.append(el("h3", "", "Group members"));
    for (const c of view.characters) {
      const person = el("div", "pr-person"), detail = el("div");
      person.append(avatar(c));
      detail.append(el("strong", "", c.name + (c.muted ? " · muted" : "")));
      const options = el("div", "pr-row");
      const attendance = choose([["auto", "Auto"], ["present", "Present"], ["away", "Away"]], s.attendance[c.id] || "auto", (v) => void act({ kind: "settings", member: c.id, attendance: v }));
      attendance.setAttribute("aria-label", "Attendance for " + c.name);
      const mode = choose([["tracked", "Tracked memory"], ["omniscient", "All-seeing narrator"], ["shared", "Shared scene memory"]], s.modes[c.id] || "tracked", (v) => void act({ kind: "settings", member: c.id, mode: v }));
      mode.setAttribute("aria-label", "Memory mode for " + c.name);
      options.append(attendance, mode);
      detail.append(options);
      person.append(detail);
      people.append(person);
    }
    root.append(people);
    const tools = el("details", "pr-section");
    tools.append(el("summary", "", "Memory tools"));
    const fields = el("div", "pr-row");
    const from = el("input"), to = el("input");
    for (const n of [from, to]) {
      n.type = "number";
      n.min = "1";
      n.step = "1";
      n.max = String(view.total);
      n.disabled = busy;
    }
    from.value = "1";
    to.value = String(view.total);
    from.setAttribute("aria-label", "First message");
    to.setAttribute("aria-label", "Last message");
    fields.append(el("span", "", "Messages"), from, el("span", "", "to"), to);
    tools.append(fields);
    const member = choose([["*", "Every member"], ...view.characters.map((c) => [c.id, c.name])], "*", () => {});
    member.setAttribute("aria-label", "Whose memory");
    const operation = choose([["remember", "Remember"], ["forget", "Forget"], ["lock", "Lock hidden"], ["unlock", "Unlock"], ["copy", "Copy presence from a message"], ["replace", "Transfer or copy character memories"]], "remember", () => {
      copyFields.hidden = operation.value !== "copy";
      replaceFields.hidden = operation.value !== "replace";
    });
    operation.setAttribute("aria-label", "Memory operation");
    tools.append(member, operation);
    const copyFields = el("label", "", "Source message "), source = el("input");
    source.type = "number";
    source.min = "1";
    source.value = "1";
    copyFields.append(source);
    copyFields.hidden = true;
    tools.append(copyFields);
    const replaceFields = el("div"), destination = choose(view.characters.map((c) => [c.id, c.name]), view.characters[0]?.id || "", () => {}), keep = el("input");
    destination.setAttribute("aria-label", "Transfer memories to");
    keep.type = "checkbox";
    const keepLabel = el("label", "", "Keep the source character’s memories");
    keepLabel.prepend(keep);
    replaceFields.append(el("p", "", "To character"), destination, keepLabel);
    replaceFields.hidden = true;
    tools.append(replaceFields);
    const apply = btn("Apply to range", () => {
      const start = Number(from.value) - 1, end = Number(to.value) - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
        error = "Choose a valid message range.";
        render();
        return;
      }
      const doIt = () => void act({ kind: operation.value, start, end, member: member.value, to: destination.value, forget: !keep.checked, source: view.trackers.find((m) => m.index === Number(source.value) - 1)?.id });
      ctx.ui.showConfirm({ title: "Change group memory?", message: operation.selectedOptions[0].text + " · messages " + (start + 1) + "–" + (end + 1) + ". Message text will stay intact." }).then((r) => {
        if (r.confirmed)
          doIt();
      });
    });
    apply.disabled = busy || !view.total;
    tools.append(apply);
    const minimum = el("input");
    minimum.type = "number";
    minimum.min = "1";
    minimum.step = "1";
    minimum.value = String(s.minIndex + 1);
    minimum.setAttribute("aria-label", "First visible memory message");
    const minRow = el("label", "", "Start memory at message ");
    minRow.append(minimum, btn("Save", () => void act({ kind: "settings", minIndex: Number(minimum.value) - 1 })));
    tools.append(minRow, el("p", "", "Locked messages and messages before this number stay excluded even for an all-seeing narrator. Shared scene memory keeps messages witnessed by every member currently present."));
    root.append(tools);
    const history = el("section", "pr-section");
    history.append(el("h3", "", "Message memories · " + view.total));
    const nav = el("div", "pr-row");
    if (view.start > 0)
      nav.append(btn("Earlier", () => void refresh(view.start)));
    if (view.start + view.messages.length < view.total)
      nav.append(btn("Latest", () => void refresh()));
    history.append(nav);
    for (const m of view.messages) {
      const row = el("article", "pr-message"), label = btn("#" + (m.index + 1) + " · " + m.name + (m.memory.locked ? " · locked" : ""), () => openMessage(m.id));
      row.append(label, el("div", "pr-preview", m.text), chips(m, true));
      history.append(row);
    }
    root.append(history);
    const about = el("p");
    about.append(document.createTextNode("Inspired by SillyTavern-Presence · "));
    const link = el("a", "", "Source & license");
    link.href = "https://github.com/clovergirl99/lumiverse-presence";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    about.append(link);
    root.append(about);
  }
  function decorate(force = false) {
    if (disposed || !view?.group || !view.settings.enabled) {
      clearChips();
      return;
    }
    const rows = new Map(view.trackers.map((m) => [m.id, m]));
    for (const item of ctx.dom.listMessageElements()) {
      const tracker = rows.get(item.messageId);
      if (!tracker)
        continue;
      let wrapper = injections.get(item.messageId);
      if (wrapper && !force)
        continue;
      if (!wrapper) {
        wrapper = ctx.dom.inject(item.element, '<div class="pr-message-presence"></div>', "beforeend");
        injections.set(item.messageId, wrapper);
      }
      wrapper.replaceChildren(chips(tracker));
    }
  }
  const events = ["CHAT_SWITCHED", "CHAT_CHANGED", "MESSAGE_SENT", "MESSAGE_EDITED", "MESSAGE_DELETED", "GENERATION_ENDED"];
  const offs = events.map((event) => ctx.events.on(event, schedule));
  offs.push(ctx.events.on("CHARACTER_MESSAGE_RENDERED", () => decorate()), ctx.events.on("USER_MESSAGE_RENDERED", () => decorate()), tab.onActivate(() => void refresh()));
  let scanTimer;
  const observer = new MutationObserver(() => {
    if (scanTimer)
      return;
    scanTimer = setTimeout(() => {
      scanTimer = undefined;
      decorate();
    }, 90);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  refresh();
  return () => {
    disposed = true;
    seq++;
    clearTimeout(timer);
    clearTimeout(scanTimer);
    observer.disconnect();
    off();
    offs.forEach((fn) => fn());
    clearChips();
    modal?.dismiss();
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(Error("Presence stopped."));
    }
    pending.clear();
    tab.destroy();
    removeStyle();
  };
}
export {
  setup
};
