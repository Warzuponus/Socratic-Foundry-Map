#!/usr/bin/env node
/**
 * apply-standard-links.mjs — add reviewed topic→standard links to topics.json
 * and mirror them into curriculum-alignments.json (when present).
 *
 * Reads every adaptation/us/links/*.json file:
 *   { "framework": "ccss-math", "links": [ { "topicId", "standards": [ { "key", "alignment" } ], "note"? } ] }
 * and appends each standard key to that topic's `standards` array (no duplicates)
 * as well as a matching US jurisdiction context in curriculum-alignments.json.
 * Alignment ("full" / "partial") and notes stay in the links files as the record
 * of why each link exists. Then widens gradeStart/gradeEnd so each topic's grades
 * include the grade of every linked Common Core or NGSS K-5 standard (ranges are
 * only widened, never narrowed). Safe to re-run. Refreshes manifest checksums and
 * teaching-research.json's topicFileSha256 binding.
 *
 *   node scripts/apply-standard-links.mjs
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = resolve(ROOT, 'data');
const LINKS = resolve(ROOT, 'adaptation', 'us', 'links');
const load = (p) => JSON.parse(readFileSync(p, 'utf8'));
const save = (p, obj) => writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
const sha256Of = (buf) => createHash('sha256').update(buf).digest('hex');
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const topicsFile = resolve(DATA, 'topics.json');
const topics = load(topicsFile);
const byId = new Map(topics.topics.map((t) => [t.id, t]));
const curricula = load(resolve(DATA, 'curriculum-standards.json')).curricula;
const known = new Set(curricula.flatMap((c) => c.topics.map((s) => s.key)));

// US standard key → grade index (same rule as americanize.mjs).
const GRADES = ['PK', 'K', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const stdGrade = new Map();
for (const c of curricula) {
  for (const s of c.topics) {
    let gl = null;
    if (c.slug.startsWith('ccss')) gl = s.data?.gradeLevel ?? null;
    if (c.slug === 'ngss-k5') gl = s.code.split('-')[0];
    if (gl == null) continue;
    gl = String(gl).replace(/^Grade /, '').replace(/^Kindergarten$/, 'K');
    const i = GRADES.indexOf(gl);
    if (i >= 0) stdGrade.set(s.key, i);
  }
}

const alignmentsFile = resolve(DATA, 'curriculum-alignments.json');
const hasAlignments = existsSync(alignmentsFile);
const alignmentsDoc = hasAlignments ? load(alignmentsFile) : null;

// Track which standard keys are already recorded per topicId in curriculum-alignments.json
const alignedKeysByTopic = new Map();
if (hasAlignments) {
  for (const row of alignmentsDoc.alignments) {
    if (!alignedKeysByTopic.has(row.topicId)) alignedKeysByTopic.set(row.topicId, new Set());
    for (const k of row.standards) alignedKeysByTopic.get(row.topicId).add(k);
  }
}

let added = 0;
let alignmentRowsAdded = 0;
for (const file of readdirSync(LINKS).filter((f) => f.endsWith('.json')).sort()) {
  const { links } = load(resolve(LINKS, file));
  for (const link of links) {
    const t = byId.get(link.topicId);
    if (!t) throw new Error(`${file}: unknown topic ${link.topicId}`);
    const toMirror = [];
    for (const { key } of link.standards) {
      if (!known.has(key)) throw new Error(`${file}: unknown standard ${key}`);
      if (!t.standards.includes(key)) {
        t.standards.push(key);
        added++;
      }
      if (hasAlignments && !alignedKeysByTopic.get(t.id)?.has(key)) {
        toMirror.push(key);
      }
    }
    if (hasAlignments && toMirror.length > 0) {
      // Find an existing US context for this topic (preferring Common Core / non-ageOnly).
      const usRows = alignmentsDoc.alignments.filter(
        (r) => r.topicId === t.id && r.scope === 'jurisdiction' && r.country === 'US' && !r.ageOnly,
      );
      let target = usRows.find((r) => r.region === 'Common Core') ?? usRows.find((r) => !r.region) ?? usRows[0];
      if (target) {
        for (const key of toMirror) {
          if (!target.standards.includes(key)) target.standards.push(key);
        }
        target.standards.sort(compare);
      } else {
        // Compute age range from any existing US context (including ageOnly) or the
        // topic's base age range, widened by the mirrored standards so re-running
        // americanize.mjs is strictly idempotent.
        const anyUsRows = alignmentsDoc.alignments.filter(
          (r) => r.topicId === t.id && r.scope === 'jurisdiction' && r.country === 'US' && r.ageRangeStart != null,
        );
        const grades = toMirror.map((k) => stdGrade.get(k)).filter((g) => g != null);
        const stdStart = grades.length ? Math.min(...grades) + 4 : null;
        const stdEnd = grades.length ? Math.max(...grades) + 5 : null;
        const baseStart = anyUsRows.length ? Math.min(...anyUsRows.map((r) => r.ageRangeStart)) : (t.ageRangeStart ?? stdStart ?? 5);
        const baseEnd = anyUsRows.length ? Math.max(...anyUsRows.map((r) => r.ageRangeEnd ?? r.ageRangeStart + 1)) : (t.ageRangeEnd ?? stdEnd ?? baseStart + 1);
        const ageStart = stdStart != null ? Math.min(baseStart, stdStart) : baseStart;
        const ageEnd = stdEnd != null ? Math.max(baseEnd, stdEnd) : baseEnd;
        const newRow = {
          topicId: t.id,
          scope: 'jurisdiction',
          country: 'US',
          region: 'Common Core',
          ageRangeStart: ageStart,
          ageRangeEnd: Math.max(ageStart, ageEnd),
          standards: [...new Set(toMirror)].sort(compare),
        };
        alignmentsDoc.alignments.push(newRow);
        alignmentRowsAdded++;
      }
      if (!alignedKeysByTopic.has(t.id)) alignedKeysByTopic.set(t.id, new Set());
      for (const key of toMirror) alignedKeysByTopic.get(t.id).add(key);
    }
  }
}

let widened = 0;
for (const t of topics.topics) {
  if (t.gradeStart === undefined) continue;
  let lo = GRADES.indexOf(t.gradeStart);
  let hi = GRADES.indexOf(t.gradeEnd);
  for (const key of t.standards) {
    const g = stdGrade.get(key);
    if (g != null) { lo = Math.min(lo, g); hi = Math.max(hi, g); }
  }
  if (GRADES[lo] !== t.gradeStart || GRADES[hi] !== t.gradeEnd) {
    t.gradeStart = GRADES[lo];
    t.gradeEnd = GRADES[hi];
    widened++;
  }
}
save(topicsFile, topics);

if (hasAlignments) {
  alignmentsDoc.alignments.sort(
    (a, b) =>
      compare(a.topicId, b.topicId) ||
      compare(a.scope ?? '', b.scope ?? '') ||
      compare(a.country ?? '', b.country ?? '') ||
      compare(a.region ?? '', b.region ?? '') ||
      compare(a.framework ?? '', b.framework ?? '') ||
      a.ageRangeStart - b.ageRangeStart ||
      a.ageRangeEnd - b.ageRangeEnd,
  );
  save(alignmentsFile, alignmentsDoc);
}

// Keep teaching-research.json's topicFileSha256 bound to the updated topics.json.
const topicsSha = sha256Of(readFileSync(topicsFile));
const researchFile = resolve(DATA, 'teaching-research.json');
if (existsSync(researchFile)) {
  const research = load(researchFile);
  if (research.topicFileSha256 !== topicsSha) {
    research.topicFileSha256 = topicsSha;
    save(researchFile, research);
  }
}

const manifestFile = resolve(DATA, 'manifest.json');
const manifest = load(manifestFile);
manifest.counts.topicStandardLinks = topics.topics.reduce((n, t) => n + t.standards.length, 0);
if (hasAlignments) manifest.counts.curriculumAlignments = alignmentsDoc.alignments.length;
if (manifest.teachingResearch && existsSync(researchFile)) {
  manifest.teachingResearch.topicFileSha256 = topicsSha;
}
for (const name of Object.keys(manifest.files)) {
  const filePath = resolve(DATA, name);
  if (!existsSync(filePath)) continue;
  const buf = readFileSync(filePath);
  manifest.files[name] = { bytes: buf.length, sha256: sha256Of(buf) };
}
save(manifestFile, manifest);
console.log(
  `added ${added} topic→standard links (${alignmentRowsAdded} new US alignment contexts); ` +
    `total ${manifest.counts.topicStandardLinks}; widened grades on ${widened} topics`,
);
