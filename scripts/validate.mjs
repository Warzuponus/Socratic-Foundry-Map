#!/usr/bin/env node
/**
 * validate.mjs — dependency-free integrity check for the dataset.
 *
 * Verifies structure, referential integrity (every edge endpoint, cluster
 * domain, topic→standard reference, alignment context, and teaching-research
 * record resolves), DAG acyclicity, zero backwards hard edges, the codes-only
 * invariant, declared counts, byte sizes, and manifest SHA-256 checksums.
 * Exits non-zero on any failure.
 *
 *   node scripts/validate.mjs
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const load = (name) => JSON.parse(readFileSync(resolve(DATA, name), 'utf8'));
const bytesOf = (name) => readFileSync(resolve(DATA, name));
const sha256Of = (buf) => createHash('sha256').update(buf).digest('hex');
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const errors = [];
const check = (cond, msg) => {
  if (!cond) errors.push(msg);
};

const topics = load('topics.json');
const deps = load('dependencies.json');
const standards = load('curriculum-standards.json');
const clusters = load('clusters.json');
const manifest = load('manifest.json');

// --- declared counts match reality -----------------------------------------
check(topics.topicCount === topics.topics.length, `topics: topicCount ${topics.topicCount} != ${topics.topics.length}`);
check(deps.edgeCount === deps.dependencies.length, `dependencies: edgeCount ${deps.edgeCount} != ${deps.dependencies.length}`);
check(standards.curriculumCount === standards.curricula.length, `curricula: curriculumCount != length`);
check(clusters.clusterCount === clusters.clusters.length, `clusters: clusterCount != length`);
check(manifest.counts?.topics === topics.topics.length, `manifest: topics ${manifest.counts?.topics} != ${topics.topics.length}`);
check(manifest.counts?.dependencies === deps.dependencies.length, `manifest: dependencies ${manifest.counts?.dependencies} != ${deps.dependencies.length}`);
check(manifest.counts?.curricula === standards.curricula.length, `manifest: curricula ${manifest.counts?.curricula} != ${standards.curricula.length}`);
check(manifest.counts?.clusters === clusters.clusters.length, `manifest: clusters ${manifest.counts?.clusters} != ${clusters.clusters.length}`);

// --- topic ids + basic field validity --------------------------------------
const GRADES = ['PK', 'K', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const TYPES = new Set(['CONCEPTUAL', 'PROCEDURAL', 'REPRESENTATIONAL', 'LANGUAGE', 'META']);
const topicIds = new Set();
const topicById = new Map();
const topicsBySubject = {};
for (const t of topics.topics) {
  check(typeof t.id === 'string' && t.id.startsWith('mt_'), `topic id malformed: ${t.id}`);
  check(TYPES.has(t.type), `topic ${t.id}: bad type ${t.type}`);
  check(typeof t.description === 'string' && t.description.length > 0, `topic ${t.id}: empty description`);
  check(Array.isArray(t.evidence), `topic ${t.id}: evidence not array`);
  if (t.ageRangeStart != null && t.ageRangeEnd != null) {
    check(t.ageRangeStart <= t.ageRangeEnd, `topic ${t.id}: ageRangeStart ${t.ageRangeStart} > ageRangeEnd ${t.ageRangeEnd}`);
  }
  if (t.gradeStart !== undefined || t.gradeEnd !== undefined) {
    const lo = GRADES.indexOf(t.gradeStart);
    const hi = GRADES.indexOf(t.gradeEnd);
    check(lo >= 0 && hi >= 0, `topic ${t.id}: bad grade ${t.gradeStart}–${t.gradeEnd}`);
    check(lo <= hi, `topic ${t.id}: gradeStart ${t.gradeStart} is after gradeEnd ${t.gradeEnd}`);
  }
  if (t.progression !== undefined) {
    check(Array.isArray(t.progression) && t.progression.length >= 2, `topic ${t.id}: progression must have >= 2 bands`);
    const bandIds = new Set();
    for (const band of t.progression ?? []) {
      check(typeof band.id === 'string' && band.id.length > 0, `topic ${t.id}: progression band missing id`);
      check(!bandIds.has(band.id), `topic ${t.id}: duplicate progression band id ${band.id}`);
      bandIds.add(band.id);
      check(
        Number.isInteger(band.ageRangeStart) && Number.isInteger(band.ageRangeEnd) && band.ageRangeStart <= band.ageRangeEnd,
        `topic ${t.id}: bad progression age range on ${band.id}`,
      );
      check(typeof band.scope === 'string' && band.scope.length > 0, `topic ${t.id}: progression ${band.id} missing scope`);
    }
  }
  if (topicIds.has(t.id)) errors.push(`duplicate topic id: ${t.id}`);
  topicIds.add(t.id);
  topicById.set(t.id, t);
  topicsBySubject[t.subject] = (topicsBySubject[t.subject] || 0) + 1;
}

if (manifest.counts?.topicsBySubject) {
  for (const [subj, cnt] of Object.entries(topicsBySubject)) {
    check(manifest.counts.topicsBySubject[subj] === cnt, `manifest topicsBySubject[${subj}] ${manifest.counts.topicsBySubject[subj]} != ${cnt}`);
  }
  for (const subj of Object.keys(manifest.counts.topicsBySubject)) {
    check(subj in topicsBySubject, `manifest topicsBySubject has unknown subject ${subj}`);
  }
}

// --- standard keys ----------------------------------------------------------
const standardKeys = new Set();
const codesOnly = new Set(standards.codesOnlySources ?? []);
for (const c of standards.curricula) {
  const expectFullText = !codesOnly.has(c.slug);
  check(c.textIncluded === expectFullText, `curriculum ${c.slug}: textIncluded ${c.textIncluded} disagrees with codesOnlySources`);
  check(c.topicCount === c.topics.length, `curriculum ${c.slug}: topicCount != length`);
  for (const s of c.topics) {
    check(s.key === `${c.slug}:${s.code}`, `standard key mismatch: ${s.key}`);
    if (standardKeys.has(s.key)) errors.push(`duplicate standard key: ${s.key}`);
    standardKeys.add(s.key);
    // codes-only invariant: no verbatim text for encumbered sources
    if (!expectFullText) check(!('data' in s), `codes-only source ${c.slug} leaks verbatim text at ${s.key}`);
  }
}
check(manifest.counts?.curriculumStandards === standardKeys.size, `manifest: curriculumStandards ${manifest.counts?.curriculumStandards} != ${standardKeys.size}`);

// --- referential integrity + graph invariants: dependencies ----------------
const indegree = new Map(topics.topics.map((t) => [t.id, 0]));
const adj = new Map(topics.topics.map((t) => [t.id, []]));
for (const d of deps.dependencies) {
  check(topicIds.has(d.topicId), `dependency references unknown topicId ${d.topicId}`);
  check(topicIds.has(d.prerequisiteId), `dependency references unknown prerequisiteId ${d.prerequisiteId}`);
  check(d.topicId !== d.prerequisiteId, `self-dependency on ${d.topicId}`);
  check(d.strength === 'hard' || d.strength === 'soft', `bad strength ${d.strength}`);
  if (topicIds.has(d.topicId) && topicIds.has(d.prerequisiteId)) {
    adj.get(d.prerequisiteId).push(d.topicId);
    indegree.set(d.topicId, indegree.get(d.topicId) + 1);
    if (d.strength === 'hard') {
      const t = topicById.get(d.topicId);
      const p = topicById.get(d.prerequisiteId);
      if (p.ageRangeStart != null && t.ageRangeStart != null) {
        check(
          p.ageRangeStart <= t.ageRangeStart,
          `backwards hard edge: ${t.id} (age ${t.ageRangeStart}) depends hard on ${p.id} (age ${p.ageRangeStart})`,
        );
      }
    }
  }
}

// Acyclicity (Kahn's algorithm over hard + soft edges)
const queue = [];
for (const [id, deg] of indegree) if (deg === 0) queue.push(id);
let visited = 0;
while (queue.length) {
  const u = queue.shift();
  visited++;
  for (const v of adj.get(u)) {
    const next = indegree.get(v) - 1;
    indegree.set(v, next);
    if (next === 0) queue.push(v);
  }
}
check(visited === topics.topics.length, `dependency cycle detected: ${topics.topics.length - visited} topic(s) unreachable in topological sort`);

// --- referential integrity: topic → standard -------------------------------
let danglingRefs = 0;
let totalLinks = 0;
for (const t of topics.topics) {
  totalLinks += t.standards.length;
  for (const key of t.standards) {
    if (!standardKeys.has(key)) {
      danglingRefs++;
      if (danglingRefs <= 5) errors.push(`topic ${t.id} references unknown standard ${key}`);
    }
  }
}
if (danglingRefs > 5) errors.push(`…and ${danglingRefs - 5} more unknown standard references`);
check(manifest.counts?.topicStandardLinks === totalLinks, `manifest: topicStandardLinks ${manifest.counts?.topicStandardLinks} != ${totalLinks}`);

// --- referential integrity: cluster → topic subject/domain ------------------
const topicDomains = new Set(topics.topics.map((t) => JSON.stringify([t.subject, t.domain])));
for (const c of clusters.clusters) {
  check(
    topicDomains.has(JSON.stringify([c.subject, c.domain])),
    `orphaned cluster ${c.subject} / ${c.domain} (age ${c.ageRangeStart}): no topics in this subject/domain`,
  );
  if (c.gradeStart !== undefined) {
    check(GRADES.includes(c.gradeStart), `cluster ${c.subject}/${c.domain}: bad gradeStart ${c.gradeStart}`);
  }
}

// --- curriculum alignments (when present) -----------------------------------
let alignmentCount = 0;
const alignmentsExists = existsSync(resolve(DATA, 'curriculum-alignments.json'));
if (alignmentsExists) {
  const alignments = load('curriculum-alignments.json');
  alignmentCount = alignments.alignments?.length ?? 0;
  check(manifest.counts?.curriculumAlignments === alignmentCount, `manifest: curriculumAlignments ${manifest.counts?.curriculumAlignments} != ${alignmentCount}`);
  check(Boolean(manifest.files?.['curriculum-alignments.json']), 'manifest missing curriculum-alignments.json checksum');

  const alignedByTopic = new Map();
  const seenContexts = new Set();
  for (const row of alignments.alignments ?? []) {
    check(topicIds.has(row.topicId), `alignment references unknown topicId ${row.topicId}`);
    check(row.ageRangeStart <= row.ageRangeEnd, `alignment ${row.topicId}: ageRangeStart > ageRangeEnd`);
    check(
      (row.standards.length === 0) === (row.ageOnly === true),
      `alignment ${row.topicId}: empty standards must set ageOnly:true and non-empty must omit it`,
    );
    const ctxKey = JSON.stringify([row.topicId, row.scope, row.country ?? '', row.region ?? '', row.framework ?? '', row.ageRangeStart, row.ageRangeEnd]);
    check(!seenContexts.has(ctxKey), `duplicate alignment context ${ctxKey}`);
    seenContexts.add(ctxKey);
    if (!alignedByTopic.has(row.topicId)) alignedByTopic.set(row.topicId, new Set());
    for (const key of row.standards) {
      check(standardKeys.has(key), `alignment ${row.topicId} references unknown standard ${key}`);
      alignedByTopic.get(row.topicId).add(key);
    }
  }
  for (const t of topics.topics) {
    const flat = [...new Set(t.standards)].sort(compare);
    const aligned = [...(alignedByTopic.get(t.id) ?? [])].sort(compare);
    check(
      JSON.stringify(flat) === JSON.stringify(aligned),
      `topic ${t.id}: standards disagree with curriculum-alignments.json projection`,
    );
  }
}

// --- teaching research (when present) ---------------------------------------
let researchCount = 0;
const researchExists = existsSync(resolve(DATA, 'teaching-research.json'));
if (researchExists) {
  const research = load('teaching-research.json');
  researchCount = research.records?.length ?? 0;
  const topicsSha = sha256Of(bytesOf('topics.json'));
  check(research.recordCount === researchCount, `teaching-research: recordCount ${research.recordCount} != ${researchCount}`);
  check(manifest.counts?.teachingResearch === researchCount, `manifest: teachingResearch ${manifest.counts?.teachingResearch} != ${researchCount}`);
  check(research.topicFileSha256 === topicsSha, 'teaching-research: topicFileSha256 does not match topics.json');
  if (manifest.teachingResearch) {
    check(manifest.teachingResearch.topicFileSha256 === topicsSha, 'manifest: teachingResearch.topicFileSha256 does not match topics.json');
  }
  check(Boolean(manifest.files?.['teaching-research.json']), 'manifest missing teaching-research.json checksum');

  const seenResearch = new Set();
  for (const r of research.records ?? []) {
    check(topicIds.has(r.topicId), `teaching-research references unknown topicId ${r.topicId}`);
    check(!seenResearch.has(r.topicId), `duplicate teaching-research record for ${r.topicId}`);
    seenResearch.add(r.topicId);
    const srcIds = new Set((r.sources ?? []).map((s) => s.id));
    for (const act of r.learn?.activities ?? []) {
      for (const sid of act.sourceIds ?? []) {
        check(srcIds.has(sid), `teaching-research ${r.topicId}: activity ${act.id} references unknown sourceId ${sid}`);
      }
    }
    for (const ep of r.assess?.errorPatterns ?? []) {
      if (ep.reteachPrerequisiteId != null) {
        check(topicIds.has(ep.reteachPrerequisiteId), `teaching-research ${r.topicId}: unknown reteachPrerequisiteId ${ep.reteachPrerequisiteId}`);
      }
    }
  }
  if (research.coverage) {
    check(research.coverage.withResearch === seenResearch.size, `teaching-research: coverage.withResearch mismatch`);
    check(research.coverage.topicCount === topics.topics.length, `teaching-research: coverage.topicCount mismatch`);
  }
}

// --- manifest byte sizes + SHA-256 checksums --------------------------------
for (const [name, meta] of Object.entries(manifest.files ?? {})) {
  const filePath = resolve(DATA, name);
  if (!existsSync(filePath)) {
    errors.push(`manifest lists missing file ${name}`);
    continue;
  }
  const buf = bytesOf(name);
  check(buf.length === meta.bytes, `byte count mismatch for ${name}: actual ${buf.length} != manifest ${meta.bytes}`);
  const actual = sha256Of(buf);
  check(actual === meta.sha256, `checksum mismatch for ${name}`);
}

// --- report -----------------------------------------------------------------
if (errors.length) {
  console.error(`✗ ${errors.length} problem(s):`);
  for (const e of errors.slice(0, 30)) console.error(`  - ${e}`);
  if (errors.length > 30) console.error(`  …and ${errors.length - 30} more`);
  process.exit(1);
}
console.log(
  `✓ valid — ${topics.topics.length} topics, ${deps.dependencies.length} dependencies (DAG, 0 backwards hard edges), ` +
    `${standardKeys.size} standards, ${clusters.clusters.length} clusters` +
    (alignmentsExists ? `, ${alignmentCount} alignments` : '') +
    (researchExists ? `, ${researchCount} research records` : '') +
    `. Referential integrity + checksums OK.`,
);
