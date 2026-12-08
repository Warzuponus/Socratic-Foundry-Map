# Changelog

All notable changes to the Marble Skill Taxonomy dataset are documented here.
Dataset releases are versioned independently of the taxonomy `version` field
(the underlying taxonomy is `v1`).

## [us-0.2.0] — 2026-12-07 (Socratic Foundry Map)

Synced to upstream [Marble Skill Taxonomy](https://github.com/withmarbleapp/os-taxonomy) commit `d0e6832` (post-Wave 5 taxonomy audit) and re-applied/upgraded the US adaptation pipeline.

### Added
- **Upstream taxonomy expansion**: 1,810 micro-topics (+341 new, 121 retired/merged), 3,796 prerequisite edges, 12 subjects (adding Geography, Art & Design, Performing Arts, Français, plus major Computing, History, Life Skills, PSD, English, and Science expansions), and `progression[]` bands on 17 multi-stage topics.
- **`data/teaching-research.json`**: 1,790 teaching-research records (98.9% topic coverage) with pedagogy, common misconceptions, portable hands-on activities, diagnostic prompts, error patterns, and sources — US-localized across learner-facing prose while keeping `sources` and `reviewNotes` verbatim and `topicFileSha256` synchronized.
- **`data/curriculum-alignments.json`**: 5,318 scoped jurisdiction/framework alignment contexts across 21 curricula (8,721 standards, 12,566 links), including mirrored US Common Core contexts for all custom K–6 links.
- **Stronger validation (`scripts/validate.mjs`)**: added DAG cycle detection, zero backwards hard-edge enforcement, orphaned-cluster detection, `progression[]` checks, alignment projection consistency checks, `teaching-research.json` referential/hash checks, and byte-count verification.
- Updated `PROVENANCE.md` with ACARA v9 (CC BY 4.0), Ontario, NCERT/CBSE, and teaching-research attribution notices.

### Changed
- **Graph health**: eliminated all 8 backwards hard edges and 7 orphaned Science clusters inherited from v1.
- **US grade assignment (`scripts/americanize.mjs`)**: prefers US jurisdiction age contexts from `curriculum-alignments.json` when present before falling back to topic age ranges and widening to linked Common Core / NGSS K–5 standards; also localizes `progression[]` and `teaching-research.json` prose.
- **Expanded US spelling & rules**: `adaptation/us/spelling.json` expanded from 183 → 325 terms; `adaptation/us/rules.mjs` handles `2x20p` notation, Year 10–13 / KS4–5, and flags Australian/Canadian regional examples in `adaptation/us/review-needed.md`.
- **Migrated US links & evidence rewrites**:
  - `adaptation/us/links/ccss-math.json`: remapped 49 retired/merged topic IDs via upstream retirement ledgers; combined K–6 CCSS-M coverage increased to **232 / 234** (309 / 503 overall).
  - `adaptation/us/links/ccss-ela.json`: remapped 3 merged topic IDs and restored 4 standards dropped during upstream consolidation onto canonical topics, preserving **528 / 565** K–6 CCSS ELA coverage (613 / 1,028 overall).
  - `adaptation/us/evidence-rewrites.json`: trimmed 7 topics upstream already fixed with observable criteria, retaining 22 active rewrites.

## [us-0.1.0] — 2026-10-19 (Socratic Foundry Map)

US adaptation of Marble Skill Taxonomy v1.

### Changed
- US spelling and vocabulary across topic names, descriptions, evidence, assessment prompts, dependency reasons and cluster summaries (1,745 text fields; see `adaptation/us/changes.csv`).
- Money in dollars and cents; UK coin topics rewritten for US coins and bills.
- UK school years and key stages replaced with US grades.
- Evidence on 29 topics listed research citations (paper titles, journals, author names) instead of mastery criteria; each is replaced with three observable, child-level criteria (`adaptation/us/evidence-rewrites.json`, applied by `scripts/apply-evidence-rewrites.mjs`, which keeps the original citations as `before`).

### Added
- 130 Common Core ELA links for K–6 English topics (`adaptation/us/links/ccss-ela.json`). Every K–6 CCSS ELA standard in the RF, RL, RI, W, SL and L strands now links to at least one topic except W.5.10; six standards or sub-standards (SL.6.1b, L.6.1a–c, L.6.5b, W.5.10) have no honest match and are listed with reasons. `scripts/apply-standard-links.mjs` now widens `gradeStart`/`gradeEnd` to cover linked standards, which changed the grades of 12 topics.
- 262 Common Core math links for K–6 topics (`adaptation/us/links/ccss-math.json`, applied by `scripts/apply-standard-links.mjs`). All K–5 CCSS-M standards now link to at least one topic; grade 6 is at 31 of 47.
- `gradeStart` / `gradeEnd` on topics and `gradeStart` on clusters, with schema and validator support.
- `scripts/americanize.mjs` and `adaptation/us/` (rules, spelling map, change log, review list).

## [1.0.0] — 2026-07-08

Initial public release.

### Included
- **1,590 micro-topics** across 8 subjects (`data/topics.json`).
- **3,221 prerequisite dependencies** with `hard`/`soft` strength + reasons (`data/dependencies.json`).
- **7 curricula / 3,261 standards** with 1,859 topic↔standard links (`data/curriculum-standards.json`).
- **183 domain clusters** (`data/clusters.json`).
- JSON Schemas + a dependency-free validator.

### Curriculum text shipped
- **Full text:** UK National Curriculum (OGL v3.0), Common Core ELA + Math (CCSS Public License).
- **Codes only** (verbatim text omitted pending rights clearance): NGSS K-5 + Middle School, C3 Framework, IB PYP PSPE. See [PROVENANCE.md](PROVENANCE.md).

### Excluded
- Semantic embeddings (derived / recomputable).
- All per-child and user data (never published).
