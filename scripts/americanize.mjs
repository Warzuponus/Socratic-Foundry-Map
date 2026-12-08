#!/usr/bin/env node
/**
 * americanize.mjs — convert the taxonomy's UK English to US English and add
 * US grade levels. Rewrites data/*.json in place, then refreshes the manifest.
 *
 * Safe to re-run: rules only match UK forms, so a second run changes nothing.
 *
 *   node scripts/americanize.mjs
 *
 * Writes for review:
 *   adaptation/us/changes.csv      every skill-map text field changed (before/after)
 *   adaptation/us/review-needed.md topics a person should rewrite
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skipText, exactRewrites, phraseRules, yearRules, reviewFlags } from '../adaptation/us/rules.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = resolve(ROOT, 'data');
const US = resolve(ROOT, 'adaptation', 'us');
const load = (p) => JSON.parse(readFileSync(p, 'utf8'));
const save = (p, obj) => writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
const sha256Of = (buf) => createHash('sha256').update(buf).digest('hex');

const spelling = load(resolve(US, 'spelling.json'));

const matchCase = (src, out) => {
  if (src === src.toUpperCase() && src.length > 1) return out.toUpperCase();
  if (src[0] === src[0].toUpperCase()) return out[0].toUpperCase() + out.slice(1);
  return out;
};

const skipped = new Set();

function convertLine(text) {
  if (typeof text !== 'string' || !text) return text;
  if (skipText.some((rx) => rx.test(text))) {
    skipped.add(text);
    return text;
  }
  let out = text;
  for (const [from, to] of exactRewrites) out = out.split(from).join(to);
  for (const [rx, to] of phraseRules) out = out.replace(rx, to);
  for (const [rx, to] of yearRules) out = out.replace(rx, to);
  out = out.replace(/[A-Za-z]+/g, (w) => {
    const hit = spelling[w.toLowerCase()];
    return hit ? matchCase(w, hit) : w;
  });
  // A sentence that now starts with a lowercase "grades"/"grade" gets a capital.
  out = out.replace(/^(grades?|kindergarten)\b/, (w) => w[0].toUpperCase() + w.slice(1));
  return out;
}

function convert(text, { preserveStandardsLines = false } = {}) {
  if (typeof text !== 'string' || !text) return text;
  if (!preserveStandardsLines) return convertLine(text);
  return text
    .split('\n')
    .map((line) => (/^\s*-\s*\*\*Standards\s*[—–-]/i.test(line) ? line : convertLine(line)))
    .join('\n');
}

// --- change log --------------------------------------------------------------
const changes = [['file', 'id', 'field', 'before', 'after']];
const track = (file, id, field, before, after) => {
  if (before !== after) changes.push([file, id, field, before, after]);
  return after;
};

// --- grades ------------------------------------------------------------------
const GRADES = ['PK', 'K', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const gradeIndex = (age) => Math.min(Math.max(age - 4, 0), GRADES.length - 1); // age 4 → PK, 5 → K

const standards = load(resolve(DATA, 'curriculum-standards.json'));
const stdGrade = new Map(); // US standard key → grade index
for (const c of standards.curricula) {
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

// Optional US jurisdiction age contexts from curriculum-alignments.json.
const usAgeByTopic = new Map(); // topicId → { minStart, maxEnd }
const alignmentsFile = resolve(DATA, 'curriculum-alignments.json');
if (existsSync(alignmentsFile)) {
  const alignments = load(alignmentsFile);
  for (const row of alignments.alignments ?? []) {
    if (row.scope === 'jurisdiction' && row.country === 'US' && row.ageRangeStart != null) {
      const cur = usAgeByTopic.get(row.topicId);
      const start = row.ageRangeStart;
      const end = row.ageRangeEnd ?? row.ageRangeStart + 1;
      if (!cur) usAgeByTopic.set(row.topicId, { minStart: start, maxEnd: end });
      else {
        cur.minStart = Math.min(cur.minStart, start);
        cur.maxEnd = Math.max(cur.maxEnd, end);
      }
    }
  }
}

// --- topics ------------------------------------------------------------------
const topicsFile = resolve(DATA, 'topics.json');
const topics = load(topicsFile);
const reviews = [];
topics.topics = topics.topics.map((t) => {
  const f = (field) => track('topics.json', t.id, field, t[field], convert(t[field]));
  const next = { ...t };
  next.domain = f('domain');
  next.name = f('name');
  next.description = f('description');
  next.assessmentPrompt = f('assessmentPrompt');
  next.evidence = t.evidence.map((e, i) => track('topics.json', t.id, `evidence[${i}]`, e, convert(e)));
  if (Array.isArray(t.progression)) {
    next.progression = t.progression.map((band, bi) => {
      const b = { ...band };
      b.scope = track('topics.json', t.id, `progression[${bi}].scope`, band.scope, convert(band.scope));
      if (Array.isArray(band.evidence)) {
        b.evidence = band.evidence.map((e, ei) =>
          track('topics.json', t.id, `progression[${bi}].evidence[${ei}]`, e, convert(e)),
        );
      }
      return b;
    });
  }

  // US grade band: prefer US alignment age contexts when present, otherwise use
  // the topic's age range; then widen to cover any linked US standard.
  const usCtx = usAgeByTopic.get(t.id);
  const baseStart = usCtx ? usCtx.minStart : t.ageRangeStart;
  const baseEnd = usCtx ? usCtx.maxEnd : t.ageRangeEnd;
  if (baseStart != null) {
    let lo = gradeIndex(baseStart);
    // ageRangeEnd behaves like an exclusive upper bound (ages 5–6 is a K topic).
    let hi = Math.max(lo, gradeIndex((baseEnd ?? baseStart + 1) - 1));
    for (const key of t.standards) {
      const sg = stdGrade.get(key);
      if (sg != null) { lo = Math.min(lo, sg); hi = Math.max(hi, sg); }
    }
    next.gradeStart = GRADES[lo];
    next.gradeEnd = GRADES[hi];
  }

  const progTexts = (next.progression ?? []).flatMap((b) => [b.scope, ...(b.evidence ?? [])]);
  const text = [next.name, next.description, next.assessmentPrompt, ...next.evidence, ...progTexts].join(' \n ');
  const hits = reviewFlags
    .filter(([rx, , subject, unless]) => (!subject || subject === t.subject) && rx.test(text) && !(unless && unless.test(text)))
    .map(([, reason]) => reason);
  if (hits.length) reviews.push({ t: next, hits });

  // Keep field order stable: grades sit next to the age range.
  const { gradeStart, gradeEnd, ...rest } = next;
  const ordered = {};
  let insertedGrades = false;
  for (const [k, v] of Object.entries(rest)) {
    ordered[k] = v;
    if (k === 'ageRangeEnd' && gradeStart) {
      ordered.gradeStart = gradeStart;
      ordered.gradeEnd = gradeEnd;
      insertedGrades = true;
    }
  }
  if (!insertedGrades && gradeStart) {
    ordered.gradeStart = gradeStart;
    ordered.gradeEnd = gradeEnd;
  }
  return ordered;
});
save(topicsFile, topics);

// --- dependencies -------------------------------------------------------------
const depsFile = resolve(DATA, 'dependencies.json');
const deps = load(depsFile);
for (const d of deps.dependencies) {
  d.reason = track('dependencies.json', `${d.topicId}>${d.prerequisiteId}`, 'reason', d.reason, convert(d.reason));
}
save(depsFile, deps);

// --- clusters -------------------------------------------------------------------
const clustersFile = resolve(DATA, 'clusters.json');
const clusters = load(clustersFile);
clusters.clusters = clusters.clusters.map((c) => {
  const id = `${c.subject}/${c.domain}/${c.ageRangeStart}`;
  return {
    subject: c.subject,
    domain: track('clusters.json', id, 'domain', c.domain, convert(c.domain)),
    ageRangeStart: c.ageRangeStart,
    gradeStart: GRADES[gradeIndex(c.ageRangeStart)],
    summary: track('clusters.json', id, 'summary', c.summary, convert(c.summary)),
  };
});
save(clustersFile, clusters);

// --- teaching research (optional) -----------------------------------------------
const RESEARCH_SKIP_KEYS = new Set([
  'id',
  'topicId',
  'sourceIds',
  'reteachPrerequisiteId',
  'method',
  'kind',
  'schemaVersion',
  'namespace',
  'confidence',
  'sources',
  'authorship',
  'reviewNotes',
  'publicationNotes',
]);

let researchChanged = 0;
function localizeResearch(value, key = '') {
  if (RESEARCH_SKIP_KEYS.has(key) || value == null) return value;
  if (typeof value === 'string') {
    const out = convert(value, { preserveStandardsLines: true });
    if (out !== value) researchChanged++;
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => localizeResearch(item));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = localizeResearch(v, k);
    return out;
  }
  return value;
}

const topicsSha = sha256Of(readFileSync(topicsFile));
const researchFile = resolve(DATA, 'teaching-research.json');
if (existsSync(researchFile)) {
  const research = load(researchFile);
  research.topicFileSha256 = topicsSha;
  research.records = research.records.map((r) => ({
    ...r,
    pedagogy: localizeResearch(r.pedagogy),
    learn: localizeResearch(r.learn),
    assess: localizeResearch(r.assess),
  }));
  save(researchFile, research);
}

// --- manifest -------------------------------------------------------------------
const manifestFile = resolve(DATA, 'manifest.json');
const manifest = load(manifestFile);
manifest.adaptation = {
  name: 'Socratic Foundry Map — US adaptation',
  basedOn: 'Marble Skill Taxonomy v1 (withmarbleapp/os-taxonomy @ d0e6832)',
  changes:
    'US spelling and vocabulary, dollars and cents, UK school years converted to US grades, gradeStart/gradeEnd added (preferring US alignment contexts), K–6 Common Core links and observable evidence criteria applied. See adaptation/us/.',
};
if (!existsSync(resolve(DATA, 'archived-teaching-research.json'))) {
  delete manifest.files?.['archived-teaching-research.json'];
  delete manifest.counts?.archivedTeachingResearch;
}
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

// --- review outputs ---------------------------------------------------------------
const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
if (changes.length > 1) writeFileSync(resolve(US, 'changes.csv'), changes.map((r) => r.map(csv).join(',')).join('\n') + '\n');

const inK6 = (t) => t.gradeStart && GRADES.indexOf(t.gradeStart) <= GRADES.indexOf('6');
const byReason = new Map();
for (const { t, hits } of reviews) for (const h of hits) {
  if (!byReason.has(h)) byReason.set(h, []);
  byReason.get(h).push(t);
}
let md = '# Topics needing a human rewrite\n\n';
md += 'Generated by `scripts/americanize.mjs`. The script converts spelling, vocabulary, money and school years; ';
md += 'these topics carry UK, Australian or Canadian regional content that a find-and-replace cannot fix. K–6 topics are listed first.\n\n';
for (const [reason, list] of byReason) {
  list.sort((a, b) => (inK6(b) - inK6(a)) || GRADES.indexOf(a.gradeStart) - GRADES.indexOf(b.gradeStart) || a.name.localeCompare(b.name));
  md += `## ${reason} (${list.length})\n\n| Topic | Id | Subject | Grades |\n| --- | --- | --- | --- |\n`;
  for (const t of list) md += `| ${t.name} | \`${t.id}\` | ${t.subject} | ${t.gradeStart === t.gradeEnd ? t.gradeStart : `${t.gradeStart}–${t.gradeEnd}`} |\n`;
  md += '\n';
}
writeFileSync(resolve(US, 'review-needed.md'), md);

console.log(
  `changed ${changes.length - 1} skill-map text fields (+ ${researchChanged} teaching-research text fields); ` +
    `skipped ${skipped.size} UK spelling-rule texts; ${reviews.length} topics flagged for review`,
);
