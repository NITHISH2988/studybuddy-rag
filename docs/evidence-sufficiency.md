# Evidence sufficiency experiment

## Method

The experiment runs in shadow mode on frozen retrieval snapshots. Production answering, ranking, thresholds and abstention are unchanged. See [execution paths](execution-paths.md) for the runtime differences.

- Python uses the existing hybrid benchmark's selected top three passages, with its 0.2 threshold. It is a full-corpus benchmark snapshot, not the API's dense-prefiltered search.
- Browser uses the separate local ranker's selected top two passages. No MiniLM, Python embedding pipeline or web results are used in this experiment. Live web answerability has no labels.
- Both paths apply the same standalone JavaScript checks to their own selected passages. Baseline accepts whenever retrieval selected a passage. Lexical checks for matching question anchors and a relationship cue in one sentence. Type checks for a question anchor and a pattern for a number, date, name, definition or relationship. Combined requires both lexical and type patterns. Rules can reject explicit uncertainty and flag differing numeric strings as conflicts. These are heuristics, not entailment verification.
- The original 90 queries and labels are unchanged. A fixed SHA-256 ordering within category and negative difficulty assigns 54 queries to development and 36 to held-out evaluation. The manifest includes the dataset hash. Rules and split were written before the experiment was run. No threshold or rule was tuned on the held-out results.
- This is a small, previously inspected corpus. Related questions and shared passages occur in both splits, and the held-out set is not a genuinely blind, independent test. The results are exploratory.

No additional semantic model was used. The local Hugging Face cache contained MiniLM, and the existing evaluator uses cosine similarity and lexical overlap. Neither establishes whether a requested detail is present. No model downloads or external APIs are needed for this experiment.

## Python hybrid

### Development

| Check | Hard negatives rejected | Positives retained | False acceptances | False rejections | Accuracy |
|---|---:|---:|---:|---:|---:|
| baseline | 0/18 (0.0%) | 28/30 (93.3%) | 18/24 (75.0%) | 2/30 (6.7%) | 34/54 (63.0%) |
| lexical | 6/18 (33.3%) | 19/30 (63.3%) | 12/24 (50.0%) | 11/30 (36.7%) | 31/54 (57.4%) |
| type | 10/18 (55.6%) | 25/30 (83.3%) | 8/24 (33.3%) | 5/30 (16.7%) | 41/54 (75.9%) |
| combined | 13/18 (72.2%) | 16/30 (53.3%) | 5/24 (20.8%) | 14/30 (46.7%) | 35/54 (64.8%) |

### Held out

| Check | Hard negatives rejected | Positives retained | False acceptances | False rejections | Accuracy |
|---|---:|---:|---:|---:|---:|
| baseline | 0/12 (0.0%) | 20/20 (100.0%) | 12/16 (75.0%) | 0/20 (0.0%) | 24/36 (66.7%) |
| lexical | 4/12 (33.3%) | 7/20 (35.0%) | 8/16 (50.0%) | 13/20 (65.0%) | 15/36 (41.7%) |
| type | 7/12 (58.3%) | 17/20 (85.0%) | 5/16 (31.3%) | 3/20 (15.0%) | 28/36 (77.8%) |
| combined | 8/12 (66.7%) | 7/20 (35.0%) | 4/16 (25.0%) | 13/20 (65.0%) | 19/36 (52.8%) |

## Browser local

### Development

| Check | Hard negatives rejected | Positives retained | False acceptances | False rejections | Accuracy |
|---|---:|---:|---:|---:|---:|
| baseline | 0/18 (0.0%) | 29/30 (96.7%) | 20/24 (83.3%) | 1/30 (3.3%) | 33/54 (61.1%) |
| lexical | 7/18 (38.9%) | 19/30 (63.3%) | 11/24 (45.8%) | 11/30 (36.7%) | 32/54 (59.3%) |
| type | 10/18 (55.6%) | 26/30 (86.7%) | 8/24 (33.3%) | 4/30 (13.3%) | 42/54 (77.8%) |
| combined | 14/18 (77.8%) | 16/30 (53.3%) | 4/24 (16.7%) | 14/30 (46.7%) | 36/54 (66.7%) |

### Held out

| Check | Hard negatives rejected | Positives retained | False acceptances | False rejections | Accuracy |
|---|---:|---:|---:|---:|---:|
| baseline | 0/12 (0.0%) | 20/20 (100.0%) | 12/16 (75.0%) | 0/20 (0.0%) | 24/36 (66.7%) |
| lexical | 3/12 (25.0%) | 7/20 (35.0%) | 9/16 (56.3%) | 13/20 (65.0%) | 14/36 (38.9%) |
| type | 7/12 (58.3%) | 16/20 (80.0%) | 5/16 (31.3%) | 4/20 (20.0%) | 27/36 (75.0%) |
| combined | 8/12 (66.7%) | 7/20 (35.0%) | 4/16 (25.0%) | 13/20 (65.0%) | 19/36 (52.8%) |

False acceptance is measured over all negatives, including easy ones. False rejection and positive retention use all positives. Overall accuracy counts correct decisions across the split. Each table describes its own retrieval path.

## Remaining failures

Answer-type checking had the highest held-out accuracy among the experimental checks on both paths, but retained only 17/20 Python positives and 16/20 browser positives. The combined check retained 7/20 in each path. The type check still accepted q66 and q67 using generic network or gradient descriptions, and q72 and q87 using related statements with no requested measurement. For q90 it mistook “two variables” for a covariance value. The type check rejected answerable q8, q15 and q33 on both paths, and q27 on the browser path. Some failures also reflect the retrieved passages, which may lack the labeled answer.

The per-query reports include selected passages, matching sentences, decisions, reasons and lists of unresolved false acceptances and rejections for every approach and split.

## Recommendation

Do not deploy a hard gate from these results. The smallest next experiment is to collect independently human-labelled question–passage pairs indicating the requested detail and whether it is present. Test a detail-specific check in shadow mode on a new, topic-separated holdout, measuring positive retention alongside hard-negative rejection. Evaluate live web sources with their own labels.

## Reproduce

From the repository root, with Node and the existing diagnostic snapshots available,

```powershell
node --test scripts/evidence-experiment.test.mjs
node scripts/evidence-experiment.mjs
```

Outputs are [Python](../reports/evidence-python.json) and [browser](../reports/evidence-browser.json). Each records the snapshot hash and split seed. The split manifest is in `examples/evidence-splits.json`; the split creation script refuses to overwrite it. Regenerating retrieval snapshots requires the separate commands in [execution paths](execution-paths.md).
