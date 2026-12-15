// Generated from studio/src by studio/build.mjs. Uses Node built-ins only.

// src/cli.ts
import { spawn } from "node:child_process";
import { readFile as readFile6, realpath as realpath2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join4 } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

// src/bridge.ts
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, isAbsolute } from "node:path";

// src/error.ts
var StudioError = class extends Error {
  code;
  status;
  retryable;
  requestId;
  constructor(details) {
    super(details.message);
    this.code = details.code;
    this.status = details.status;
    this.retryable = details.retryable;
    this.requestId = details.requestId;
  }
};

// src/project.ts
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
var manifest = ".aniwaffle/manifest.json";
var history = ".aniwaffle/last-apply.json";
var selection = ".aniwaffle/selection.json";
var recordings = ".aniwaffle/takes/index.json";
var skip = /* @__PURE__ */ new Set(["node_modules", "vendor", "Library", "Temp", "coverage", "target", "__pycache__"]);
var mime = {
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".webm": "audio/webm",
  ".flac": "audio/flac",
  ".opus": "audio/ogg"
};
var contentType = (path) => mime[extname(path).toLowerCase()];
var sha = (data) => createHash("sha256").update(data).digest("hex");
var revision = (value) => sha(JSON.stringify(value));
function check(ok, message) {
  if (!ok) throw new Error(message);
}
function record(value) {
  check(value && typeof value === "object" && !Array.isArray(value), "Expected a JSON object.");
  return value;
}
function str(value, key, max = 5e3, optional = false) {
  if (optional && value === void 0) return "";
  check(
    typeof value === "string" && (optional || value.trim()) && value.length <= max && !value.includes("\0"),
    "Invalid " + key
  );
  return value;
}
function list(value, key, max = 1e4) {
  check(Array.isArray(value) && value.length <= max, "Invalid " + key + " (limit " + max + ")");
  return value;
}
function parts(path) {
  const components = path.split("/");
  check(
    !/[\\:\u0000-\u001f]/.test(path) && components.every(
      (s, i) => s && (!s.startsWith(".") || i === 0 && s === ".aniwaffle") && !skip.has(s) && !/[. ]$/.test(s)
    ),
    "Use a relative project path without hidden directories, dot segments or drive letters: " + path
  );
  return components;
}
var visuals = new Map(
  Object.entries({
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".png": "image/png",
    ".avif": "image/avif",
    ".mp4": "video/mp4",
    ".webm": "video/webm"
  })
);
var visualType = (path) => visuals.get(extname(path).toLowerCase());
function visual(raw) {
  if (raw === null || raw === void 0) return;
  const v = record(raw);
  const path = str(v.path, "visual.path", 1024);
  parts(path);
  const type = visualType(path);
  check(type, "Unsupported scene media: " + path);
  const kind = v.kind;
  check(kind === "frame" || kind === "background" || kind === "animation", "Use frame, background or animation.");
  check(!type.startsWith("video/") || kind === "animation", "Use animation for a video clip.");
  return { path, kind };
}
function audioPath(value) {
  const path = str(value, "audio path", 1024);
  parts(path);
  check(contentType(path), "Unsupported audio file: " + path);
  return path;
}
function parseTake(raw, defaultText) {
  const t = record(raw);
  const path = audioPath(t.path);
  return {
    path,
    label: str(t.label, "label", 256, true) || basename(path),
    text: t.text === void 0 ? defaultText : str(t.text, "text", 5e3, true),
    voiceId: str(t.voiceId, "voiceId", 256, true) || void 0
  };
}
function parseLine(raw) {
  const r = record(raw);
  const text = str(r.text, "text", 5e3, true);
  const kind = r.kind ?? "voice";
  check(kind === "voice" || kind === "music" || kind === "sfx" || kind === "unknown", "Invalid kind");
  const path = r.path === null ? null : audioPath(r.path);
  check(path || text.trim() && kind === "voice", "Unvoiced lines need dialogue text.");
  const takes = list(r.takes ?? [], "takes", 200).map((t) => parseTake(t, text));
  check((/* @__PURE__ */ new Set([path, ...takes.map((t) => t.path)])).size === takes.length + 1, "Duplicate take for " + path);
  return {
    id: str(r.id, "id", 1024),
    path,
    text,
    kind,
    role: str(r.role, "role", 256, true),
    visual: visual(r.visual),
    scene: str(r.scene, "scene", 512, true),
    source: str(r.source, "source", 1024, true),
    voiceId: str(r.voiceId, "voiceId", 256, true),
    takes
  };
}
function parseChoice(raw) {
  const r = record(raw);
  return {
    id: str(r.id, "id", 1024),
    path: r.path === null ? null : audioPath(r.path),
    originalSha256: r.path === null && r.originalSha256 === null ? null : str(r.originalSha256, "original hash", 64),
    take: audioPath(r.take),
    takeSha256: str(r.takeSha256, "take hash", 64),
    text: str(r.text, "text", 5e3, true),
    voiceId: str(r.voiceId, "voiceId", 256, true) || void 0
  };
}
function assertRevision(state, expected) {
  if (state.revision !== expected)
    throw new StudioError({
      message: "Run list again and reconcile the current revision.",
      code: "studio_revision_conflict",
      status: 409,
      retryable: false
    });
}
function missing(err) {
  return err.code === "ENOENT";
}
var StudioProject = class _StudioProject {
  constructor(root) {
    this.root = root;
  }
  root;
  static async open(dir = ".") {
    const root = await realpath(resolve(dir));
    check((await stat(root)).isDirectory(), "Expected a game directory.");
    return new _StudioProject(root);
  }
  async file(path, createParents = false) {
    let current = this.root;
    const segments = parts(path);
    for (const [i, part] of segments.entries()) {
      current = join(current, part);
      const parent = i !== segments.length - 1;
      if (parent && createParents) {
        const created = await mkdir(current, { mode: 448 }).then(
          () => true,
          (e) => {
            if (e.code !== "EEXIST") throw e;
            return false;
          }
        );
        if (created && i === 0 && part === ".aniwaffle")
          await writeFile(join(current, ".gitignore"), "*\n", { mode: 384, flag: "wx" });
      }
      const info = await lstat(current).catch((e) => {
        if (!missing(e)) throw e;
        return null;
      });
      if (info)
        check(
          !info.isSymbolicLink() && (parent ? info.isDirectory() : info.isFile() && info.nlink === 1),
          "Unsafe project path: " + path
        );
    }
    return current;
  }
  async bytes(path) {
    const file = await this.file(audioPath(path));
    const info = await stat(file);
    check(info.size > 0 && info.size <= 100 * 1024 * 1024, "Audio must be 1 byte to 100 MB: " + path);
    return readFile(file);
  }
  async sceneBytes(path) {
    check(visualType(path), "Unsupported scene format.");
    const file = await this.file(path);
    const { size } = await stat(file);
    check(size > 0 && size <= 32 * 1024 * 1024, "Use a still or short clip up to 32 MB.");
    return readFile(file);
  }
  async read(path) {
    const file = await this.file(path);
    try {
      check((await stat(file)).size <= 16 * 1024 * 1024, "Project JSON too large: " + path);
      return record(JSON.parse(await readFile(file, "utf8")));
    } catch (e) {
      if (missing(e)) return null;
      if (e instanceof SyntaxError) throw new Error("Invalid JSON in " + path);
      throw e;
    }
  }
  async write(path, value) {
    const bytes = JSON.stringify(value, null, 2) + "\n";
    check(Buffer.byteLength(bytes) <= 16 * 1024 * 1024, "Too much project data.");
    await this.replace(path, Buffer.from(bytes));
  }
  async replace(path, data, mode = 384) {
    const file = await this.file(path, true);
    const temp = file + "." + randomUUID() + ".tmp";
    await writeFile(temp, data, { mode, flag: "wx" });
    try {
      await rename(temp, file);
    } finally {
      await rm(temp, { force: true });
    }
  }
  async scan(match = contentType) {
    const found = [];
    let visited = 0;
    const walk = async (base) => {
      for (const entry of await readdir(join(this.root, base), { withFileTypes: true })) {
        check(++visited <= 1e5, "Large project. Ask your agent to create " + manifest);
        if (entry.name.startsWith(".") || skip.has(entry.name) || entry.isSymbolicLink()) continue;
        const path = base + entry.name;
        if (entry.isDirectory()) await walk(path + "/");
        if (entry.isFile() && match(path)) found.push(path);
      }
    };
    await walk("");
    return found.sort();
  }
  async inventory() {
    return {
      version: 1,
      project: basename(this.root),
      mode: "files",
      lines: (await this.scan()).map((path) => ({ id: path, path, kind: "unknown" }))
    };
  }
  // The editor and independent CLI processes can both write. Serialize the short
  // read/validate/rename section only, never hold this while waiting for speech.
  async mutate(work) {
    const lock = await this.file(".aniwaffle/studio.lock", true);
    try {
      await writeFile(lock, String(process.pid), { flag: "wx", mode: 384 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      throw new StudioError({
        message: "Studio write in progress. If interrupted, check the PID in .aniwaffle/studio.lock before removing it.",
        code: "studio_busy",
        status: 409,
        retryable: true
      });
    }
    try {
      return await work();
    } finally {
      await rm(lock, { force: true });
    }
  }
  async init(input) {
    return this.mutate(async () => {
      check(!await this.read(manifest), "A manifest already exists. Run list and edit the existing manifest.");
      const data = Object.keys(input).length ? input : await this.inventory();
      const result = await this.validate(await this.load(data));
      const body2 = JSON.stringify(data, null, 2) + "\n";
      check(Buffer.byteLength(body2) <= 16 * 1024 * 1024, "Manifest is too large.");
      await writeFile(await this.file(manifest, true), body2, { mode: 384, flag: "wx" });
      return result;
    });
  }
  async edit(expected, changes, allowScan = false) {
    return this.mutate(async () => {
      const current = await this.read(manifest);
      const data = current ?? (allowScan ? await this.inventory() : null);
      check(data, "Create a manifest with init first.");
      assertRevision(await this.load(current ?? void 0), expected);
      const rows = new Map(
        list(data.lines, "lines").map(record).map((r) => [r.id, r])
      );
      const edited = /* @__PURE__ */ new Set();
      for (const item of list(changes, "changes", 500)) {
        const change = record(item);
        const id = str(change.id, "id", 1024);
        const row = rows.get(id);
        check(row && !edited.has(id), "Unknown or duplicate line id: " + id);
        edited.add(id);
        const { take, ...fields } = change;
        check(
          Object.keys(fields).every(
            (key) => ["id", "role", "scene", "visual", "text", "kind", "source", "voiceId"].includes(key)
          ),
          "Unexpected line field."
        );
        if (fields.text !== void 0 && row.takes)
          row.takes = list(row.takes, "takes").map((t) => ({ text: row.text ?? "", ...record(t) }));
        Object.assign(row, fields);
        if (take !== void 0) row.takes = [...list(row.takes ?? [], "takes"), take];
      }
      check(edited.size, "Provide at least one change.");
      const result = await this.validate(await this.load(data));
      assertRevision(await this.load(), expected);
      await this.write(manifest, data);
      return { ...result, edited: [...edited] };
    });
  }
  async signature() {
    return Promise.all(
      [manifest, recordings, selection, history].map(async (path) => {
        try {
          const info = await stat(await this.file(path), { bigint: true });
          return [info.ino, info.ctimeNs, info.size].join("-");
        } catch (e) {
          if (missing(e)) return "";
          throw e;
        }
      })
    ).then((values) => values.join("/"));
  }
  async load(proposal) {
    const data = proposal ?? await this.read(manifest);
    check(!data || data.version === 1, "Expected version 1 in " + manifest);
    const mode = data?.mode ?? "files";
    check(mode === "files" || mode === "packed", "Expected mode files or packed.");
    const lines = list(data ? data.lines : (await this.inventory()).lines, "lines").map(parseLine);
    const keys = new Map(lines.map((l) => [l.id, l]));
    check(keys.size === lines.length, "Every line needs a unique id.");
    const generated = await this.read(recordings);
    for (const raw of list(generated?.takes ?? [], "generated takes")) {
      const r = record(raw);
      const line = keys.get(str(r.id, "id", 1024));
      if (line && r.original === line.path) {
        const take = parseTake(r, line.text);
        if (take.path !== line.path && !line.takes.some((t) => t.path === take.path)) line.takes.push(take);
      }
    }
    const saved = await this.read(selection);
    const choices = list(saved?.lines ?? [], "selection").map(parseChoice);
    check(new Set(choices.map((c) => c.id)).size === choices.length, "Duplicate selection.");
    const project = str(data?.project, "project", 256, true) || basename(this.root);
    const source = data ? "manifest" : "scan";
    const audioRevision = revision(await this.read(history));
    return {
      project,
      source,
      mode,
      lines,
      choices,
      audioRevision,
      revision: revision({ project, source, mode, lines, choices, audioRevision })
    };
  }
  async validate(project) {
    const paths = new Set(project.lines.flatMap((l) => [...l.path ? [l.path] : [], ...l.takes.map((t) => t.path)]));
    const media = new Set(project.lines.flatMap((l) => l.visual ? [l.visual.path] : []));
    for (const path of media) {
      const { size } = await stat(await this.file(path));
      check(size > 0 && size <= 32 * 1024 * 1024, "Invalid scene size: " + path);
    }
    for (const path of paths) {
      const info = await stat(await this.file(path));
      check(info.size > 0 && info.size <= 100 * 1024 * 1024, "Invalid audio size: " + path);
    }
    return {
      project: project.project,
      source: project.source,
      mode: project.mode,
      lines: project.lines.length,
      files: paths.size,
      visuals: media.size,
      illustrated: project.lines.filter((l) => l.visual).length,
      selected: project.choices.length,
      revision: project.revision
    };
  }
  async select(state, id, path, reviewed) {
    const choices = state.choices.filter((c) => c.id !== id);
    if (path !== null) {
      const line = state.lines.find((x) => x.id === id);
      const take = line?.takes.find((t) => t.path === path);
      check(line && take, "Unknown take.");
      const originalSha256 = line.path ? sha(await this.bytes(line.path)) : null;
      const takeSha256 = sha(await this.bytes(take.path));
      if (reviewed && (reviewed.originalSha256 !== originalSha256 || reviewed.takeSha256 !== takeSha256)) {
        throw new StudioError({
          status: 409,
          code: "studio_audio_changed",
          message: "Audio changed on disk. Refresh and listen again before selecting.",
          retryable: false
        });
      }
      choices.push({
        id,
        path: line.path,
        originalSha256,
        take: take.path,
        takeSha256,
        text: take.text,
        voiceId: take.voiceId
      });
    }
    await this.mutate(async () => {
      assertRevision(await this.load(), state.revision);
      await this.write(selection, { version: 1, project: state.project, mode: state.mode, lines: choices });
    });
  }
  async saveTake(line, take, expected) {
    await this.mutate(async () => {
      if (expected !== void 0) assertRevision(await this.load(), expected);
      const previous = await this.read(recordings);
      const takes = list(previous?.takes ?? [], "generated takes", 9999);
      await this.write(recordings, { version: 1, takes: [...takes, { id: line.id, original: line.path, ...take }] });
    });
  }
};

// src/bridge.ts
function invoke(env, command, args, input = {}) {
  return new Promise((resolve2, reject) => {
    const child = execFile(
      "aniwaffle",
      [...command.split(" "), "--json", ...args],
      {
        cwd: homedir(),
        env: { ...env, PATH: (env.PATH ?? "").split(delimiter).filter(isAbsolute).join(delimiter) },
        timeout: command === "tts generate" || command === "voices preview-design" ? 18e4 : 3e4,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true
      },
      (err, stdout, stderr) => {
        if (err?.code === "ENOENT") {
          reject(
            new StudioError({
              code: "cli_missing",
              status: 503,
              retryable: false,
              message: "Install @aniwaffle/cli and run aniwaffle login, or use Studio offline."
            })
          );
          return;
        }
        try {
          const response = record(JSON.parse(stdout.trim() || stderr.trim()));
          if (!err && response.ok === true) return resolve2(record(response.data));
          const code = typeof response.error?.code === "string" ? String(response.error.code) : "cli_failed";
          reject(
            new StudioError({
              code: /^[a-z_0-9]{1,64}$/.test(code) ? code : "cli_failed",
              status: 502,
              retryable: false,
              message: code === "unauthorized" ? "Run aniwaffle login and check your workspace." : "aniwaffle " + command + " failed. Check your CLI version, permissions and workspace."
            })
          );
        } catch {
          reject(
            new StudioError({
              code: "cli_failed",
              status: 502,
              retryable: false,
              message: "No valid result from aniwaffle " + command + ". Check existing outputs before retrying."
            })
          );
        }
      }
    );
    child.stdin?.on("error", () => {
    }).end(JSON.stringify(input));
  });
}
async function capabilities(env) {
  const supported = (name) => invoke(env, name, ["--help"]).then(
    (r) => typeof r.usage === "string",
    () => false
  );
  const [tts, voices, design2] = await Promise.all([
    supported("tts generate"),
    supported("voices list"),
    supported("voices design-capabilities")
  ]);
  return { offline: true, tts, voices, design: design2 };
}
async function connect(env, org, origin) {
  const status = await invoke(env, "status", origin ? ["--origin", origin] : []);
  const apiOrigin = str(status.apiOrigin, "CLI API origin", 2048);
  const url = new URL(apiOrigin);
  check(
    url.origin === apiOrigin && (url.protocol === "https:" || url.hostname === "127.0.0.1" || url.hostname === "localhost"),
    "Invalid CLI origin."
  );
  const organizationId = org || env.WAFFLE_ORGANIZATION_ID || status.selectedOrganizationId;
  check(
    typeof organizationId === "string" && organizationId.trim(),
    "Select a workspace with aniwaffle organizations use or --org ID."
  );
  const features = await capabilities(env);
  check(features.tts && features.voices, "Your aniwaffle CLI needs tts generate and voices list.");
  const args = ["--origin", apiOrigin, "--org", organizationId];
  return {
    apiOrigin,
    organizationId,
    designSupported: features.design,
    run(command, input, output) {
      return invoke(env, command, output ? [...args, "--output", output] : args, input);
    }
  };
}

// src/commands.ts
import { fork } from "node:child_process";
import { readFile as readFile5, mkdir as mkdir2, writeFile as writeFile5, rm as rm4 } from "node:fs/promises";
import { dirname, join as join3 } from "node:path";
import { fileURLToPath } from "node:url";

// src/renpy.ts
import { readFile as readFile2, stat as stat2 } from "node:fs/promises";
import { basename as basename2, extname as extname2 } from "node:path";
async function renpy(store) {
  const files = await store.scan((p) => p.endsWith(".rpy") || visualType(p) || contentType(p));
  const base = files.some((f) => f.startsWith("game/") && f.endsWith(".rpy")) ? "game/" : "";
  const scripts = files.filter((f) => f.startsWith(base) && f.endsWith(".rpy") && !f.startsWith(base + "tl/"));
  const paths = new Set(files);
  const warnings = [];
  const blocks = /* @__PURE__ */ new Map();
  const roles = /* @__PURE__ */ new Map();
  const declarations = /* @__PURE__ */ new Map();
  const implicit = /* @__PURE__ */ new Map();
  const unique = (map, name, file) => {
    map.set(name, map.has(name) && map.get(name) !== file ? null : file);
  };
  for (const path of files) {
    if (path.startsWith(base + "images/") && visualType(path)?.startsWith("image/")) {
      const name = basename2(path, extname2(path)).toLowerCase();
      unique(implicit, name, path);
    }
  }
  let bytes = 0;
  for (const file of scripts) {
    const path = await store.file(file);
    bytes += (await stat2(path)).size;
    check(bytes < 32 * 1024 * 1024, "Limit Ren’Py discovery to 32 MB of scripts.");
    const rows = (await readFile2(path, "utf8")).split(/\r?\n/);
    blocks.set(file, rows);
    for (const row of rows) {
      const who = row.match(/^define\s+(\w+)\s*=\s*Character\(\s*["']([^"']+)["']/);
      if (who) roles.set(who[1], who[2]);
      const image = row.match(/^image\s+([^:=]+?)\s*(?:=|:)(.*)$/);
      if (image) {
        const value = image[2].match(/^\s*(?:Movie\(\s*play\s*=\s*)?["']([^"']+)["']\s*\)?\s*(?:#.*)?$/);
        unique(declarations, image[1].trim(), value ? base + value[1] : null);
      }
      if (/config\.auto_voice/.test(row))
        warnings.push(file + " uses auto_voice. Check IDs against the engine before selecting takes.");
    }
  }
  const lines = [];
  for (const [file, rows] of blocks) {
    let scene = "", voice = null, visual2, indent = 0, visualDepth = 0;
    let blocked, voiceDepth = 0;
    for (const [i, row] of rows.entries()) {
      const raw = row.trim();
      if (!raw || raw.startsWith("#")) continue;
      const depth = row.length - row.trimStart().length;
      const source = file + ":" + (i + 1);
      const label = raw.match(/^label\s+([\w.]+)/);
      if (label) {
        scene = label[1];
        indent = depth;
        voice = null;
        visual2 = void 0;
        blocked = void 0;
        continue;
      }
      if (depth <= indent) scene = "";
      if (!scene) continue;
      if (blocked !== void 0 && depth > blocked) continue;
      blocked = void 0;
      if (depth < visualDepth) visual2 = void 0;
      if (depth !== voiceDepth) voice = null;
      if (/^(?:python\b|init\b|screen\b)/.test(raw)) {
        blocked = depth;
        visual2 = void 0;
        voice = null;
        continue;
      }
      if (/^(?:if\b|elif\b|else:|menu\b|while\b|jump\b|call\b|return\b|\$)/.test(raw)) {
        visual2 = void 0;
        voice = null;
        continue;
      }
      if (/^scene(?:\s|$)/.test(raw)) {
        visual2 = void 0;
        visualDepth = depth;
        voice = null;
        const name = raw.slice(5).trim().split(/\s+(?:with|at|onlayer)(?:\s+|$)|\s+#/)[0].replace(/:$/, "");
        const src = declarations.has(name) ? declarations.get(name) : implicit.get(name);
        if (src && paths.has(src) && visualType(src))
          visual2 = { path: src, kind: visualType(src)?.startsWith("video/") ? "animation" : "background" };
        else if (name) warnings.push(source + " · unresolved scene " + name);
        continue;
      }
      if (/^voice\b/.test(raw)) {
        voiceDepth = depth;
        const ref = raw.match(/^voice\s+["']([^"']+)["']\s*(?:#.*)?$/);
        const path = ref && base + ref[1];
        voice = path && paths.has(path) && contentType(path) ? path : null;
        if (!voice) warnings.push(source + " · unresolved voice");
        continue;
      }
      if (/^(?:play|queue|stop|sound|show|hide|with|pause|window|image|define|extend|centered|nvl)\b/.test(raw))
        continue;
      const say = raw.match(/^(?:(\w+|"(?:[^"\\]|\\.)*")\s+)?("(?:[^"\\]|\\.)*")(?:\s+id\s+([\w.-]+))?\s*(?:#.*)?$/);
      if (!say) {
        voice = null;
        continue;
      }
      let text;
      try {
        text = JSON.parse(say[2]);
      } catch {
        warnings.push(source + " · inspect string escapes");
        voice = null;
        continue;
      }
      const speaker = say[1] ?? "";
      if (text.trim())
        lines.push({
          id: say[3] || source,
          role: roles.get(speaker) ?? speaker.replace(/^"|"$/g, ""),
          text,
          scene,
          source,
          path: voice,
          visual: visual2
        });
      voice = null;
    }
  }
  if (!lines.length) warnings.push("No literal dialogue found. Inspect scripts and packed assets with the creator.");
  return { plan: { version: 1, project: basename2(store.root), mode: "files", lines }, warnings };
}

// src/import.ts
import { randomUUID as randomUUID2 } from "node:crypto";
import { lstat as lstat2, readFile as readFile3, rm as rm2, writeFile as writeFile2 } from "node:fs/promises";
import { basename as basename3, extname as extname3 } from "node:path";
var maxImportBytes = 100 * 1024 * 1024;
function matches(extension, b) {
  const magic = b.toString("latin1", 0, 4);
  if (b.length < 12) return false;
  switch (extension) {
    case ".wav":
      return b.length > 44 && magic === "RIFF" && b.toString("ascii", 8, 12) === "WAVE";
    case ".mp3":
      return magic.startsWith("ID3") || b[0] === 255 && (b[1] & 230) === 226;
    case ".flac":
      return magic === "fLaC";
    case ".ogg":
    case ".opus":
      return magic === "OggS";
    case ".m4a":
      return b.toString("ascii", 4, 8) === "ftyp";
    case ".aac":
      return b[0] === 255 && (b[1] & 246) === 240;
    case ".webm":
      return b.readUInt32BE(0) === 440786851;
    default:
      return false;
  }
}
async function importTake(store, state, fields, name, bytes) {
  const line = state.lines.find((l) => l.id === fields.id);
  check(line, "Unknown line.");
  const extension = extname3(name).toLowerCase();
  check(
    bytes.length <= maxImportBytes && matches(extension, bytes),
    "Expected a WAV, MP3, FLAC, M4A, AAC, Ogg, Opus or WebM recording up to 100 MB."
  );
  const take = {
    path: ".aniwaffle/takes/" + randomUUID2() + extension,
    label: str(fields.label ?? basename3(name), "label", 256),
    text: str(fields.text ?? line.text, "text", 5e3, true)
  };
  const path = await store.file(take.path, true);
  await writeFile2(path, bytes, { mode: 384, flag: "wx" });
  try {
    await store.saveTake(line, take, state.revision);
  } catch (e) {
    await rm2(path, { force: true });
    throw e;
  }
  return { id: line.id, take, revision: (await store.load()).revision };
}
async function importFile(store, state, fields) {
  assertRevision(state, fields.revision);
  const path = str(fields.file, "file", 4096);
  const info = await lstat2(path);
  check(info.isFile() && info.size <= maxImportBytes, "Select a regular audio file up to 100 MB.");
  return importTake(store, state, fields, basename3(path), await readFile3(path));
}

// src/changes.ts
import { randomUUID as randomUUID3 } from "node:crypto";
import { extname as extname4 } from "node:path";
import { stat as stat3, writeFile as writeFile3 } from "node:fs/promises";
function target(path) {
  check(
    !path.toLowerCase().startsWith(".aniwaffle/"),
    "Apply to game files only. Use the project adapter for packed audio."
  );
  return path;
}
var mediaKey = (path) => path.normalize("NFC").toLowerCase();
function referenceGuard(project) {
  const originals = /* @__PURE__ */ new Map();
  const linked = /* @__PURE__ */ new Set();
  for (const line of project.lines) {
    if (line.path) {
      const key = mediaKey(line.path);
      originals.set(key, (originals.get(key) ?? 0) + 1);
    }
    for (const take of line.takes) linked.add(mediaKey(take.path));
    if (line.visual) linked.add(mediaKey(line.visual.path));
  }
  return (path, take) => {
    const key = mediaKey(path);
    check(
      (originals.get(key) ?? 0) <= 1 && !linked.has(key) && (!take || !originals.has(mediaKey(take))),
      "Shared audio. Ask your agent to resolve references before replacing " + path
    );
  };
}
function plan(project) {
  const guard = referenceGuard(project);
  const byId = new Map(project.lines.map((l) => [l.id, l]));
  check(project.choices.length, "Choose at least one take first.");
  check(
    project.mode === "files",
    "Packed project. Ask the current coding agent to apply .aniwaffle/selection.json with the project adapter."
  );
  return project.choices.map((choice) => {
    check(
      choice.path && choice.originalSha256,
      "No original recording. Ask your agent to add the first voice cue to the game: " + choice.id
    );
    const line = byId.get(choice.id);
    const take = line?.takes.find((t) => t.path === choice.take);
    check(
      line && line.path === choice.path && take && take.text === choice.text,
      "Selection changed. Review " + choice.id
    );
    guard(choice.path, choice.take);
    check(
      extname4(choice.path).toLowerCase() === extname4(choice.take).toLowerCase(),
      "Different containers. Ask your agent to convert the take to match " + choice.path + " first."
    );
    return {
      id: choice.id,
      script: line.text,
      recorded: take.text,
      path: target(choice.path),
      take: choice.take,
      before: choice.originalSha256,
      after: choice.takeSha256
    };
  });
}
async function restorePlan(store, project) {
  const guard = referenceGuard(project);
  const previous = await store.read(history);
  check(previous && previous.state !== "undone", "No pending backup to restore.");
  const run2 = str(previous.run, "backup id", 36);
  check(/^[0-9a-f-]{36}$/.test(run2), "Invalid backup id.");
  const changes = [];
  for (const [i, raw] of list(previous.files, "backup files").entries()) {
    const entry = record(raw);
    const path = target(str(entry.path, "path", 1024));
    if (sha(await store.bytes(path)) === entry.before) continue;
    guard(path);
    changes.push({
      path,
      take: backup(run2, i, path),
      before: str(entry.after, "hash", 64),
      after: str(entry.before, "hash", 64)
    });
  }
  check(changes.length, "All originals are already restored.");
  return changes;
}
var backup = (run2, i, path) => ".aniwaffle/backups/" + run2 + "/" + i + extname4(path);
async function verify(store, change) {
  const before = await store.bytes(change.path);
  const after = await store.bytes(change.take);
  check(sha(before) === change.before && sha(after) === change.after, "Audio changed since review: " + change.path);
  return { before, after };
}
async function changeFiles(store, undo, confirm) {
  const project = await store.load();
  const files = undo ? await restorePlan(store, project) : plan(project);
  const action = undo ? "undo" : "apply";
  const fingerprint = revision({ action, files, revision: project.revision });
  for (const file of files) await verify(store, file);
  if (confirm === void 0) return { action, files, confirm: fingerprint, preview: true };
  check(confirm === fingerprint, "Plan changed. Preview it again.");
  const run2 = randomUUID3();
  const journal = files.map(({ path, take, before, after }) => ({ path, take, before, after }));
  if (!undo) {
    for (const [i, file] of files.entries()) {
      const path = await store.file(backup(run2, i, file.path), true);
      await writeFile3(path, (await verify(store, file)).before, { flag: "wx", mode: 384 });
    }
    await store.write(history, { run: run2, files: journal, state: "pending" });
  }
  for (const file of files) {
    const { after } = await verify(store, file);
    const mode = (await stat3(await store.file(file.path))).mode & 511;
    await store.replace(file.path, after, mode);
  }
  await store.write(history, { run: run2, files: journal, state: undo ? "undone" : "applied" });
  if (!undo) {
    const saved = await store.read(selection);
    if (saved)
      await store.write(selection, {
        ...saved,
        lines: list(saved.lines, "selection").filter((raw) => {
          const item = record(raw);
          return !files.some(
            (file) => file.path === item.path && file.take === item.take && file.before === item.originalSha256 && file.after === item.takeSha256
          );
        })
      });
  }
  return { action, files, preview: false };
}

// src/server.ts
import { randomBytes } from "node:crypto";
import { readFile as readFile4, rename as rename2, rm as rm3, writeFile as writeFile4 } from "node:fs/promises";
import { join as join2 } from "node:path";
import { createServer } from "node:http";

// src/theme.ts
var themes = ["light", "dark", "system"];
function isTheme(value) {
  return themes.some((theme) => theme === value);
}

// src/speech.ts
import { randomUUID as randomUUID4 } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
async function catalog(api) {
  const result = record(await api.run("voices list", {}));
  return list(result.voices, "voices").map(record).filter((v) => v.enabled !== false).map((v) => ({ id: str(v.id, "voice id", 256), label: str(v.label, "label", 256) }));
}
async function design(api, action, input) {
  if (!api.designSupported && action === "capabilities") return { available: false, languages: [] };
  check(api.designSupported, "Voice Design is unavailable with this CLI.");
  if (action === "capabilities") return api.run("voices design-capabilities", {});
  if (action === "design") return api.run("voices design", { language: input.language, description: input.description });
  const draftId = str(input.draftId, "draftId", 40);
  if (action === "save") return api.run("voices save-design", { draftId, name: input.name });
  if (action === "status") return api.run("voices design-status", { draftId });
  throw new Error("Unknown design action.");
}
async function generate(api, store, project, input) {
  const line = project.lines.find((l) => l.id === input.id);
  check(line, "Unknown line.");
  check(input.confirm === true, "Generation can use credits. Confirm this request first.");
  const draftId = input.draftId === void 0 ? void 0 : str(input.draftId, "draftId", 40);
  check(!draftId || api.designSupported, "Voice Design is unavailable with this CLI.");
  const text = str(input.text ?? line.text, "text", draftId ? 80 : 5e3);
  const voiceId = draftId ? void 0 : str(input.voiceId ?? line.voiceId, "voiceId", 256);
  const path = ".aniwaffle/takes/" + randomUUID4() + ".wav";
  const output = await store.file(path, true);
  let info;
  try {
    info = record(
      draftId ? await api.run("voices preview-design", { draftId, text }, output) : await api.run("tts generate", { voiceId, text, outputFormat: "pcm_48000" }, output)
    );
  } catch (failure) {
    if (!await store.bytes(path).catch(() => null)) throw failure;
    throw new StudioError({
      code: "studio_output_unconfirmed",
      status: 409,
      retryable: false,
      message: "The CLI left a recording at " + path + ". Inspect the WAV and usage before retrying."
    });
  }
  const bytes = await store.bytes(path).catch(() => null);
  if (!bytes || bytes.length <= 44 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE" || bytes.readUInt32LE(4) !== bytes.length - 8) {
    throw new StudioError({
      code: "studio_output_invalid",
      status: 502,
      retryable: false,
      message: "No complete WAV at " + path + ". Check usage before retrying."
    });
  }
  const take = { path, text, voiceId, label: voiceId || "Voice Design · " + draftId.slice(-6) };
  for (const wait of [0, 60, 180, 450]) {
    if (wait) await delay(wait);
    try {
      await store.saveTake(line, take, project.revision);
      return {
        id: line.id,
        take,
        durationMs: info.durationMs,
        requestId: info.requestId,
        revision: (await store.load()).revision
      };
    } catch (error) {
      if (error instanceof StudioError && error.code === "studio_busy") continue;
      break;
    }
  }
  throw new StudioError({
    code: "studio_take_saved",
    status: 409,
    retryable: false,
    message: "Speech already generated at " + path + ". Do not regenerate. Run list and use edit to attach the file if missing.",
    requestId: typeof info.requestId === "string" ? info.requestId : void 0
  });
}

// src/server.ts
async function body(req, upload) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size < 64e3 + (upload ? maxImportBytes : 0), "Request too large.");
    chunks.push(chunk);
  }
  if (upload) {
    const response = new Response(new Uint8Array(Buffer.concat(chunks)), {
      headers: { "Content-Type": req.headers["content-type"] }
    });
    const form = await response.formData();
    const file = form.get("file");
    check(file && typeof file !== "string", "Choose an audio file.");
    return {
      id: form.get("id"),
      revision: form.get("revision"),
      text: form.get("text") ?? void 0,
      name: file.name,
      bytes: Buffer.from(await file.arrayBuffer())
    };
  }
  return record(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}
function send(res, status, data, type = "application/json") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src blob:; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  });
  res.end(type === "application/json" ? JSON.stringify(data) : data);
}
var html = (theme) => '<!doctype html><html data-theme="' + theme + '" lang="en"><head><meta name="color-scheme" content="light dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aniwaffle Voice Studio</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/studio.css"></head><body><div id="root"></div><script src="/studio.js"></script></body></html>';
async function readTheme(config) {
  const saved = config && await readFile4(join2(config, "theme"), "utf8").catch(() => null);
  return isTheme(saved) ? saved : "system";
}
async function saveTheme(config, theme) {
  const tmp = join2(config, "theme." + randomBytes(12).toString("hex"));
  await writeFile4(tmp, theme, { mode: 384, flag: "wx" });
  try {
    await rename2(tmp, join2(config, "theme"));
  } finally {
    await rm3(tmp, { force: true });
  }
}
async function serveStudio(store, api, config) {
  const token = randomBytes(32).toString("hex");
  let busy = false;
  let origin = "";
  let project = await store.load();
  let signatures = "";
  const refresh = async (force = false) => {
    const next = await store.signature();
    if (force || signatures !== next) {
      project = await store.load();
      signatures = next;
    }
    return project;
  };
  let stop;
  const stopped = new Promise((resolve2) => {
    stop = resolve2;
  });
  async function handle(req, res) {
    if ("http://" + req.headers.host !== origin) return send(res, 421, { error: "Unknown host." });
    if (req.headers.origin && req.headers.origin !== origin) return send(res, 403, { error: "Wrong origin." });
    const url = new URL(req.url ?? "/", origin);
    const path = url.pathname;
    if (req.method === "GET" && path === "/")
      return send(res, 200, html(await readTheme(config)), "text/html; charset=utf-8");
    if (req.method === "GET" && (path === "/studio.js" || path === "/studio.css")) {
      const script = path === "/studio.js";
      const file = script ? new URL("../assets/studio-ui.js", import.meta.url) : new URL("../assets/studio-ui.css", import.meta.url);
      return send(res, 200, await readFile4(file), script ? "text/javascript" : "text/css");
    }
    if (req.headers.authorization !== "Bearer " + token)
      return send(res, 401, { error: "Open the private link from the CLI." });
    const upload = path === "/api/import";
    const type = req.headers["content-type"] ?? "";
    if (req.method === "POST" && (req.headers.origin !== origin || !(upload ? type.startsWith("multipart/form-data;") : type === "application/json")))
      return send(res, 403, { error: "Expected a same-origin request." });
    if (req.method === "GET" && path === "/api/session")
      return send(res, 200, { pid: process.pid, origin: api?.apiOrigin ?? null, workspace: api?.organizationId });
    if (req.method === "POST" && path === "/api/theme" && config) {
      const { theme } = await body(req, false);
      check(isTheme(theme), "Invalid theme.");
      await saveTheme(config, theme);
      return send(res, 200, { theme });
    }
    if (req.method === "POST" && path === "/api/stop") {
      if (busy) return send(res, 409, { error: "Studio is busy." });
      send(res, 200, { stopped: true });
      stop();
      return;
    }
    const state = await refresh(url.searchParams.has("refresh"));
    if (req.method === "GET" && path === "/api/state") {
      if (url.searchParams.get("revision") === state.revision) return send(res, 204, null);
      return send(res, 200, {
        ...state,
        designSupported: api?.designSupported ?? false,
        origin: api?.apiOrigin ?? null,
        workspace: api?.organizationId
      });
    }
    if (req.method === "GET" && path === "/api/visual") {
      const visual2 = state.lines.find((line) => line.id === url.searchParams.get("id"))?.visual;
      if (!visual2 || visual2.path !== url.searchParams.get("path")) return send(res, 404, { error: "Unknown scene." });
      return send(res, 200, await store.sceneBytes(visual2.path), visualType(visual2.path));
    }
    if (req.method === "GET" && path === "/api/audio") {
      const line = state.lines.find((l) => l.id === url.searchParams.get("id"));
      const take = url.searchParams.get("take");
      const file = take ? line?.takes.find((t) => t.path === take)?.path : line?.path;
      if (!file) return send(res, 404, { error: "Unknown audio." });
      const bytes = await store.bytes(file);
      res.setHeader("X-Audio-SHA256", sha(bytes));
      return send(res, 200, bytes, contentType(file));
    }
    if (req.method !== "POST") return send(res, 404, { error: "Unknown route." });
    const data = await body(req, upload);
    if (busy) return send(res, 409, { error: "Wait for the active operation." });
    if (data.revision !== state.revision)
      return send(res, 409, { error: "Project changed. Refresh before continuing." });
    busy = true;
    try {
      if (upload && Buffer.isBuffer(data.bytes))
        return send(res, 200, await importTake(store, state, data, str(data.name, "name", 256), data.bytes));
      if (path === "/api/script") {
        const id = str(data.id, "id", 1024);
        check(typeof data.text === "string", "Enter dialogue text.");
        return send(res, 200, await store.edit(state.revision, [{ id, text: data.text }], true));
      }
      if (path === "/api/select") {
        const reviewed = data.take === null ? void 0 : {
          originalSha256: data.originalSha256 === null ? null : str(data.originalSha256, "original hash", 64),
          takeSha256: str(data.takeSha256, "take hash", 64)
        };
        await store.select(
          state,
          str(data.id, "id", 1024),
          data.take === null ? null : str(data.take, "take", 1024),
          reviewed
        );
        return send(res, 200, { saved: true });
      }
      if (!api) return send(res, 403, { error: "Offline. Sign in with aniwaffle login and restart Studio." });
      if (path === "/api/voices") return send(res, 200, await catalog(api));
      if (path === "/api/generate") return send(res, 200, await generate(api, store, state, data));
      if (path === "/api/design") return send(res, 200, await design(api, str(data.action, "action", 40), data));
      return send(res, 404, { error: "Unknown route." });
    } finally {
      busy = false;
    }
  }
  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) return res.destroy();
      const status = error instanceof StudioError ? error.status : 400;
      send(res, status && status >= 400 && status < 600 ? status : 500, {
        error: error instanceof Error ? error.message : "Studio failed."
      });
    });
  });
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  const address = server.address();
  check(address && typeof address !== "string", "Cannot start Studio.");
  origin = "http://127.0.0.1:" + address.port;
  return { url: origin + "/#" + token, stopped, close: () => new Promise((done) => server.close(() => done())) };
}

// src/commands.ts
var inputs = {
  doctor: [],
  renpy: [],
  serve: [],
  start: [],
  status: [],
  stop: [],
  scan: [],
  check: [],
  init: ["version", "mode", "project", "lines"],
  edit: ["revision", "changes"],
  list: ["id", "query", "offset", "limit"],
  choose: ["id", "take", "revision"],
  import: ["revision", "id", "file", "label", "text"],
  generate: ["id", "text", "voiceId", "draftId", "confirm", "revision"],
  apply: ["confirm"],
  undo: ["confirm"]
};
var studioCommands = Object.keys(inputs);
async function session(file, stop = false) {
  const url = await readFile5(file, "utf8").catch((e) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
  if (!url || !/^http:\/\/127\.0\.0\.1:\d+\/#\w{64}$/.test(url)) return null;
  const { origin, hash } = new URL(url);
  const response = await fetch(origin + (stop ? "/api/stop" : "/api/session"), {
    method: stop ? "POST" : "GET",
    headers: { Authorization: "Bearer " + hash.slice(1), Origin: origin, "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(2e3)
  }).catch(() => null);
  if (!response || response.status === 401 || response.status === 404) return null;
  if (!response.ok) throw new Error("Studio is busy. Finish the current operation first.");
  return { ...await response.json(), url };
}
async function background(root, options) {
  const { api } = options;
  const args = [
    "serve",
    "--dir",
    root,
    "--json",
    "--no-open",
    ...api ? ["--online", "--origin", api.apiOrigin] : ["--offline"],
    ...api?.organizationId ? ["--org", api.organizationId] : []
  ];
  const child = fork(fileURLToPath(import.meta.url), args, {
    env: options.env,
    detached: true,
    execArgv: [],
    stdio: ["ignore", "ignore", "ignore", "ipc"]
  });
  return new Promise((ok, fail) => {
    const timeout = setTimeout(() => {
      child.kill();
      fail(new Error("Studio startup timed out."));
    }, 3e4);
    const failed = (e) => {
      clearTimeout(timeout);
      fail(e);
    };
    child.once("error", failed);
    child.once(
      "exit",
      () => failed(new Error("Studio could not start. Run studio.mjs serve in the foreground for details."))
    );
    child.once("message", (m) => {
      clearTimeout(timeout);
      child.disconnect();
      child.unref();
      ok(m);
    });
  });
}
async function run(command, body2, opts) {
  check(
    Object.keys(body2).every((k) => inputs[command].includes(k)),
    "Unknown input for " + command
  );
  const store = await StudioProject.open(opts.dir);
  const file = join3(opts.config, sha(store.root) + ".session");
  if (command === "status" || command === "stop") {
    const active = await session(file, command === "stop");
    return command === "stop" ? { stopped: !!active } : active ? { running: true, ...active } : { running: false };
  }
  if (command === "serve" || command === "start") {
    const existing = await session(file);
    if (existing) {
      check(
        existing.origin === (opts.api?.apiOrigin ?? null) && existing.workspace === opts.api?.organizationId,
        "Studio is already open with different connection settings. Run studio.mjs stop before switching."
      );
      opts.open?.(existing.url);
      return { ...existing, running: true, reused: true };
    }
    if (command === "start") {
      await store.load();
      const active = await background(store.root, opts);
      opts.open?.(active.url);
      return { ...active, running: true, reused: false };
    }
    const server = await serveStudio(store, opts.api, opts.config);
    let stop;
    const signal = new Promise((done) => {
      stop = done;
    });
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    try {
      await mkdir2(dirname(file), { mode: 448, recursive: true });
      await rm4(file, { force: true });
      await writeFile5(file, server.url, { mode: 384, flag: "wx" });
      const data = { url: server.url, pid: process.pid };
      opts.log(
        opts.json ? JSON.stringify({ ok: true, event: "studio_serving", data }) : "Aniwaffle Voice Studio · " + server.url + "\nPress Ctrl-C to stop."
      );
      process.send?.(data);
      opts.open?.(server.url);
      await Promise.race([signal, server.stopped]);
    } finally {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      await server.close();
      if (await readFile5(file, "utf8").catch(() => null) === server.url) await rm4(file, { force: true });
    }
    return { stopped: true };
  }
  if (command === "apply" || command === "undo") {
    const work = () => changeFiles(store, command === "undo", body2.confirm);
    return body2.confirm === void 0 ? work() : store.mutate(work);
  }
  if (command === "init") return store.init(body2);
  if (command === "edit") return store.edit(body2.revision, body2.changes);
  if (command === "renpy") return renpy(store);
  if (command === "scan") return store.inventory();
  const state = await store.load();
  if (command === "check") return store.validate(state);
  if (command === "list") {
    const q = str(body2.query, "query", 256, true).toLowerCase();
    const offset = body2.offset ?? 0, limit = body2.limit ?? 100;
    check(
      typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0 && typeof limit === "number" && Number.isSafeInteger(limit) && limit > 0 && limit <= 500,
      "Use offset >= 0 and limit 1–500."
    );
    const rows = state.lines.filter(
      (l) => (body2.id === void 0 || l.id === body2.id) && [l.id, l.path, l.role, l.scene, l.text, l.source].join(" ").toLowerCase().includes(q)
    );
    return {
      ...state,
      total: rows.length,
      lines: rows.slice(offset, offset + limit),
      nextOffset: rows.length > offset + limit ? offset + limit : null
    };
  }
  if (command === "import") return importFile(store, state, body2);
  assertRevision(state, body2.revision);
  if (command === "choose") {
    await store.select(state, str(body2.id, "id", 1024), body2.take === null ? null : str(body2.take, "take", 1024));
    const latest = await store.load();
    return { revision: latest.revision, choices: latest.choices };
  }
  check(command === "generate" && opts.api, "Run aniwaffle login to generate speech.");
  return generate(opts.api, store, state, body2);
}
async function runStudio(command, body2, opts) {
  try {
    return await run(command, body2, opts);
  } catch (error) {
    if (error instanceof StudioError) throw error;
    throw new StudioError({
      code: "studio_error",
      message: error instanceof Error ? error.message : "Studio failed.",
      status: 400,
      retryable: false
    });
  }
}

// src/cli.ts
var usage = `Aniwaffle Voice Studio · Node.js 20.3+
node scripts/studio.mjs <command> [--dir GAME] [--json] [--input JSON | --input @FILE] [-f name=value]

start       Open the local editor and return its private URL. Add --no-open for headless use.
serve       Serve in the foreground. Both modes default to offline. Use --online for synthesis.
status      Get the current local session
stop        Close the session for this project
doctor      Check the optional aniwaffle CLI commands with --help (no login)
scan        Inventory loose audio without writing a manifest
renpy       Extract a proposed plan and warnings from literal Ren'Py scripts
init        Create .aniwaffle/manifest.json from the scan or a version 1 plan
check       Validate the project, recordings and scene files
list        Read lines and revision. Filter with id, query, offset, limit
edit        Apply revision + changes[] to mapped script lines
import      Copy one recording using revision, id, file and optional text or label
choose      Select a take by revision, id and take path. Use JSON null to clear
generate    Synthesize a take with revision, id, voiceId or draftId, confirm=true
apply       Preview loose-file replacements. Confirm using -f confirm=HASH
undo        Preview restoration of the last batch. Confirm using -f confirm=HASH

Speech uses the signed-in aniwaffle CLI. Use --org ID to pin a workspace. Generation can use credits.
No project scripts are executed. No subcommand reads stdin. See SKILL.md for the manifest contract.`;
function openUrl(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
  child.on("error", () => {
  }).unref();
}
async function runCli({
  argv,
  env = process.env,
  writeOut = console.log,
  writeErr = console.error
}) {
  const json = argv.includes("--json");
  const result = (data) => writeOut(
    json ? JSON.stringify({ ok: true, data }) : typeof data === "string" ? data : JSON.stringify(data, null, 2)
  );
  try {
    const { positionals, values: v } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        dir: { type: "string" },
        org: { type: "string" },
        origin: { type: "string" },
        input: { type: "string" },
        field: { type: "string", short: "f", multiple: true },
        json: { type: "boolean" },
        offline: { type: "boolean" },
        online: { type: "boolean" },
        "no-open": { type: "boolean" },
        help: { type: "boolean", short: "h" }
      }
    });
    const cmd = positionals[0];
    if (!cmd || cmd === "help" || v.help) {
      result(json ? { usage } : usage);
      return 0;
    }
    check(positionals.length === 1 && studioCommands.includes(cmd), "Unknown command. Run studio.mjs --help.");
    const session2 = cmd === "start" || cmd === "serve";
    check(!v.online || session2 || cmd === "generate", "Use --online with start or serve.");
    check(!v.offline || !v.online && cmd !== "generate" && cmd !== "doctor", "Conflicting offline options.");
    check(!v["no-open"] || session2, "--no-open requires start or serve.");
    const raw = v.input ?? "{}";
    const body2 = record(JSON.parse(raw.startsWith("@") ? await readFile6(raw.slice(1), "utf8") : raw));
    for (const field of v.field ?? []) {
      const pos = field.indexOf("="), key = field.slice(0, pos), value = field.slice(pos + 1);
      check(
        pos > 0 && !Object.hasOwn(body2, key) && !Object.hasOwn(Object.prototype, key),
        "Expected unique -f name=value."
      );
      try {
        body2[key] = JSON.parse(value);
      } catch {
        body2[key] = value;
      }
    }
    if (cmd === "doctor") {
      result(await capabilities(env));
      return 0;
    }
    if (cmd === "generate") check(body2.confirm === true, "Generation can use credits. Confirm first.");
    const api = v.online || cmd === "generate" ? await connect(env, v.org, v.origin) : void 0;
    result(
      await runStudio(cmd, body2, {
        dir: v.dir,
        env,
        config: join4(env.HOME || env.USERPROFILE || homedir2(), ".aniwaffle-voice-studio"),
        api,
        json,
        open: v["no-open"] ? void 0 : openUrl,
        log: writeErr
      })
    );
    return 0;
  } catch (e) {
    const error = e instanceof StudioError ? e : new StudioError({
      code: "invalid_input",
      status: 400,
      retryable: false,
      message: e instanceof Error ? e.message : "Invalid input."
    });
    writeErr(
      json ? JSON.stringify({
        ok: false,
        error: { code: error.code, message: error.message, retryable: error.retryable, requestId: error.requestId }
      }) : error.message
    );
    return error.status === 409 ? 5 : error.status >= 500 ? 1 : 2;
  }
}
if (process.argv[1] && pathToFileURL(await realpath2(process.argv[1])).href === import.meta.url)
  process.exitCode = await runCli({ argv: process.argv.slice(2) });
export {
  runCli
};
