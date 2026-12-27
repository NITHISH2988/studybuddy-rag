# Independent evidence evaluation

## Status

The annotation workflow is ready for human input. No independently labelled dataset or locked test results exist yet. The previously inspected 90-query benchmark remains an exploratory baseline and stays unchanged.

## Collect and review

Use new source material and human-authored questions. Keep question–passage pairs together by source and topic, including near duplicates and paraphrases. Do not reuse the prior benchmark as an independent test. Obtain permission to use the source material and record provenance.

Include all five kinds of cases. An answerable pair contains an explicit answer in the passage. A hard negative shares the topic but omits the requested detail. A related-number case contains a number for a different quantity. An ambiguous case has conflicting or insufficiently disambiguated evidence. An easy negative is unrelated to the passage. Under this protocol, ambiguous cases require abstention.

An independent custodian receives an unlabelled JSONL intake outside the repository. Each line has string fields `id`, `topic_group`, `source_id`, `question`, `passage`, `author_id` and `provenance`. Topic groups must include related sources and questions. The workflow rejects exact matches to the old benchmark, duplicate pairs and source IDs spanning groups. A human should also check for paraphrases and related sources.

The custodian runs the following commands on a separate machine or in a location unavailable to the checker developer. The example paths are placeholders.

```powershell
node scripts/annotation-workflow.mjs prepare C:\custodian\intake.jsonl C:\custodian\review-work
```

The output directory must be new. The custodian sends `review-a.jsonl` and `review-b.jsonl` separately to two reviewers. Both receive only IDs, questions and passages, with no checker outputs, split assignments or proposed labels. Reviewers work independently, without seeing each other's decisions. They return JSONL files named `completed-a.jsonl` and `completed-b.jsonl` to the custodian.

Each review contains `id`, `reviewer_id`, `independent: true`, `label`, `requested_fact`, `answer`, `quotes` and `rationale`. Use one of `answerable`, `hard_negative`, `related_number`, `ambiguous` or `easy_negative`. For answerable pairs, give the answer and exact supporting passage quotes. For other labels use a null answer and explain the missing or conflicting fact. Hard, related-number and ambiguous cases require at least one exact quote. Reviewers must differ from each other and the author. A third independent reviewer adjudicates differing labels, answers or requested facts in `adjudicated.jsonl` using the same schema. The tool compares these fields after whitespace and case normalization.

For numerical questions, identify the requested quantity and its value separately. A count of entities does not establish a covariance, rate or other statistic. For `related_number` reviews, include `number_observation` with `observed_quantity`, `observed_value` and `answers_requested_fact: false`. The value must appear in an evidence quote. Reviewers should check the relation between the quantity and the number, along with any units or conditions.

## Release and holdout

The custodian finalizes after review.

```powershell
node scripts/annotation-workflow.mjs finalize C:\custodian\review-work C:\release\studybuddy-dev
```

Topic groups are assigned before annotation using a fixed hash ordering. Roughly 60% of groups go to development and the rest to the locked test. The split is not stratified by the eventual human labels. The custodian should inspect private `coverage.json` and confirm adequate counts for all five labels in both splits. If coverage is inadequate, collect a new, documented cohort before tuning and freeze a new version.

Only `development.jsonl` and `release-manifest.json` go to the checker developer. The manifest records the locked test digest and count. The custodian retains `locked-test.jsonl`, intake, reviews, assignments and coverage privately. The script separates files but cannot enforce access control or prove reviewer independence. Keep the private material outside the development environment and repository.

Freeze the checker, thresholds and metrics using development data only. Record the version before the custodian evaluates the locked test once. Report counts by label, positive retention, false acceptances, false rejections and hard-negative rejection. Do not tune on test outcomes. Further tuning requires a fresh independent test set.

## Scope

This workflow validates format, exact quotes and recorded reviewer identities. It cannot establish whether a quote answers the question or whether reviewers worked independently. Those judgments belong to the reviewers and custodian. No production answering behavior changes.
