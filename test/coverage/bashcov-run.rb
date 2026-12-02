# frozen_string_literal: true

# Runs one command under bashcov and writes the line hits of every bash file it
# traced to OUT, a JSON object of absolute path to hit array (index = line - 1,
# null = not a line bash executes). scripts/self/check-coverage-scripts.sh runs
# one of these per bats file, side by side, and coverage-report.rb merges them.
#
# Usage: ruby bashcov-run.rb ROOT OUT -- COMMAND...
#
# What bin/bashcov does, minus SimpleCov's result store and HTML (one per bats
# file would be 190 HTML reports), with xtrace switched on by xtrace.bash in
# place of bashcov's SHELLOPTS (see there), plus one step: a test often runs a copy of a
# script, under its own temporary directory or as the app-tooling package's
# byte-identical copy. Those hits are moved onto the original under ROOT before
# bashcov drops the temporary file as deleted, so a script tested through its
# copy is not reported as uncovered.
require "json"
require "pathname"
require "bashcov"

root, out, separator, *command = ARGV
abort "usage: bashcov-run.rb ROOT OUT -- COMMAND..." if root.nil? || out.nil? || separator != "--" || command.empty?

root = Pathname.new(root).realpath
Bashcov.parse_options!(["--skip-uncovered", "--root", root.to_s, "--", *command])

require "bashcov/runner"
require_relative "lexer-guard"

# xtrace comes from BASH_ENV (xtrace.bash), only in a bash new enough to send it
# to bashcov's descriptor, rather than from SHELLOPTS, which every bash obeys.
module Bashcov
  class Runner
  private

    def with_xtrace_flag
      yield
    end
  end
end
ENV["BASH_ENV"] = File.join(__dir__, "xtrace.bash")

# The original under ROOT a traced path stands for: itself when it is a script
# under ROOT/scripts, the original of a package copy, or the original of a copy
# made anywhere else (the part from the last `scripts/` on, when ROOT has it).
def original(path, root)
  text = path.to_s
  scripts = "#{root}/scripts/"
  return path if text.start_with?(scripts)

  package = "#{root}/packages/app-tooling/"
  if text.start_with?(package)
    candidate = root + "scripts" + text.delete_prefix(package)
    return candidate if candidate.file? && (!path.file? || candidate.read == path.read)

    return nil
  end
  return nil if text.start_with?("#{root}/")

  index = text.rindex("/scripts/")
  return nil if index.nil?

  candidate = root + text[(index + 1)..]
  return nil unless candidate.file?
  return nil if path.file? && candidate.read != path.read

  candidate
end

runner = Bashcov::Runner.new(Bashcov.command)
status = runner.run

traced = runner.instance_variable_get(:@coverage)
moved = Hash.new { |hash, key| hash[key] = [] }
traced.each do |path, hits|
  target = original(path, root)
  next if target.nil?

  merged = moved[target]
  hits.each_with_index do |count, index|
    next if count.nil?

    merged[index] = (merged[index] || 0) + count
  end
end
traced.replace(moved)

result = runner.result.transform_values { |entry| entry["lines"] }
File.write(out, JSON.generate(result))
exit status.exitstatus || 1
