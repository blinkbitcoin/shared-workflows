# Sourced by every non-interactive bash a coverage run starts (bashcov-run.rb
# points BASH_ENV here, in place of bashcov's exported SHELLOPTS=xtrace): turns
# xtrace on in a bash that can send it to bashcov's own file descriptor
# (BASH_XTRACEFD, 4.1 or later), and leaves an older one untraced. macOS's
# /bin/bash is 3.2, and the fakes the tests write start with #!/bin/bash: traced,
# their xtrace would land in the test's own stderr and fail it.
if [ "${BASH_VERSINFO[0]}" -gt 4 ] || { [ "${BASH_VERSINFO[0]}" -eq 4 ] && [ "${BASH_VERSINFO[1]}" -ge 1 ]; }; then
  set -x
fi
