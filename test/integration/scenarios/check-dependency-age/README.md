# check-dependency-age

The `check` job is expected to fail. The fixture consumer (the template at its
pinned commit) really holds dependencies older than the age limit, and the
check reads their publish dates from the recorded registry replay, so the
verdict is the same on every run: the scenario proves that the gate runs end to
end and fails on an over-age tree, not that this tree passes it.

A failed job alone would also hold for a gate that never ran: a checkout that
broke, a missing variable `require_env` names, or a program that throws before
it reads a date. So the scenario also expects the package proxy to have
answered the check (`"proxy": ">=1"`): only the program asks the registry in
this job, so a run where it stopped before its first publish date fails here.
A program that throws after reading the dates still fails the job and passes
this count, so the scenario also expects the verdict's own `::error::`
annotation ("pinned versions are older than their limit while a newer release
exists"), which act records in act.jsonl and assert-run.mjs reads through the
`errors` expectation: a crash of the check program now fails the scenario,
since the job then fails without that line.
