# data/course-profiles

Hand-curated course content. qeeem and unirate rate professors; nobody describes what these
electives are actually like week to week, and that gap is the product.

**The database is the source of truth, not this directory.** Curated content lives in the
`course_profile` table, with every write logged to `course_profile_revision` first, so nothing
is overwritten silently and every change is attributable. See PRD 7.4 and R5.

That is a deliberate choice against YAML-per-course edited by pull request. Khalid is the only
writer whether the edit arrives by hand, through the intake form, or as a bot submission he
approves, so a git round trip would add a loader step and a review ceremony without adding any
safety a single-writer model does not already have. The history that git-based curation would
have given us is what `course_profile_revision` is for.

`electives.example.yaml` is kept as a **field reference**: it shows what a profile needs to say
and the tone to say it in. It is not an input format, and new profiles are not written here.

A profile is only shown to students as fact once its `review_state` is `human_reviewed`. While
it is `llm_draft` it renders with a visible "draft, unverified" badge, which is also the
default for any row written without an explicit state.
