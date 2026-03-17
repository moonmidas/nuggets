import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  bind,
  makeKeyFromText,
  makeRoleKeys,
  softmaxTemp,
  stackAndUnitNorm,
  type ComplexVector,
} from "./core.js";

export interface NoteLink {
  to: string;
  reason: string;
  createdAt: string;
}

export interface NoteVectorSpec {
  seed: number;
  basis: string[];
}

export interface MemoryNote {
  id: string;
  nuggetName: string;
  title: string;
  content: string;
  tags: string[];
  links: NoteLink[];
  vector: NoteVectorSpec;
  hidden: boolean;
  kind: "fact" | "note";
  sourceKey?: string;
  hits: number;
  lastHitSession: string;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string;
  lastRewrittenAt?: string;
  archivedAt?: string;
}

interface GraphFile {
  version: number;
  notes: MemoryNote[];
}

export interface SearchNotesResult {
  note: MemoryNote;
  score: number;
  vectorScore: number;
  textScore: number;
}

function defaultGraph(): GraphFile {
  return { version: 1, notes: [] };
}

function normaliseWhitespace(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/\s+/g, "-");
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "but",
  "by",
  "for",
  "from",
  "has",
  "have",
  "i",
  "in",
  "is",
  "it",
  "its",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "was",
  "with",
]);

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9/_:-]{2,}/g) || [])
    .filter((token) => !STOP_WORDS.has(token));
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function scoreTextMatch(note: MemoryNote, query: string): number {
  const haystack = `${note.title}\n${note.content}\n${note.tags.join(" ")}`.toLowerCase();
  const q = query.toLowerCase().trim();
  if (!q) return 0;

  let score = 0;
  if (haystack.includes(q)) score += 0.75;
  const qTokens = unique(tokenize(q));
  const noteTokens = new Set(tokenize(haystack));
  let overlap = 0;
  for (const token of qTokens) {
    if (noteTokens.has(token)) overlap++;
  }
  if (qTokens.length > 0) {
    score += overlap / qTokens.length;
  }
  return score;
}

function cosineFromRows(a: Float64Array, b: Float64Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

function titleToTags(title: string): string[] {
  const lower = title.toLowerCase();
  const tags: string[] = [];
  if (lower.startsWith("pref:")) tags.push("preferences");
  if (lower.startsWith("learn")) tags.push("learnings");
  if (lower.includes("/") || lower.includes(".")) tags.push("files");
  return tags;
}

function dedupeLinks(links: NoteLink[]): NoteLink[] {
  const seen = new Set<string>();
  const result: NoteLink[] = [];
  for (const link of links) {
    const key = `${link.to}::${link.reason.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(link);
  }
  return result;
}

export class NuggetGraph {
  private readonly graphDir: string;
  private readonly graphPath: string;

  constructor(
    private readonly saveDir: string,
    private readonly nuggetName: string,
    private readonly D: number,
  ) {
    this.graphDir = join(saveDir, "graph");
    this.graphPath = join(this.graphDir, "graph.json");
  }

  listNotes(opts?: { includeHidden?: boolean }): MemoryNote[] {
    const graph = this.load();
    return graph.notes
      .filter((note) => note.nuggetName === this.nuggetName)
      .filter((note) => opts?.includeHidden ? true : !note.hidden)
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  }

  getNote(id: string): MemoryNote | null {
    return this.load().notes.find(
      (note) => note.nuggetName === this.nuggetName && note.id === id,
    ) || null;
  }

  findNoteByTitle(title: string): MemoryNote | null {
    const lower = title.trim().toLowerCase();
    return this.listNotes({ includeHidden: true }).find((note) => (
      note.title.trim().toLowerCase() === lower || note.id === title
    )) || null;
  }

  upsertFactNote(
    key: string,
    value: string,
    meta?: { hits?: number; lastHitSession?: string },
  ): MemoryNote {
    const graph = this.load();
    const now = new Date().toISOString();
    const existing = graph.notes.find((note) =>
      note.nuggetName === this.nuggetName &&
      note.kind === "fact" &&
      note.sourceKey?.toLowerCase() === key.toLowerCase()
    );

    const note = existing ?? {
      id: `fact-${this.nuggetName}-${randomUUID().slice(0, 8)}`,
      nuggetName: this.nuggetName,
      title: key.trim(),
      content: "",
      tags: [],
      links: [],
      vector: { seed: 0, basis: [] },
      hidden: false,
      kind: "fact" as const,
      sourceKey: key.trim(),
      hits: 0,
      lastHitSession: "",
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: now,
    };

    note.title = key.trim();
    note.content = normaliseWhitespace(value);
    note.hidden = false;
    note.tags = unique([
      ...note.tags,
      this.nuggetName,
      ...titleToTags(key),
    ]).map(normalizeTag).filter(Boolean);
    note.hits = meta?.hits ?? note.hits;
    note.lastHitSession = meta?.lastHitSession ?? note.lastHitSession;
    note.updatedAt = now;
    note.vector = this.buildVectorSpec(note);

    if (!existing) {
      graph.notes.push(note);
    }

    this.save(graph);
    return note;
  }

  createNote(title: string, content: string, tags: string[] = []): MemoryNote {
    const graph = this.load();
    const now = new Date().toISOString();
    const note: MemoryNote = {
      id: `note-${this.nuggetName}-${randomUUID().slice(0, 8)}`,
      nuggetName: this.nuggetName,
      title: title.trim(),
      content: normaliseWhitespace(content),
      tags: unique([this.nuggetName, ...titleToTags(title), ...tags.map(normalizeTag)]).filter(Boolean),
      links: [],
      vector: { seed: 0, basis: [] },
      hidden: false,
      kind: "note",
      hits: 0,
      lastHitSession: "",
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: now,
    };
    note.vector = this.buildVectorSpec(note);
    graph.notes.push(note);
    this.save(graph);
    return note;
  }

  editNote(
    noteId: string,
    newContent: string,
    updates?: { tags?: string[]; title?: string; hidden?: boolean; rewrittenAt?: string },
  ): MemoryNote | null {
    const graph = this.load();
    const note = graph.notes.find((entry) =>
      entry.nuggetName === this.nuggetName && entry.id === noteId
    );
    if (!note) return null;

    note.content = normaliseWhitespace(newContent);
    if (updates?.title) note.title = updates.title.trim();
    if (note.kind === "fact") note.sourceKey = note.title;
    if (updates?.tags) note.tags = unique(updates.tags.map(normalizeTag)).filter(Boolean);
    if (typeof updates?.hidden === "boolean") note.hidden = updates.hidden;
    note.updatedAt = new Date().toISOString();
    if (updates?.rewrittenAt) note.lastRewrittenAt = updates.rewrittenAt;
    note.vector = this.buildVectorSpec(note);
    this.save(graph);
    return note;
  }

  updateNote(noteId: string, updates: Partial<Omit<MemoryNote, "id" | "nuggetName">>): MemoryNote | null {
    const graph = this.load();
    const note = graph.notes.find((entry) =>
      entry.nuggetName === this.nuggetName && entry.id === noteId
    );
    if (!note) return null;

    if (typeof updates.title === "string") note.title = updates.title.trim();
    if (typeof updates.content === "string") note.content = normaliseWhitespace(updates.content);
    if (note.kind === "fact") note.sourceKey = note.title;
    if (updates.tags) note.tags = unique(updates.tags.map(normalizeTag)).filter(Boolean);
    if (updates.links) note.links = dedupeLinks(updates.links);
    if (typeof updates.hidden === "boolean") note.hidden = updates.hidden;
    if (typeof updates.hits === "number") note.hits = updates.hits;
    if (typeof updates.lastHitSession === "string") note.lastHitSession = updates.lastHitSession;
    if (typeof updates.lastAccessedAt === "string") note.lastAccessedAt = updates.lastAccessedAt;
    if (typeof updates.lastRewrittenAt === "string") note.lastRewrittenAt = updates.lastRewrittenAt;
    if (typeof updates.archivedAt === "string") note.archivedAt = updates.archivedAt;
    if (typeof updates.kind === "string") note.kind = updates.kind;
    if (typeof updates.sourceKey === "string") note.sourceKey = updates.sourceKey;

    note.updatedAt = new Date().toISOString();
    note.vector = this.buildVectorSpec(note);
    this.save(graph);
    return note;
  }

  removeFactNote(key: string): boolean {
    const graph = this.load();
    const before = graph.notes.length;
    graph.notes = graph.notes.filter((note) => !(
      note.nuggetName === this.nuggetName &&
      note.kind === "fact" &&
      note.sourceKey?.toLowerCase() === key.toLowerCase()
    ));
    if (graph.notes.length === before) return false;
    this.removeDanglingLinks(graph);
    this.save(graph);
    return true;
  }

  addLink(fromId: string, toId: string, reason: string): boolean {
    if (fromId === toId) return false;
    const graph = this.load();
    const from = graph.notes.find((note) => note.nuggetName === this.nuggetName && note.id === fromId);
    const to = graph.notes.find((note) => note.nuggetName === this.nuggetName && note.id === toId);
    if (!from || !to) return false;

    const timestamp = new Date().toISOString();
    from.links = dedupeLinks([...from.links, { to: to.id, reason: normaliseWhitespace(reason), createdAt: timestamp }]);
    to.links = dedupeLinks([...to.links, { to: from.id, reason: normaliseWhitespace(reason), createdAt: timestamp }]);
    from.vector = this.buildVectorSpec(from);
    to.vector = this.buildVectorSpec(to);
    from.updatedAt = timestamp;
    to.updatedAt = timestamp;
    this.save(graph);
    return true;
  }

  deleteNote(noteId: string, hard = false): boolean {
    const graph = this.load();
    const note = graph.notes.find((entry) => entry.nuggetName === this.nuggetName && entry.id === noteId);
    if (!note) return false;

    if (hard) {
      graph.notes = graph.notes.filter((entry) => entry.id !== noteId);
      this.removeDanglingLinks(graph);
      this.save(graph);
      return true;
    }

    note.hidden = true;
    note.archivedAt = new Date().toISOString();
    note.updatedAt = note.archivedAt;
    note.vector = this.buildVectorSpec(note);
    this.save(graph);
    return true;
  }

  removeAllNotes(): void {
    const graph = this.load();
    graph.notes = graph.notes.filter((note) => note.nuggetName !== this.nuggetName);
    this.removeDanglingLinks(graph);
    this.save(graph);
  }

  recordHit(noteId: string, sessionId = ""): void {
    const graph = this.load();
    const note = graph.notes.find((entry) => entry.nuggetName === this.nuggetName && entry.id === noteId);
    if (!note) return;
    if (!sessionId || note.lastHitSession !== sessionId) {
      note.hits += 1;
      note.lastHitSession = sessionId;
    }
    note.lastAccessedAt = new Date().toISOString();
    note.updatedAt = note.lastAccessedAt;
    this.save(graph);
  }

  mergeNotes(targetId: string, sourceId: string, reason: string): MemoryNote | null {
    if (targetId === sourceId) return null;
    const graph = this.load();
    const target = graph.notes.find((note) => note.nuggetName === this.nuggetName && note.id === targetId);
    const source = graph.notes.find((note) => note.nuggetName === this.nuggetName && note.id === sourceId);
    if (!target || !source) return null;

    const mergedLines = unique([
      ...target.content.split("\n").map((line) => line.trim()).filter(Boolean),
      ...source.content.split("\n").map((line) => line.trim()).filter(Boolean),
    ]);
    target.content = mergedLines.join("\n");
    target.tags = unique([...target.tags, ...source.tags]).map(normalizeTag).filter(Boolean);
    target.links = dedupeLinks([
      ...target.links,
      ...source.links.filter((link) => link.to !== target.id && link.to !== source.id),
    ]);
    target.hits += source.hits;
    target.updatedAt = new Date().toISOString();
    target.lastRewrittenAt = target.updatedAt;
    target.vector = this.buildVectorSpec(target);

    source.hidden = true;
    source.archivedAt = target.updatedAt;
    source.updatedAt = target.updatedAt;
    source.links = dedupeLinks([
      ...source.links.filter((link) => link.to !== target.id),
      { to: target.id, reason: normaliseWhitespace(reason), createdAt: target.updatedAt },
    ]);
    source.vector = this.buildVectorSpec(source);

    for (const note of graph.notes) {
      if (note.nuggetName !== this.nuggetName) continue;
      note.links = note.links.map((link) =>
        link.to === source.id ? { ...link, to: target.id } : link
      );
      note.links = dedupeLinks(note.links);
      note.vector = this.buildVectorSpec(note);
    }

    this.save(graph);
    return target;
  }

  searchNotes(query: string, limit = 5): SearchNotesResult[] {
    const notes = this.listNotes().filter((note) => !note.hidden);
    if (notes.length === 0) return [];

    const queryVector = this.vectorFromBasis(this.buildQueryBasis(query));
    const queryRow = stackAndUnitNorm([queryVector])[0];

    const scored = notes.map((note) => {
      const noteVector = this.vectorFromSpec(note.vector);
      const noteRow = stackAndUnitNorm([noteVector])[0];
      const vectorScore = (cosineFromRows(queryRow, noteRow) + 1) / 2;
      const textScore = scoreTextMatch(note, query);
      const score = (vectorScore * 0.45) + (Math.min(textScore, 1.5) / 1.5 * 0.55);
      return { note, score, vectorScore, textScore };
    }).sort((a, b) => b.score - a.score);

    const probs = softmaxTemp(new Float64Array(scored.map((entry) => entry.score)), 0.35);
    return scored.slice(0, limit).map((entry, index) => ({
      ...entry,
      score: probs[index] ?? entry.score,
    }));
  }

  private buildVectorSpec(note: Pick<MemoryNote, "id" | "title" | "content" | "tags" | "links" | "kind">): NoteVectorSpec {
    const basis = this.buildNoteBasis(note);
    return {
      seed: basis.join("|").length,
      basis,
    };
  }

  private buildNoteBasis(note: Pick<MemoryNote, "id" | "title" | "content" | "tags" | "links" | "kind">): string[] {
    const titleTokens = tokenize(note.title).slice(0, 4).map((token) => `title:${token}`);
    const contentTokens = tokenize(note.content).slice(0, 6).map((token) => `content:${token}`);
    const tagTokens = note.tags.slice(0, 6).map((tag) => `tag:${normalizeTag(tag)}`);
    const linkTokens = note.links.slice(0, 4).map((link) => `link:${link.to}`);
    return unique([
      `kind:${note.kind}`,
      `note:${note.id}`,
      ...titleTokens,
      ...contentTokens,
      ...tagTokens,
      ...linkTokens,
    ]).slice(0, 16);
  }

  private buildQueryBasis(query: string): string[] {
    const queryTokens = tokenize(query).slice(0, 10);
    if (queryTokens.length === 0) return [`query:${query.trim().toLowerCase()}`];
    return unique(queryTokens.map((token) => `query:${token}`));
  }

  private vectorFromSpec(spec: NoteVectorSpec): ComplexVector {
    return this.vectorFromBasis(spec.basis);
  }

  private vectorFromBasis(basis: string[]): ComplexVector {
    const terms = basis.length > 0 ? basis : ["empty"];
    const roleKeys = makeRoleKeys(this.D, terms.length);
    const re = new Float64Array(this.D);
    const im = new Float64Array(this.D);

    for (let i = 0; i < terms.length; i++) {
      const tokenKey = makeKeyFromText(terms[i], this.D);
      const bound = bind(roleKeys[i], tokenKey);
      for (let d = 0; d < this.D; d++) {
        re[d] += bound.re[d];
        im[d] += bound.im[d];
      }
    }

    const scale = 1 / Math.sqrt(terms.length);
    for (let d = 0; d < this.D; d++) {
      re[d] *= scale;
      im[d] *= scale;
    }
    return { re, im };
  }

  private load(): GraphFile {
    if (!existsSync(this.graphPath)) return defaultGraph();
    try {
      return JSON.parse(readFileSync(this.graphPath, "utf-8")) as GraphFile;
    } catch {
      return defaultGraph();
    }
  }

  private save(graph: GraphFile): void {
    mkdirSync(this.graphDir, { recursive: true });
    const tmpPath = `${this.graphPath}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(graph, null, 2) + "\n");
    renameSync(tmpPath, this.graphPath);
  }

  private removeDanglingLinks(graph: GraphFile): void {
    const validIds = new Set(graph.notes.map((note) => note.id));
    for (const note of graph.notes) {
      note.links = note.links.filter((link) => validIds.has(link.to) && link.to !== note.id);
      note.links = dedupeLinks(note.links);
      note.vector = this.buildVectorSpec(note);
    }
  }
}
