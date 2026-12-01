# check-dependency-age

The `check` job is expected to fail. The fixture consumer (the template at its
pinned commit) really holds dependencies older than the age limit, and the
check reads their publish dates from the recorded registry replay, so the
verdict is the same on every run: the scenario proves that the gate runs end to
end and fails on an over-age tree, not that this tree passes it.
