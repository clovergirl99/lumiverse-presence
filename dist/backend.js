// @bun
// src/model.ts
var KEY = "lumiverse_presence";
var strings = (x) => Array.isArray(x) ? [...new Set(x.filter((v) => typeof v === "string" && v.length > 0))] : [];
var isGroup = (c) => c.metadata.group === true || c.metadata.group === 1;
var members = (c) => strings(c.metadata.character_ids);
function settings(c) {
  const x = c.metadata[KEY] || {};
  return { enabled: x.enabled !== false, seeLast: x.seeLast !== false, includeMuted: x.includeMuted === true, minIndex: Number.isSafeInteger(x.minIndex) && x.minIndex >= 0 ? x.minIndex : 0, startedAt: typeof x.startedAt === "number" ? x.startedAt : 0, modes: x.modes && typeof x.modes === "object" ? x.modes : {}, attendance: x.attendance && typeof x.attendance === "object" ? x.attendance : {} };
}
function presentNow(c, s) {
  const muted = new Set(strings(c.metadata.muted_character_ids));
  return members(c).filter((id) => s.attendance[id] === "present" || s.attendance[id] !== "away" && (s.includeMuted || !muted.has(id)));
}
function stored(m) {
  const x = m.metadata?.[KEY] ?? m.extra?.spindle_metadata?.[KEY];
  return x?.v === 1 && Array.isArray(x.present) ? { v: 1, present: strings(x.present), locked: x.locked === true } : null;
}
function memory(m, c, s) {
  const saved = stored(m);
  if (saved)
    return saved;
  const present = m.created_at <= s.startedAt || !s.startedAt ? members(c) : presentNow(c, s);
  const speaker = typeof m.extra?.character_id === "string" ? m.extra.character_id : null;
  return { v: 1, present: strings([...present, ...speaker ? [speaker] : []]), locked: false };
}
function filterPrompt(prompt, rows, c, s, target, excludeId) {
  const ordered = [...rows].sort((a, b) => a.index_in_chat - b.index_in_chat);
  const cut = excludeId ? ordered.findIndex((m) => m.id === excludeId) : -1;
  const history = cut < 0 ? ordered : ordered.slice(0, cut);
  const byId = new Map(history.map((m) => [m.id, m]));
  const last = history.at(-1)?.id;
  return prompt.filter((turn) => {
    if (!turn.__isChatHistory)
      return true;
    if (!turn.sourceMessageId)
      throw Error("Presence requires source-message IDs. Update Lumiverse before using group-memory filtering.");
    const m = byId.get(turn.sourceMessageId);
    if (!m)
      return false;
    const record = memory(m, c, s);
    if (m.hidden || m.extra?.hidden === true || record.locked || m.index_in_chat < s.minIndex)
      return false;
    if (s.modes[target] === "omniscient")
      return true;
    if (s.seeLast && m.id === last)
      return true;
    if (s.modes[target] === "shared")
      return presentNow(c, s).every((id) => record.present.includes(id));
    return record.present.includes(target);
  });
}

// src/service.ts
class PresenceService {
  api;
  generations = new Map;
  queues = new Map;
  pending = new Map;
  constructor(api) {
    this.api = api;
  }
  start(event, userId) {
    if (!event.generationId || !event.chatId || !event.characterId || !userId)
      return;
    for (const [id, value] of this.generations)
      if (Date.now() - value.at > 600000)
        this.generations.delete(id);
    this.generations.set(event.generationId, { ...event, characterId: event.characterId, userId, at: Date.now() });
  }
  generation(ctx) {
    const candidates = [...this.generations.values()].filter((g) => g.userId === ctx.userId && g.chatId === ctx.chatId && Date.now() - g.at <= 600000 && (!ctx.generationId || g.generationId === ctx.generationId) && (!ctx.frontendSessionId || g.frontendSessionId === ctx.frontendSessionId) && (!g.generationType || g.generationType === ctx.generationType));
    return candidates.length === 1 ? candidates[0] : undefined;
  }
  queue(user, id, fn) {
    const key = JSON.stringify([user || "", id]), prior = this.queues.get(key) || Promise.resolve();
    const next = prior.catch(() => {}).then(fn);
    this.queues.set(key, next);
    next.finally(() => {
      if (this.queues.get(key) === next)
        this.queues.delete(key);
    }).catch(() => {});
    return next;
  }
  compatible() {
    const caps = this.api.host.capabilities;
    if (!caps["chat-lean-messages-v1"] || !caps["chat-conditional-metadata-v1"])
      throw Error("Presence needs a newer Lumiverse with message metadata and conditional chat settings support.");
  }
  async chat(id, user) {
    const c = await this.api.chats.get(id, user);
    if (!c)
      throw Error("Chat not found or not available to this account.");
    return c;
  }
  async config(c, user) {
    this.compatible();
    let s = settings(c);
    if (s.startedAt)
      return s;
    return this.changeSettings(c.id, user, { startedAt: Math.floor(Date.now() / 1000) });
  }
  async changeSettings(id, user, patch) {
    for (let i = 0;i < 4; i++) {
      const c = await this.chat(id, user);
      const next = { ...settings(c), ...patch };
      if (await this.api.chats.compareAndSetMetadata(id, { expected_metadata: c.metadata, metadata: { ...c.metadata, [KEY]: next } }, user))
        return next;
    }
    throw Error("The chat changed while saving. Please try again.");
  }
  async rows(id) {
    return (await this.api.chat.getMessages(id)).sort((a, b) => a.index_in_chat - b.index_in_chat);
  }
  async write(id, m, value) {
    await this.api.chat.updateMessage(id, m.id, { ownMetadata: value });
    m.metadata = { ...m.metadata, [KEY]: value };
  }
  async snapshot(id, user, offset) {
    return this.queue(user, id, async () => {
      const c = await this.chat(id, user);
      if (!isGroup(c))
        return { chatId: id, group: false };
      const s = await this.config(c, user), rows = await this.rows(id);
      const chars = await Promise.all(members(c).map(async (member) => {
        const ch = await this.api.characters.get(member, user);
        return { id: member, name: ch?.name || "Removed character", avatar: ch?.avatar_url || null, muted: strings(c.metadata.muted_character_ids).includes(member) };
      }));
      const end = offset === undefined ? rows.length : Math.max(0, Math.min(rows.length, offset));
      return { chatId: id, group: true, settings: s, characters: chars, total: rows.length, start: Math.max(0, end - 40), trackers: rows.map((m) => ({ id: m.id, index: m.index_in_chat, name: m.name, memory: memory(m, c, s) })), messages: rows.slice(Math.max(0, end - 40), end).map((m) => ({ id: m.id, index: m.index_in_chat, name: m.name, text: m.content.slice(0, 400), memory: memory(m, c, s) })) };
    });
  }
  async action(id, user, action) {
    return this.queue(user, id, async () => {
      const c = await this.chat(id, user);
      if (!isGroup(c))
        throw Error("Presence only changes group chats.");
      const s = await this.config(c, user), ids = members(c);
      if (action.kind === "settings") {
        const patch = {};
        for (const k of ["enabled", "seeLast", "includeMuted"])
          if (typeof action[k] === "boolean")
            patch[k] = action[k];
        if (action.minIndex !== undefined) {
          if (!Number.isSafeInteger(action.minIndex) || action.minIndex < 0)
            throw Error("Invalid minimum message.");
          patch.minIndex = action.minIndex;
        }
        if (action.member) {
          if (!ids.includes(action.member))
            throw Error("Choose a current group member.");
          if (["tracked", "omniscient", "shared"].includes(action.mode))
            patch.modes = { ...s.modes, [action.member]: action.mode };
          if (["auto", "present", "away"].includes(action.attendance))
            patch.attendance = { ...s.attendance, [action.member]: action.attendance };
        }
        await this.changeSettings(id, user, patch);
        return;
      }
      const rows = await this.rows(id);
      if (action.kind === "toggle") {
        if (!ids.includes(action.member))
          throw Error("Choose a current group member.");
        const m = rows.find((m) => m.id === action.messageId);
        if (!m)
          throw Error("Message no longer exists.");
        const old = memory(m, c, s), present = new Set(old.present);
        present.has(action.member) ? present.delete(action.member) : present.add(action.member);
        await this.write(id, m, { ...old, present: [...present] });
        return;
      }
      if (!["remember", "forget", "lock", "unlock", "copy", "replace"].includes(action.kind))
        throw Error("Unknown Presence action.");
      if (!Number.isSafeInteger(action.start) || !Number.isSafeInteger(action.end) || action.start < 0 || action.end < action.start)
        throw Error("Choose a valid message range.");
      const selected = rows.filter((m) => m.index_in_chat >= action.start && m.index_in_chat <= action.end);
      if (!selected.length)
        throw Error("No messages in that range.");
      if (["remember", "forget", "replace"].includes(action.kind) && action.member !== "*" && !ids.includes(action.member))
        throw Error("Choose a current group member.");
      if (action.kind === "replace" && (!ids.includes(action.to) || action.to === action.member || action.member === "*"))
        throw Error("Choose two different group members.");
      const source = action.kind === "copy" ? rows.find((m) => m.id === action.source) : null;
      if (action.kind === "copy" && !source)
        throw Error("Choose a source message.");
      let done = 0;
      try {
        for (const m of selected) {
          const old = memory(m, c, s), present = new Set(old.present);
          let value = old;
          if (action.kind === "copy")
            value = { ...memory(source, c, s) };
          else if (action.kind === "lock" || action.kind === "unlock")
            value = { ...old, locked: action.kind === "lock" };
          else {
            const targets = action.member === "*" ? ids : [action.member];
            if (action.kind === "replace") {
              if (present.has(action.member)) {
                present.add(action.to);
                if (action.forget !== false)
                  present.delete(action.member);
              }
            } else
              for (const member of targets)
                action.kind === "remember" ? present.add(member) : present.delete(member);
            value = { ...old, present: [...present] };
          }
          await this.write(id, m, value);
          done++;
        }
      } catch (e) {
        throw Error("Saved " + done + " of " + selected.length + " messages. " + String(e.message || e));
      }
    });
  }
  async capture(id, messageId, user) {
    return this.queue(user, id, async () => {
      const c = await this.chat(id, user);
      if (!isGroup(c))
        return;
      const s = await this.config(c, user);
      if (!s.enabled)
        return;
      const m = (await this.rows(id)).find((m) => m.id === messageId);
      if (!m || stored(m))
        return;
      const speaker = typeof m.extra?.character_id === "string" ? m.extra.character_id : null;
      await this.write(id, m, { v: 1, present: strings([...presentNow(c, s), ...speaker ? [speaker] : []]), locked: false });
    });
  }
  async intercept(prompt, ctx) {
    if (ctx.signal.aborted || !["normal", "continue", "swipe", "regenerate"].includes(ctx.generationType))
      return prompt;
    return this.queue(ctx.userId, ctx.chatId, async () => {
      const c = await this.chat(ctx.chatId, ctx.userId);
      if (!isGroup(c))
        return prompt;
      if (!settings(c).enabled)
        return prompt;
      const dryRun = ctx.isDryRun === true || ctx.dryRun === true;
      this.compatible();
      const s = dryRun ? settings(c) : await this.config(c, ctx.userId);
      const generation = dryRun ? undefined : this.generation(ctx);
      const target = ctx.characterId && members(c).includes(ctx.characterId) ? ctx.characterId : generation?.characterId;
      if (!target || !members(c).includes(target))
        throw Error("Presence could not bind this generation to its group speaker. Restart the reply after updating/restarting Presence.");
      const exclude = ctx.excludeMessageId || (ctx.generationType !== "continue" ? generation?.targetMessageId : undefined);
      const rows = await this.rows(ctx.chatId), cut = exclude ? rows.findIndex((m) => m.id === exclude) : -1, history = cut < 0 ? rows : rows.slice(0, cut);
      const filtered = filterPrompt(prompt, rows, c, s, target, exclude);
      const generationId = ctx.generationId || generation?.generationId;
      if (!dryRun && generationId) {
        for (const [key, value] of this.pending)
          if (Date.now() - value.at > 600000)
            this.pending.delete(key);
        const previous = history.at(-1), record = previous ? memory(previous, c, s) : null;
        this.pending.set(generationId, { userId: ctx.userId, chatId: ctx.chatId, target, previous: s.seeLast && record && !record.locked && previous.index_in_chat >= s.minIndex && !previous.hidden ? previous?.id : undefined, prior: record ? JSON.stringify(record) : undefined, present: strings([...presentNow(c, s), target]), at: Date.now() });
      }
      return filtered;
    });
  }
  async finish(event, user) {
    const p = this.pending.get(event.generationId);
    this.pending.delete(event.generationId);
    this.generations.delete(event.generationId);
    if (!p || p.chatId !== event.chatId || event.error || !event.messageId || user && p.userId !== user)
      return;
    return this.queue(p.userId, p.chatId, async () => {
      const c = await this.chat(p.chatId, p.userId), s = settings(c), rows = await this.rows(p.chatId);
      const previous = rows.find((m) => m.id === p.previous);
      if (previous) {
        const old = memory(previous, c, s);
        if (JSON.stringify(old) === p.prior && !old.locked)
          await this.write(p.chatId, previous, { ...old, present: strings([...old.present, p.target]) });
      }
      const reply = rows.find((m) => m.id === event.messageId);
      if (reply) {
        const old = stored(reply);
        if (!old)
          await this.write(p.chatId, reply, { v: 1, present: p.present, locked: false });
        else if (!old.locked && !old.present.includes(p.target))
          await this.write(p.chatId, reply, { ...old, present: strings([...old.present, p.target]) });
      }
    });
  }
  stop(id) {
    this.pending.delete(id);
    this.generations.delete(id);
  }
}

// src/backend.ts
var service = new PresenceService(spindle);
spindle.on("GENERATION_STARTED", (event, user) => service.start(event, user));
spindle.registerInterceptor((messages, ctx) => service.intercept(messages, ctx), { priority: 900, required: true });
spindle.on("MESSAGE_SENT", (payload, user) => {
  if (payload?.chatId && payload.message?.id)
    service.capture(payload.chatId, payload.message.id, user).catch((e) => spindle.sendToFrontend({ type: "presence-error", chatId: payload.chatId, error: String(e.message || e) }, user));
});
spindle.on("GENERATION_ENDED", (event, user) => {
  service.finish(event, user).catch((e) => spindle.sendToFrontend({ type: "presence-error", chatId: event.chatId, error: String(e.message || e) }, user));
});
spindle.on("GENERATION_STOPPED", (event) => service.stop(event.generationId));
spindle.onFrontendMessage((payload, user, session) => {
  if (payload?.type !== "presence" || typeof payload.chatId !== "string" || typeof payload.requestId !== "string")
    return;
  (async () => {
    try {
      if (payload.action)
        await service.action(payload.chatId, user, payload.action);
      const data = await service.snapshot(payload.chatId, user, Number.isSafeInteger(payload.offset) ? payload.offset : undefined);
      spindle.sendToFrontend({ type: "presence-result", requestId: payload.requestId, data }, user, session ? { frontendSessionId: session } : undefined);
    } catch (e) {
      spindle.sendToFrontend({ type: "presence-result", requestId: payload.requestId, error: String(e.message || e) }, user, session ? { frontendSessionId: session } : undefined);
    }
  })();
});
